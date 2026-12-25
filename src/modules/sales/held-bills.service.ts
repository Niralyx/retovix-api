import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import { Settings, Staff } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import { Customer } from '../customers/customers.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { SaleQuotesService } from './sale-quotes.service';
import type { HeldBillView, HeldListView, HeldRowView, HoldDto } from './sales.dto';
import { HeldBill, Sale } from './sales.schemas';

const MOST = 100;

/** Bills that wait for their store, while the next customer is served. */
@Injectable()
export class HeldBillsService {
  constructor(private readonly quotes: SaleQuotesService) {}

  async list(business: CurrentBusinessInfo, sessionId: string): Promise<HeldListView> {
    const { branchId } = await this.quotes.session(business, sessionId);
    const [bills, digits] = await Promise.all([business.db.model(HeldBill).find({ branchId, takenAt: null }).sort({ heldAt: -1, _id: -1 }).lean(), this.digits(business)]);
    return { items: bills.map((one) => row(one, digits)) };
  }

  async hold(business: CurrentBusinessInfo, userId: string, key: string | undefined, input: HoldDto): Promise<HeldRowView> {
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const { branchId, registerName } = await this.quotes.session(business, input.sessionId);
    const held = db.model(HeldBill);
    const [{ lines, totals, digits }, person, sold, others] = await Promise.all([
      this.quotes.price(business, input), db.model(Staff).findOne({ userId }).lean(), db.model(Sale).exists({ requestKey }), held.countDocuments({ branchId, takenAt: null, requestKey: { $ne: requestKey } }),
    ]);
    // Its payment went through and only the answer was lost. On hold it would be sold a second time.
    if (sold) throw new AppError('SALE_ALREADY_SAVED');
    if (others >= MOST) throw new AppError('HELD_BILLS_FULL');
    const waiting = { requestKey, branchId, takenAt: null };
    const bill = {
      name: input.name, heldAt: new Date(), registerName, cashierName: person?.name ?? '', discount: input.discount, customerId: input.customerId ?? null, totalMinor: totals.totalMinor,
      lines: lines.map(({ variantId, name, sku, unit, decimals, priceMinor, quantityMilli }) => ({ variantId, name, sku, unit, decimals, priceMinor, quantityMilli, discount: input.lines.find((line) => line.variantId === variantId)?.discount ?? null })),
    };
    try {
      return row(await held.findOneAndUpdate(waiting, { $set: bill, $setOnInsert: { _id: newId() } }, { upsert: true, returnDocument: 'after' }).orFail().lean(), digits);
    } catch (error) {
      if ((error as { code?: unknown }).code !== 11000) throw error;
      // The same request arrived twice at the same moment, or the bill is on another screen already.
      const same = await held.findOne(waiting).lean();
      if (!same) throw new AppError('HELD_BILL_TAKEN');
      return row(same, digits);
    }
  }

  /** Only one cashier gets it. The same key gets it again. */
  async resume(business: CurrentBusinessInfo, key: string | undefined, id: string): Promise<HeldBillView> {
    const takenKey = checkRequestKey(key);
    const held = business.db.model(HeldBill);
    const mine = { _id: id, ...inBranches(business) };
    const bill = (await held.findOneAndUpdate({ ...mine, takenAt: null }, { $set: { takenAt: new Date(), takenKey } }, { returnDocument: 'after' }).lean()) ?? (await held.findOne(mine).lean());
    if (!bill) throw new AppError('NOT_FOUND');
    if (bill.takenKey !== takenKey) throw new AppError('HELD_BILL_TAKEN');
    const [digits, customer] = await Promise.all([this.digits(business), bill.customerId ? business.db.model(Customer).findById(bill.customerId).lean() : null]);
    return {
      discount: bill.discount, customer: customer && { id: customer._id, name: customer.name, phone: customer.phone },
      lines: bill.lines.map(({ variantId, name, sku, unit, decimals, priceMinor, quantityMilli, discount }) => ({ variantId, name, sku, unit, decimals, price: fromMinor(priceMinor, digits), quantity: quantityMilli / 1000, discount })),
    };
  }

  async remove(business: CurrentBusinessInfo, id: string) {
    const held = business.db.model(HeldBill);
    const mine = { _id: id, ...inBranches(business) };
    const { deletedCount } = await held.deleteOne({ ...mine, takenAt: null });
    if (!deletedCount) throw new AppError((await held.exists(mine)) ? 'HELD_BILL_TAKEN' : 'NOT_FOUND');
  }

  private async digits({ tenant, db }: CurrentBusinessInfo) {
    return currencyDigits((await db.model(Settings).findById(tenant._id).orFail().lean()).currency);
  }
}

const row = ({ _id, name, heldAt, registerName, cashierName, lines, totalMinor }: HeldBill, digits: number): HeldRowView => ({
  id: _id, name, heldAt: heldAt.toISOString(), register: registerName, cashier: cashierName, itemsCount: lines.length, total: fromMinor(totalMinor, digits),
});
