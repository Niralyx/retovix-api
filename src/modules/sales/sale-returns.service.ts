import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fromMinor, toMinor } from '../../common/utils/money';
import { containing } from '../../common/utils/search';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings, Staff } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { expectedCash } from '../registers/register-sessions.service';
import { Register, RegisterSession } from '../registers/registers.schemas';
import { quantityProblem, today } from '../stock/stock-items.service';
import { postStock, prepareBalances } from '../stock/stock-ledger';
import { Counter } from '../stock/stock.schemas';
import { numberSeries, returnPart, returnRounding } from './sale-math';
import { limitedTo, pageOf, paidBy } from './sale-filters.service';
import { SaleQuotesService, totalsView } from './sale-quotes.service';
import type { ReturnDto, ReturnPageView, ReturnQuoteDto, ReturnView, SalesQueryDto } from './sales.dto';
import { Payment, Sale, SaleReturn } from './sales.schemas';
import { customerView, returnRules, type ReturnRule, sellerView, soldLineView } from './sales.service';

const PAGE = 25;

/** Goods that come back, with the money for them. The bill itself stays as it was. */
@Injectable()
export class SaleReturnsService {
  constructor(private readonly quotes: SaleQuotesService) {}

  async quote(business: CurrentBusinessInfo, saleId: string, { lines }: ReturnQuoteDto) {
    const sale = await this.sale(business, saleId);
    const [rules, { digits }] = await Promise.all([returnRules(business.db, sale), this.settings(business)]);
    const parts = partsOf(sale, lines, rules);
    return totalsView(parts, refundOf(sale, parts), { inclusive: sale.taxInclusive, split: sale.taxSplit }, digits);
  }

  async create(business: CurrentBusinessInfo, userId: string, key: string | undefined, saleId: string, input: ReturnDto) {
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const { sessionId, lines, reason, method, reference, expectedTotal } = input;
    const requestHash = createHash('sha256').update(JSON.stringify([saleId, sessionId, lines.map((line) => [line.variantId, line.quantity, line.restock]), reason, method, reference])).digest('hex');
    const before = await earlier(db, requestKey, requestHash);
    if (before) return this.view(business, before);

    const [{ registerId, registerName, branchId, branchName }, sale, { settings, digits }, person] = await Promise.all([
      this.quotes.session(business, sessionId), this.sale(business, saleId), this.settings(business), db.model(Staff).findOne({ userId }).lean(),
    ]);
    const [rules, register] = await Promise.all([returnRules(db, sale), db.model(Register).findById(registerId).orFail().lean()]);
    const now = new Date();
    const date = today(settings.timezone);
    const series = numberSeries(register.code, date, settings.fiscalYearStartMonth);
    const back = partsOf(sale, lines, rules).filter(({ restocked }) => restocked);
    await Promise.all([
      back.length ? prepareBalances(db, branchId, back) : undefined,
      db.model(Counter).updateOne({ _id: `returns:${series}` }, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false }),
    ]);
    const id = newId();
    try {
      await db.transaction(async (session) => {
        // Read again: another return of this bill may have been faster. Changing the bill makes the two wait for each other.
        const current = await db.model(Sale).findById(saleId, null, { session }).orFail().lean();
        const parts = partsOf(current, lines, rules);
        const totals = refundOf(current, parts);
        if (totals.totalMinor !== toMinor(expectedTotal, digits)) throw new AppError('RETURN_TOTAL_CHANGED');
        await db.model(Sale).updateOne({ _id: saleId }, { $inc: { refundedMinor: totals.totalMinor, ...Object.fromEntries(parts.map(({ at, quantityMilli }) => [`lines.${at}.returnedMilli`, quantityMilli])) } }, { session });

        const drawer = await db.model(RegisterSession).findById(sessionId, null, { session }).orFail().lean();
        if (drawer.status !== 'open') throw new AppError('REGISTER_NOT_OPEN');
        const cashMinor = method === 'cash' ? totals.totalMinor : 0;
        if (cashMinor > expectedCash(drawer)) throw AppError.onField('VALIDATION_FAILED', 'method', 'There is not that much cash in the register');
        await db.model(RegisterSession).updateOne({ _id: sessionId }, { $inc: { returnsCount: 1, cashRefundsMinor: cashMinor } }, { session });

        const restocked = parts.filter((part) => part.restocked);
        if (restocked.length) {
          await postStock(db, { branchId, date, type: 'return', refType: 'return', refId: id }, restocked.map(({ variantId, productId, quantityMilli, costMinor }) => ({ variantId, productId, quantityMilli, valueMinor: costMinor })), session);
        }
        const { last } = await db.model(Counter).findOneAndUpdate({ _id: `returns:${series}` }, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
        await db.model(SaleReturn).create([{
          _id: id, number: `${series}R${String(last).padStart(4, '0')}`, requestKey, requestHash, saleId, saleNumber: sale.number, returnedAt: now, date, branchId, branchName, registerId, registerName, sessionId,
          cashierId: userId, cashierName: person?.name ?? '', seller: sale.seller, customer: sale.customer ?? null, reason, taxInclusive: sale.taxInclusive, taxSplit: sale.taxSplit, ...totals, lines: parts,
        }], { session });
        if (totals.totalMinor) {
          await db.model(Payment).create([{ _id: newId(), saleId, returnId: id, branchId, sessionId, method, amountMinor: 0 - totals.totalMinor, reference: method === 'cash' ? '' : reference, receivedAt: now }], { session });
        }
      });
    } catch (error) {
      // The same request arrived twice at the same moment.
      const other = await earlier(db, requestKey, requestHash);
      if (!other) throw error;
      return this.view(business, other);
    }
    return this.view(business, id);
  }

  async list(business: CurrentBusinessInfo, query: SalesQueryDto): Promise<ReturnPageView> {
    const { db } = business;
    const { search, method, page } = query;
    const text = containing(search);
    const filter = { ...limitedTo(business, query, 'returnedAt'), ...(search && { $or: [{ number: text }, { saleNumber: text }] }) };
    const [{ total, found }, { digits }] = await Promise.all([pageOf(db.model(SaleReturn), filter, { returnedAt: -1, _id: -1 }, page, PAGE, method && paidBy(method, 'return')), this.settings(business)]);
    const payments = await db.model(Payment).find({ returnId: { $in: found.map(({ _id }) => _id) } }).lean();
    return {
      total, page, pageSize: PAGE,
      items: found.map(({ _id, number, saleId, saleNumber, returnedAt, reason, cashierName, totalMinor }) => ({
        id: _id, number, saleId, saleNumber, returnedAt: returnedAt.toISOString(), reason, cashier: cashierName, method: payments.find(({ returnId }) => returnId === _id)?.method ?? null, total: fromMinor(totalMinor, digits),
      })),
    };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<ReturnView> {
    const { db } = business;
    const [found, payment, { digits }] = await Promise.all([db.model(SaleReturn).findOne({ _id: id, ...inBranches(business) }).lean(), db.model(Payment).findOne({ returnId: id }).lean(), this.settings(business)]);
    if (!found) throw new AppError('NOT_FOUND');
    const { number, saleId, saleNumber, returnedAt, branchName, registerName, cashierName, seller, customer, reason, lines, taxInclusive, taxSplit } = found;
    return {
      ...totalsView(lines, found, { inclusive: taxInclusive, split: taxSplit }, digits),
      id, number, title: 'Credit Note', saleId, saleNumber, returnedAt: returnedAt.toISOString(), branch: branchName, register: registerName, cashier: cashierName, seller: sellerView(seller), customer: customerView(customer), reason,
      lines: lines.map((line) => ({ ...soldLineView(line, digits), restocked: line.restocked })),
      refund: payment && { method: payment.method, amount: fromMinor(0 - payment.amountMinor, digits), reference: payment.reference },
    };
  }

  private async sale(business: CurrentBusinessInfo, id: string) {
    const sale = await business.db.model(Sale).findOne({ _id: id, ...inBranches(business) }).lean();
    if (!sale) throw new AppError('NOT_FOUND');
    return sale;
  }

  private async settings({ tenant, db }: CurrentBusinessInfo) {
    const settings = await db.model(Settings).findById(tenant._id).orFail().lean();
    return { settings, digits: currencyDigits(settings.currency) };
  }
}

async function earlier(db: TenantDatabase, requestKey: string, requestHash: string) {
  const found = await db.model(SaleReturn).findOne({ requestKey }, { requestHash: 1 }).lean();
  if (found && found.requestHash !== requestHash) throw new AppError('RETURN_ALREADY_SAVED');
  return found?._id;
}

/** What comes back of each line, at the price, discount and tax of the bill. */
function partsOf(sale: Sale, asked: ReturnQuoteDto['lines'], rules: Map<string, ReturnRule>) {
  if (sale.cancelled) throw new AppError('SALE_CANCELLED');
  const errors: FieldError[] = [];
  const parts = asked.flatMap(({ variantId, quantity, restock }, i) => {
    const problem = (field: string, message: string) => {
      errors.push({ field: `lines.${i}.${field}`, message });
      return [];
    };
    const at = sale.lines.findIndex((line) => line.variantId === variantId);
    const line = sale.lines[at];
    const rule = rules.get(variantId);
    if (!line || !rule) return problem('variantId', 'This item is not on the bill');
    if (asked.findIndex((one) => one.variantId === variantId) < i) return problem('variantId', 'This item is already in the list');
    if (!rule.returnable) return problem('quantity', 'This item cannot be returned');
    const wrong = quantityProblem(quantity, { decimals: rule.decimals, unit: line.unit });
    if (wrong) return problem('quantity', wrong);
    const quantityMilli = Math.round(quantity * 1000);
    const before = line.returnedMilli ?? 0;
    const left = line.quantityMilli - before;
    if (quantityMilli > left) return problem('quantity', left ? `Only ${left / 1000} can be returned` : 'All of it was returned already');
    const { name, sku, unit, hsnCode, priceMinor, taxName, rateBps, productId } = line;
    return [{ at, variantId, productId, name, sku, unit, hsnCode, priceMinor, taxName, rateBps, quantityMilli, ...returnPart(line, before, quantityMilli, { inclusive: sale.taxInclusive, split: sale.taxSplit }), restocked: rule.counted ? restock : null }];
  });
  if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
  return parts;
}

function refundOf(sale: Sale, parts: ReturnType<typeof partsOf>) {
  const add = (field: 'amountMinor' | 'discountMinor' | 'taxMinor' | 'totalMinor') => parts.reduce((sum, part) => sum + part[field], 0);
  const lines = sale.lines.map((line, i) => ({ ...line, beforeMilli: line.returnedMilli ?? 0, backMilli: parts.find(({ at }) => at === i)?.quantityMilli ?? 0 }));
  const roundingMinor = returnRounding(lines, sale.roundToMinor ?? 1, { inclusive: sale.taxInclusive, split: sale.taxSplit });
  return { amountMinor: add('amountMinor'), discountMinor: add('discountMinor'), taxMinor: add('taxMinor'), roundingMinor, totalMinor: add('totalMinor') + roundingMinor };
}
