import type { ClientSession, PipelineStage } from 'mongoose';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { MoneyCategory, MoneyRecord } from '../money-records/money-records.schemas';
import { MoneyTransfer } from '../money-transfers/money-transfers.schemas';
import { RegisterSession } from '../registers/registers.schemas';
import { Payment, type PaymentMethod, Sale, SaleReturn } from '../sales/sales.schemas';
import type { Books, MoneyAccount } from './accounts.schemas';

/** The other side of money. An account of money is named by its id. */
export type Ledger = 'opening_balance' | 'sales' | 'sales_returns' | 'tax' | 'rounding' | 'cash_difference' | 'expenses' | 'stock_purchases' | 'other_income' | 'owners_money';
export interface BookLine {
  account: Ledger | { moneyId: string };
  /** More than 0 is debit, less than 0 is credit. */
  amountMinor: number;
  /** How bills and refunds were paid. */
  method?: PaymentMethod;
}
/** The lines of an entry add up to 0. */
export interface BookEntry {
  date: string;
  source: 'opening' | 'bills' | 'returns' | 'closings' | 'expenses' | 'income' | 'transfers';
  lines: BookLine[];
  /** The expense, income or transfer that it is from. The others are sums of a day. */
  record?: { id: string; number: string; name: string; categoryId: string | null; /** The day it was reversed. */ isBack: boolean };
}

interface PaidSum { _id: { day: string; method: PaymentMethod; back: boolean }; amountMinor: number }
interface BillSum { _id: string; totalMinor: number; taxMinor: number; roundingMinor: number }
interface ClosingSum { _id: string; overMinor: number; shortMinor: number }

const DAY = 86_400_000;

/**
 * The book of a business: one entry for each day and source, read from the bills, returns, payments, closings, expenses, income and transfers themselves.
 * So it cannot differ from them, and nobody types them again. Cancelled bills do not count.
 * Cash that is put into a register or taken out of it stays cash of the shop, so it is not in the book.
 */
export async function readBook(db: TenantDatabase, { startDate, routes }: Pick<Books, 'startDate' | 'routes'>, accounts: Pick<MoneyAccount, '_id' | 'openedOn' | 'openingMinor'>[], timezone: string, session: ClientSession): Promise<BookEntry[]> {
  // The day decides, always worked out from the moment. A day more on this side lets the indexes find them in any timezone.
  const since = { $gte: new Date(Date.parse(startDate) - DAY) };
  const dayOf = (moment: string) => ({ $dateToString: { date: `$${moment}`, format: '%Y-%m-%d', timezone } });
  const fromStart = (moment: string, where: object): PipelineStage[] => [{ $match: { ...where, [moment]: since } }, { $set: { day: dayOf(moment) } }, { $match: { day: { $gte: startDate } } }];
  const sums = { totalMinor: { $sum: '$totalMinor' }, taxMinor: { $sum: '$taxMinor' }, roundingMinor: { $sum: { $ifNull: ['$roundingMinor', 0] } } };

  // One after the other: a transaction does not allow more, and sees all of them at the same moment.
  const paid = await db.model(Payment).aggregate<PaidSum>([
    ...fromStart('receivedAt', { cancelled: { $ne: true } }), { $group: { _id: { day: '$day', method: '$method', back: { $gt: ['$returnId', null] } }, amountMinor: { $sum: '$amountMinor' } } },
  ]).session(session);
  const sold = await db.model(Sale).aggregate<BillSum>([...fromStart('soldAt', { cancelled: null }), { $group: { _id: '$day', ...sums } }]).session(session);
  const back = await db.model(SaleReturn).aggregate<BillSum>([...fromStart('returnedAt', {}), { $group: { _id: '$day', ...sums } }]).session(session);
  const difference = { $subtract: ['$countedMinor', '$expectedMinor'] };
  const closed = await db.model(RegisterSession).aggregate<ClosingSum>([
    ...fromStart('closedAt', { status: 'closed' }), { $group: { _id: '$day', overMinor: { $sum: { $max: [difference, 0] } }, shortMinor: { $sum: { $min: [difference, 0] } } } },
  ]).session(session);

  const records = await db.model(MoneyRecord).find({ status: { $in: ['approved', 'reversed'] }, date: { $gte: startDate } }, { type: 1, number: 1, name: 1, date: 1, accountId: 1, categoryId: 1, amountMinor: 1, reversed: 1 }, { session }).sort({ date: 1, _id: 1 }).lean();
  const goods = await db.model(MoneyCategory).distinct('_id', { stock: true }).session(session);
  const taxPaid = await db.model(MoneyCategory).distinct('_id', { tax: true }).session(session);

  const transfers = await db.model(MoneyTransfer).find({ date: { $gte: startDate } }, { number: 1, note: 1, date: 1, fromId: 1, toId: 1, amountMinor: 1, reversed: 1 }, { session }).sort({ date: 1, _id: 1 }).lean();

  const accountOn = (day: string, method: PaymentMethod) => {
    const route = routes.findLast(({ from }) => from <= day) ?? routes[0];
    if (!route) throw new Error('The books have no accounts for sales');
    return { moneyId: route[method] };
  };
  const moneyOf = (day: string, isBack: boolean) => paid.filter(({ _id }) => _id.day === day && _id.back === isBack).map(({ _id, amountMinor }) => ({ account: accountOn(day, _id.method), amountMinor, method: _id.method })).sort((a, b) => a.method.localeCompare(b.method));
  const entry = (date: string, source: BookEntry['source'], lines: BookLine[], record?: BookEntry['record']): BookEntry => ({ date, source, lines: lines.filter(({ amountMinor }) => amountMinor !== 0), ...(record && { record }) });

  const recordEntry = (date: string, { _id, number, name, type, accountId, categoryId, amountMinor }: Pick<MoneyRecord, '_id' | 'number' | 'name' | 'type' | 'accountId' | 'categoryId' | 'amountMinor'>, isBack: boolean) => {
    const received = (type === 'income') === isBack ? 0 - amountMinor : amountMinor;
    const other = type === 'income' ? 'other_income' : goods.includes(categoryId) ? 'stock_purchases' : taxPaid.includes(categoryId) ? 'tax' : 'expenses';
    return entry(date, type === 'income' ? 'income' : 'expenses', [{ account: { moneyId: accountId }, amountMinor: received }, { account: other, amountMinor: 0 - received }], { id: _id, number, name, categoryId, isBack });
  };

  /** Without an account the money is from the owner, or for them. */
  const placeOf = (id: string | null) => (id ? { moneyId: id } : 'owners_money');
  const move = (date: string, { _id, number, note, fromId, toId, amountMinor }: Pick<MoneyTransfer, '_id' | 'number' | 'note' | 'fromId' | 'toId' | 'amountMinor'>, isBack: boolean) => {
    const received = isBack ? 0 - amountMinor : amountMinor;
    return entry(date, 'transfers', [{ account: placeOf(toId), amountMinor: received }, { account: placeOf(fromId), amountMinor: 0 - received }], { id: _id, number, name: note, categoryId: null, isBack });
  };

  return [
    ...accounts.map(({ _id, openedOn, openingMinor }) => entry(openedOn, 'opening', [{ account: { moneyId: _id }, amountMinor: openingMinor }, { account: 'opening_balance', amountMinor: 0 - openingMinor }])),
    ...sold.map(({ _id: day, totalMinor, taxMinor, roundingMinor }) => entry(day, 'bills', [
      ...moneyOf(day, false), { account: 'sales', amountMinor: taxMinor + roundingMinor - totalMinor }, { account: 'tax', amountMinor: 0 - taxMinor }, { account: 'rounding', amountMinor: 0 - roundingMinor },
    ])),
    ...back.map(({ _id: day, totalMinor, taxMinor, roundingMinor }) => entry(day, 'returns', [
      ...moneyOf(day, true), { account: 'sales_returns', amountMinor: totalMinor - taxMinor - roundingMinor }, { account: 'tax', amountMinor: taxMinor }, { account: 'rounding', amountMinor: roundingMinor },
    ])),
    // A mistake stays on its day, and comes back on the day it was reversed.
    ...records.flatMap((one) => [recordEntry(one.date, one, false), ...(one.reversed ? [recordEntry(one.reversed.date, one, true)] : [])]),
    ...transfers.flatMap((one) => [move(one.date, one, false), ...(one.reversed ? [move(one.reversed.date, one, true)] : [])]),
    // Too much and too little on one day stay two lines, so the page shows both.
    ...closed.flatMap(({ _id: day, overMinor, shortMinor }) => [overMinor, shortMinor].map((amountMinor) => entry(day, 'closings', [{ account: accountOn(day, 'cash'), amountMinor }, { account: 'cash_difference', amountMinor: 0 - amountMinor }]))),
  ].filter(({ lines }) => lines.length > 0).sort((a, b) => a.date.localeCompare(b.date));
}
