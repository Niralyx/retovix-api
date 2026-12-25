import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, Staff } from '../../database/tenant.schemas';
import { inBranches, mayUseBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Tenant } from '../organization/access/organization.schemas';
import { saveStep } from '../organization/onboarding/setup-progress';
import { quantityProblem, type StockItem, StockItemsService, today } from './stock-items.service';
import { mulDiv, NotEnoughStock, postStock, prepareBalances, type StockChange } from './stock-ledger';
import { ADJUSTMENT_REASONS, type StockAdjustmentDto, type StockAdjustmentPageView, type StockAdjustmentQueryDto, type StockAdjustmentRowView, type StockAdjustmentView } from './stock.dto';
import { Counter, StockAdjustment, StockMovement } from './stock.schemas';

const PAGE = 25;
const COUNTER = 'stock_adjustments';

/** Corrections by hand. They are never changed: undoing one writes the opposite movements. */
@Injectable()
export class StockAdjustmentsService {
  constructor(@InjectModel(Tenant.name) private readonly tenants: Model<Tenant>, private readonly items: StockItemsService) {}

  async list(business: CurrentBusinessInfo, { search, page }: StockAdjustmentQueryDto): Promise<StockAdjustmentPageView> {
    const { db } = business;
    const text = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const filter = { ...inBranches(business), ...(search && { $or: [{ number: text }, { reference: text }, { note: text }, { 'lines.name': text }, { 'lines.sku': text }] }) };
    const [total, found, digits] = await Promise.all([
      db.model(StockAdjustment).countDocuments(filter),
      db.model(StockAdjustment).find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(),
      this.digits(business),
    ]);
    return { items: found.map((one) => row(one, digits)), total, page, pageSize: PAGE };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<StockAdjustmentView> {
    const adjustment = await business.db.model(StockAdjustment).findOne({ _id: id, ...inBranches(business) }).lean();
    if (!adjustment) throw new AppError('NOT_FOUND');
    const digits = await this.digits(business);
    const { reversed, lines } = adjustment;
    return {
      ...row(adjustment, digits),
      lines: lines.map(({ variantId, name, sku, unit, beforeMilli, changeMilli, valueMinor }) => ({
        variantId, name, sku, unit, before: beforeMilli / 1000, change: changeMilli / 1000, after: (beforeMilli + changeMilli) / 1000, value: fromMinor(valueMinor, digits),
      })),
      reversal: reversed && { at: reversed.at.toISOString(), by: reversed.byName },
    };
  }

  async create(business: CurrentBusinessInfo, userId: string, key: string | undefined, input: StockAdjustmentDto) {
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const same = () => db.model(StockAdjustment).findOne({ requestKey }, { _id: 1 }).lean();
    const before = await same();
    if (before) return this.view(business, before._id);

    const { branchId, date, reason, reference, note, lines } = input;
    const [branch, items, { timezone, currency }, person] = await Promise.all([
      db.model(Branch).findOne({ _id: branchId, active: { $ne: false } }).lean(), this.items.find(db, lines.map(({ variantId }) => variantId)),
      this.items.settings(business), db.model(Staff).findOne({ userId }).lean(),
    ]);
    const digits = currencyDigits(currency);
    const errors = problems(input, items, digits);
    if (!branch || !mayUseBranch(business, branchId)) errors.push({ field: 'branchId', message: 'Select a store' });
    if (date > today(timezone)) errors.push({ field: 'date', message: 'The date cannot be in the future' });
    if (errors.length || !branch) throw new AppError('VALIDATION_FAILED', { errors });

    const changes = lines.map(({ variantId, quantity, unitCost }): StockChange => {
      const quantityMilli = Math.round(quantity * 1000);
      return {
        variantId, productId: items.get(variantId)?.productId ?? '', quantityMilli,
        ...(quantity > 0 && { valueMinor: mulDiv(quantityMilli, toMinor(unitCost ?? 0, digits), 1000) }),
      };
    });
    await Promise.all([prepareBalances(db, branchId, changes), db.model(Counter).updateOne({ _id: COUNTER }, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false })]);
    const id = newId();
    try {
      await db.transaction(async (session) => {
        const movements = await postStock(db, { branchId, date, type: reason === 'opening' ? 'opening' : 'adjustment', refType: 'adjustment', refId: id }, changes, session);
        await db.model(StockAdjustment).create([{
          _id: id, requestKey, number: await nextNumber(db, session), branchId, branchName: branch.name, date, reason, reference, note, createdById: userId, createdByName: person?.name ?? '', reversed: null,
          lines: movements.map(({ variantId, quantityMilli, valueMinor, afterMilli }) => {
            const { name = '', sku = '', unit = '' } = items.get(variantId) ?? {};
            return { variantId, name, sku, unit, beforeMilli: afterMilli - quantityMilli, changeMilli: quantityMilli, valueMinor };
          }),
        }], { session });
      });
    } catch (error) {
      if (error instanceof NotEnoughStock) {
        const { variantId, onHandMilli } = error;
        const at = lines.findIndex((line) => line.variantId === variantId);
        throw AppError.onField('VALIDATION_FAILED', `lines.${at}.quantity`, onHandMilli ? `Only ${onHandMilli / 1000} in stock` : 'There is no stock to take out');
      }
      // The same request arrived twice at the same moment.
      const other = (error as { code?: unknown }).code === 11000 ? await same() : null;
      if (!other) throw error;
      return this.view(business, other._id);
    }
    await saveStep(this.tenants, business, 'stock');
    return this.view(business, id);
  }

  /** Puts the stock back as it was. Can be repeated. */
  async reverse(business: CurrentBusinessInfo, userId: string, id: string) {
    const { db } = business;
    const [adjustment, person, { timezone }] = await Promise.all([db.model(StockAdjustment).findOne({ _id: id, ...inBranches(business) }).lean(), db.model(Staff).findOne({ userId }).lean(), this.items.settings(business)]);
    if (!adjustment) throw new AppError('NOT_FOUND');
    const { branchId } = adjustment;
    try {
      await db.transaction(async (session) => {
        const { modifiedCount } = await db.model(StockAdjustment).updateOne({ _id: id, reversed: null }, { $set: { reversed: { at: new Date(), byName: person?.name ?? '' } } }, { session });
        if (!modifiedCount) return;
        const movements = await db.model(StockMovement).find({ refType: 'adjustment', refId: id }, null, { session }).lean();
        await postStock(db, { branchId, date: today(timezone), type: 'reversal', refType: 'adjustment', refId: id }, movements.map(({ variantId, productId, quantityMilli, valueMinor }) => ({
          variantId, productId, quantityMilli: -quantityMilli, valueMinor: Math.abs(valueMinor),
        })), session);
      });
    } catch (error) {
      if (error instanceof NotEnoughStock) throw new AppError('STOCK_ALREADY_USED');
      throw error;
    }
    return this.view(business, id);
  }

  private async digits(business: CurrentBusinessInfo) {
    return currencyDigits((await this.items.settings(business)).currency);
  }
}

async function nextNumber(db: TenantDatabase, session: ClientSession) {
  const { last } = await db.model(Counter).findOneAndUpdate({ _id: COUNTER }, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
  return `ADJ-${String(last).padStart(5, '0')}`;
}

function problems({ reason, note, lines }: StockAdjustmentDto, items: Map<string, StockItem>, digits: number): FieldError[] {
  const errors: FieldError[] = [];
  const direction = ADJUSTMENT_REASONS[reason];
  if (reason === 'other' && !note) errors.push({ field: 'note', message: 'Write down the reason' });
  lines.forEach(({ variantId, quantity, unitCost }, i) => {
    const problem = (field: string, message: string) => void errors.push({ field: `lines.${i}.${field}`, message });
    const item = items.get(variantId);
    if (!item) return problem('variantId', 'Select an item with stock tracking');
    if (lines.findIndex((line) => line.variantId === variantId) < i) return problem('variantId', 'This item is already in the list');
    const wrong = quantityProblem(quantity, item);
    if (!quantity) problem('quantity', 'Enter the quantity');
    else if (wrong) problem('quantity', wrong);
    else if (quantity < 0 && direction === 'in') problem('quantity', 'This reason can only add stock');
    else if (quantity > 0 && direction === 'out') problem('quantity', 'This reason can only take out stock');
    if (quantity <= 0) return;
    if (unitCost === null) problem('unitCost', 'Enter the cost price');
    else if (!fitsCurrency(unitCost, digits)) problem('unitCost', digits ? `Use at most ${digits} digits after the point` : 'Use a whole number');
  });
  return errors;
}

function row({ _id, number, date, branchName, reason, reference, note, lines, createdByName, createdAt, reversed }: StockAdjustment, digits: number): StockAdjustmentRowView {
  return {
    id: _id, number, date, branch: branchName, reason, reference, note, itemsCount: lines.length, value: fromMinor(lines.reduce((sum, { valueMinor }) => sum + valueMinor, 0), digits),
    createdBy: createdByName, createdAt: createdAt.toISOString(), reversed: reversed !== null,
  };
}
