import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { fitsCurrency, toMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, type Settings, Staff } from '../../database/tenant.schemas';
import { Customer } from '../customers/customers.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Register, RegisterSession } from '../registers/registers.schemas';
import { today } from '../stock/stock-items.service';
import { mulDiv, NotEnoughStock, postStock, prepareBalances } from '../stock/stock-ledger';
import { Counter } from '../stock/stock.schemas';
import { numberSeries } from './sale-math';
import { SaleQuotesService, taxState } from './sale-quotes.service';
import type { CheckoutDto, PaymentDto } from './sales.dto';
import { Payment, Sale } from './sales.schemas';
import { SalesService } from './sales.service';

const TITLES = { charged: 'Tax Invoice', no_gstin: 'Invoice', composition: 'Bill of Supply' } as const;

/** Turns a bill into a sale: number, stock, payments and the cash of the register, all together or not at all. */
@Injectable()
export class CheckoutService {
  constructor(private readonly quotes: SaleQuotesService, private readonly sales: SalesService) {}

  async checkout(business: CurrentBusinessInfo, userId: string, key: string | undefined, input: CheckoutDto) {
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const { sessionId, lines: asked, discount, payments, expectedTotal, customerId } = input;
    const requestHash = createHash('sha256').update(JSON.stringify([sessionId, asked.map((line) => [line.variantId, line.quantity, line.discount?.type, line.discount?.value]), discount?.type, discount?.value, payments.map((one) => [one.method, one.amount, one.reference]), customerId ?? null])).digest('hex');
    const before = await earlier(db, requestKey, requestHash);
    if (before) return this.sales.view(business, before);

    const { registerId, registerName, branchId, branchName } = await this.quotes.session(business, sessionId);
    const [{ lines, digits, rules, settings, totals }, register, branch, person, customer] = await Promise.all([
      this.quotes.price(business, input), db.model(Register).findById(registerId).orFail().lean(), db.model(Branch).findById(branchId).orFail().lean(), db.model(Staff).findOne({ userId }).lean(), customerId ? db.model(Customer).findById(customerId).lean() : null,
    ]);
    if (totals.totalMinor !== toMinor(expectedTotal, digits)) throw new AppError('SALE_TOTAL_CHANGED');
    if (customerId && !customer) throw AppError.onField('VALIDATION_FAILED', 'customerId', 'This customer was deleted. Choose another one');
    const paid = checkPayments(payments, totals.totalMinor, digits);

    const tracked = lines.filter((line) => line.tracked);
    const now = new Date();
    const date = today(settings.timezone);
    // Registers with the same code in two stores share a series, so a number exists once.
    const series = numberSeries(register.code, date, settings.fiscalYearStartMonth);
    await Promise.all([
      tracked.length ? prepareBalances(db, branchId, tracked) : undefined,
      db.model(Counter).updateOne({ _id: `sales:${series}` }, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false }),
    ]);
    const id = newId();
    try {
      await db.transaction(async (session) => {
        const open = await db.model(RegisterSession).updateOne({ _id: sessionId, status: 'open' }, { $inc: { salesCount: 1, cashSalesMinor: paid.cashMinor } }, { session });
        if (!open.matchedCount) throw new AppError('REGISTER_NOT_OPEN');
        const movements = tracked.length ? await postStock(db, { branchId, date, type: 'sale', refType: 'sale', refId: id }, tracked.map(({ variantId, productId, quantityMilli }) => ({ variantId, productId, quantityMilli: -quantityMilli })), session) : [];
        const { last } = await db.model(Counter).findOneAndUpdate({ _id: `sales:${series}` }, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
        await db.model(Sale).create([{
          _id: id, number: series + String(last).padStart(5, '0'), requestKey, requestHash, soldAt: now, date, branchId, branchName, registerId, registerName, sessionId, cashierId: userId, cashierName: person?.name ?? '',
          seller: { name: settings.gst?.tradeName || settings.businessName, legalName: settings.legalName, address: branch.address, phone: branch.phone || settings.phone, taxNumber: branch.taxNumber || settings.taxNumber },
          ...(customer && { customerId: customer._id, customer: { name: customer.name, phone: customer.phone, taxNumber: customer.taxNumber, address: customer.address } }),
          title: titleOf(settings), taxInclusive: rules.inclusive, taxSplit: rules.split, ...totals, receivedMinor: paid.receivedMinor, changeMinor: paid.changeMinor,
          lines: lines.map(({ variantId, productId, name, sku, unit, hsnCode, quantityMilli, priceMinor, amountMinor, discountMinor, taxableMinor, taxName, rateBps, taxMinor, totalMinor, unitCostMinor }) => {
            const movement = movements.find((one) => one.variantId === variantId);
            return { variantId, productId, name, sku, unit, hsnCode, quantityMilli, priceMinor, amountMinor, discountMinor, taxableMinor, taxName, rateBps, taxMinor, totalMinor, costMinor: movement ? 0 - movement.valueMinor : mulDiv(unitCostMinor, quantityMilli, 1000) };
          }),
        }], { session });
        if (paid.payments.length) await db.model(Payment).insertMany(paid.payments.map((payment) => ({ ...payment, _id: newId(), saleId: id, branchId, sessionId, receivedAt: now })), { session });
      });
    } catch (error) {
      if (error instanceof NotEnoughStock) {
        const at = asked.findIndex(({ variantId }) => variantId === error.variantId);
        throw AppError.onField('VALIDATION_FAILED', `lines.${at}.quantity`, error.onHandMilli > 0 ? `Only ${error.onHandMilli / 1000} in stock` : 'Out of stock');
      }
      // The same request arrived twice at the same moment.
      const other = (error as { code?: unknown }).code === 11000 ? await earlier(db, requestKey, requestHash) : null;
      if (!other) throw error;
      return this.sales.view(business, other);
    }
    return this.sales.view(business, id);
  }
}

/** The sale that this key made already. A changed bill may not hide behind it. */
async function earlier(db: TenantDatabase, requestKey: string, requestHash: string) {
  const sale = await db.model(Sale).findOne({ requestKey }, { requestHash: 1 }).lean();
  if (sale && sale.requestHash !== requestHash) throw new AppError('SALE_ALREADY_SAVED');
  return sale?._id;
}

const titleOf = (settings: Settings) => (settings.address.country === 'IN' ? TITLES[taxState(settings)] : 'Invoice');

/** Only cash can be more than what is due: the rest is the change. */
function checkPayments(given: PaymentDto[], totalMinor: number, digits: number) {
  const errors: FieldError[] = [];
  const payments = given.map(({ method, amount, reference }, i) => {
    if (!fitsCurrency(amount, digits)) errors.push({ field: `payments.${i}.amount`, message: digits ? `Use at most ${digits} digits after the point` : 'Use a whole number' });
    if (given.findIndex((one) => one.method === method) < i) errors.push({ field: `payments.${i}.method`, message: 'Enter each method once' });
    return { method, amountMinor: toMinor(amount, digits), reference: method === 'cash' ? '' : reference };
  });
  const add = (all: typeof payments) => all.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  const receivedMinor = add(payments);
  const changeMinor = receivedMinor - totalMinor;
  const cash = payments.find(({ method }) => method === 'cash');
  if (changeMinor < 0) errors.push({ field: 'payments', message: 'The payment is less than the total' });
  else if (add(payments.filter((one) => one !== cash)) > totalMinor) errors.push({ field: 'payments', message: 'Card and UPI cannot be more than the total' });
  if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
  const cashMinor = cash ? cash.amountMinor - changeMinor : 0;
  return { receivedMinor, changeMinor, cashMinor, payments: payments.map((one) => (one === cash ? { ...one, amountMinor: cashMinor } : one)).filter(({ amountMinor }) => amountMinor > 0) };
}
