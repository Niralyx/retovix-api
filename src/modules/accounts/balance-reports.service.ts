import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { fromMinor } from '../../common/utils/money';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { MoneyCategory } from '../money-records/money-records.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { StockAdjustment, StockMovement } from '../stock/stock.schemas';
import { AccountsService } from './accounts.service';
import type { BalanceSheetView, TrialBalanceView, TrialRow } from './balance-reports.dto';
import type { Ledger } from './book';

interface StockSum { _id: { before: boolean; refType: StockMovement['refType']; reason: string | null }; valueMinor: number }

/** The accounts on one day. Everything is read from the book and the stock history, so it cannot differ from them. */
@Injectable()
export class BalanceReportsService {
  constructor(private readonly accounts: AccountsService) {}

  /** Every total since the start, on its side. */
  async trialBalance(business: CurrentBusinessInfo, date: string): Promise<TrialBalanceView> {
    const { startDate, money, accounts, ledgers, expenses, income, owner, stock, purchasesMinor, unpaidMinor } = await this.position(business, date);
    const rows: TrialBalanceView['rows'] = [];
    let [debitMinor, creditMinor] = [0, 0];
    /** More than 0 is debit. */
    const add = (row: TrialRow, amountMinor: number, name = '') => {
      if (amountMinor === 0) return;
      const [debit, credit] = [Math.max(amountMinor, 0), Math.max(0 - amountMinor, 0)];
      debitMinor += debit;
      creditMinor += credit;
      rows.push({ row, name, debit: money(debit), credit: money(credit) });
    };
    for (const { name, amountMinor } of accounts) add('account', amountMinor, name);
    add('stock_start', stock.startMinor);
    add('purchases', purchasesMinor);
    add('goods_unpaid', 0 - unpaidMinor);
    add('tax', ledgers.tax);
    add('sales', ledgers.sales);
    add('returns', ledgers.sales_returns);
    for (const { name, amountMinor } of income) add('income', amountMinor, name);
    for (const { name, amountMinor } of expenses) add('expense', amountMinor, name);
    add('rounding', ledgers.rounding);
    add('cash_difference', ledgers.cash_difference);
    add('owner_start', ledgers.opening_balance - stock.startMinor);
    add('owner_in', 0 - owner.inMinor);
    add('owner_out', owner.outMinor);
    if (debitMinor !== creditMinor) throw new Error(`The trial balance of ${business.tenant._id} on ${date} does not add up`);
    return { startDate, date, rows, total: money(debitMinor), stock: money(stock.nowMinor) };
  }

  /** What the business has, what it owes, and what is left for the owner. */
  async balanceSheet(business: CurrentBusinessInfo, date: string): Promise<BalanceSheetView> {
    const { startDate, money, accounts, ledgers, owner, stock, purchasesMinor, unpaidMinor } = await this.position(business, date);
    const has = [
      ...accounts.map(({ name, amountMinor }) => ({ row: 'account' as const, name, amountMinor })), { row: 'stock' as const, name: '', amountMinor: stock.nowMinor }, { row: 'tax' as const, name: '', amountMinor: ledgers.tax },
    ].filter(({ amountMinor }) => amountMinor > 0);
    const owes = [
      ...accounts.map(({ name, amountMinor }) => ({ row: 'account' as const, name, amountMinor: 0 - amountMinor })), { row: 'goods_unpaid' as const, name: '', amountMinor: unpaidMinor }, { row: 'tax' as const, name: '', amountMinor: 0 - ledgers.tax },
    ].filter(({ amountMinor }) => amountMinor > 0);
    const sum = (rows: { amountMinor: number }[]) => rows.reduce((total, { amountMinor }) => total + amountMinor, 0);

    const goodsCostMinor = stock.startMinor + purchasesMinor - stock.nowMinor;
    const differencesMinor = 0 - ledgers.rounding - ledgers.cash_difference;
    const profitMinor = differencesMinor - ledgers.sales - ledgers.sales_returns - ledgers.other_income - ledgers.expenses - goodsCostMinor;
    const startMinor = stock.startMinor - ledgers.opening_balance;
    const shareMinor = startMinor + owner.inMinor - owner.outMinor + profitMinor;
    if (sum(has) !== sum(owes) + shareMinor) throw new Error(`The balance sheet of ${business.tenant._id} on ${date} does not add up`);
    const view = <T extends { amountMinor: number }>({ amountMinor, ...row }: T) => ({ ...row, amount: money(amountMinor) });
    return {
      startDate, date, has: has.map(view), hasTotal: money(sum(has)), owes: owes.map(view), owesTotal: money(sum(owes)),
      share: { start: money(startMinor), putIn: money(owner.inMinor), tookOut: money(owner.outMinor), profit: money(profitMinor) }, shareTotal: money(shareMinor),
      profit: {
        sales: money(0 - ledgers.sales), returns: money(ledgers.sales_returns), goodsCost: money(goodsCostMinor), stockStart: money(stock.startMinor), purchases: money(purchasesMinor), stockNow: money(stock.nowMinor),
        income: money(0 - ledgers.other_income), expenses: money(ledgers.expenses), differences: money(differencesMinor),
      },
    };
  }

  /** Sums since the start, up to the evening of the day. More than 0 is debit. */
  private async position(business: CurrentBusinessInfo, date: string) {
    const { db } = business;
    const { books, more: stock, accounts, entries, digits, now } = await this.accounts.read(business, (found, session) => stockOn(db, found.startDate, date, session));
    if (!books || !stock) throw new AppError('ACCOUNTS_NOT_STARTED');
    const wrong = date > now ? 'This day has not come yet' : date < books.startDate ? `Your accounts begin on ${books.startDate}` : null;
    if (wrong) throw AppError.onField('VALIDATION_FAILED', 'date', wrong);

    const ledgers: Record<Ledger, number> = { opening_balance: 0, sales: 0, sales_returns: 0, tax: 0, rounding: 0, cash_difference: 0, expenses: 0, stock_purchases: 0, other_income: 0, owners_money: 0 };
    const balances = new Map<string, number>();
    const byCategory = new Map<string, { ledger: Ledger; amountMinor: number }>();
    const owner = { inMinor: 0, outMinor: 0 };
    for (const { date: day, lines, record } of entries) {
      if (day > date) continue;
      for (const { account, amountMinor } of lines) {
        if (typeof account !== 'string') {
          balances.set(account.moneyId, (balances.get(account.moneyId) ?? 0) + amountMinor);
          continue;
        }
        ledgers[account] += amountMinor;
        if (record?.categoryId) byCategory.set(record.categoryId, { ledger: account, amountMinor: (byCategory.get(record.categoryId)?.amountMinor ?? 0) + amountMinor });
        // Credit is money that came in. One that was reversed is taken off its own side.
        if (account === 'owners_money') {
          if (amountMinor < 0 === record?.isBack) owner.outMinor += amountMinor;
          else owner.inMinor -= amountMinor;
        }
      }
    }
    const names = new Map((await db.model(MoneyCategory).find({}, { name: 1 }).lean()).map(({ _id, name }) => [_id, name]));
    const categoriesOf = (ledger: Ledger) => [...byCategory].filter(([, one]) => one.ledger === ledger).map(([id, { amountMinor }]) => ({ name: names.get(id) ?? '', amountMinor })).sort((a, b) => a.name.localeCompare(b.name));
    // Goods that came without an expense for them are still to be paid. The other way round it may be flour or goods without counted stock, so it is a cost at once.
    const purchasesMinor = Math.max(ledgers.stock_purchases, stock.receivedMinor);
    return {
      startDate: books.startDate, money: (minor: number) => fromMinor(minor, digits), ledgers, owner, stock, purchasesMinor, unpaidMinor: purchasesMinor - ledgers.stock_purchases,
      accounts: accounts.map(({ _id, name, last4 }) => ({ name: last4 ? `${name} ··${last4}` : name, amountMinor: balances.get(_id) ?? 0 })), expenses: categoriesOf('expenses'), income: categoriesOf('other_income'),
    };
  }
}

/** Value of the stock at cost. Opening stock that was entered after the start was there before, so it belongs to the start. */
async function stockOn(db: TenantDatabase, startDate: string, date: string, session: ClientSession) {
  const sums = await db.model(StockMovement).aggregate<StockSum>([
    { $match: { date: { $lte: date } } },
    { $group: { _id: { before: { $lt: ['$date', startDate] }, refType: '$refType', refId: { $cond: [{ $eq: ['$refType', 'adjustment'] }, '$refId', null] } }, valueMinor: { $sum: '$valueMinor' } } },
    { $lookup: { from: db.model(StockAdjustment).collection.name, localField: '_id.refId', foreignField: '_id', pipeline: [{ $project: { reason: 1 } }], as: 'adjustment' } },
    { $group: { _id: { before: '$_id.before', refType: '$_id.refType', reason: { $ifNull: [{ $first: '$adjustment.reason' }, null] } }, valueMinor: { $sum: '$valueMinor' } } },
  ]).session(session);
  const total = (which: (one: StockSum['_id']) => boolean) => sums.filter(({ _id }) => which(_id)).reduce((sum, { valueMinor }) => sum + valueMinor, 0);
  return {
    nowMinor: total(() => true), startMinor: total(({ before, refType, reason }) => before || refType === 'import' || reason === 'opening'),
    receivedMinor: total(({ before, reason }) => !before && reason === 'received'),
  };
}
