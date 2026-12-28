import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { fromMinor } from '../../common/utils/money';
import { MoneyCategory } from '../money-records/money-records.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { PAYMENT_METHODS, type PaymentMethod } from '../sales/sales.schemas';
import { type AccountDaysDto, type CashFlowView, FLOW_GROUPS, type FlowGroup, type StatementQueryDto, type StatementView } from './account-reports.dto';
import type { MoneyAccount } from './accounts.schemas';
import { AccountsService } from './accounts.service';
import type { BookEntry, BookLine } from './book';

const PAGE = 25;
const DAY = 86_400_000;
const MOST_DAYS = 366;

interface Flow { side: 'in' | 'out'; group: FlowGroup; method: PaymentMethod | null; categoryId: string | null; amountMinor: number }
type MoneyLine = BookLine & { account: { moneyId: string } };
const isMoney = (line: BookLine): line is MoneyLine => typeof line.account !== 'string';
const later = (a: string, b: string) => (a > b ? a : b);

/** What happened to the money, read from the same book as the balances, so they always agree. */
@Injectable()
export class AccountReportsService {
  constructor(private readonly accounts: AccountsService) {}

  /** Every movement of one account, with the balance after it. */
  async statement(business: CurrentBusinessInfo, id: string, query: StatementQueryDto): Promise<StatementView> {
    const { accounts, entries, money } = await this.read(business, query);
    const account = accounts.find(({ _id }) => _id === id);
    if (!account) throw new AppError('NOT_FOUND');
    const names = new Map(accounts.map(({ _id, name }) => [_id, name]));
    const { to } = query;
    const from = later(query.from, account.openedOn);

    let openingMinor = 0;
    const found: { entry: BookEntry; line: MoneyLine }[] = [];
    for (const entry of entries) {
      if (entry.date > to) continue;
      for (const line of entry.lines) {
        if (!isMoney(line) || line.account.moneyId !== id) continue;
        // The start balance was there in the morning of its day.
        if (entry.date < from || entry.source === 'opening') openingMinor += line.amountMinor;
        else found.push({ entry, line });
      }
    }
    let [balance, inMinor, outMinor] = [openingMinor, 0, 0];
    const items = found.map(({ entry: { date, source, lines, record }, line: { amountMinor, method } }): StatementView['items'][number] => {
      balance += amountMinor;
      if (amountMinor > 0) inMinor += amountMinor;
      else outMinor -= amountMinor;
      // Bills of a day may go to more than one account too.
      const other = source === 'transfers' ? lines.filter(isMoney).find(({ account: { moneyId } }) => moneyId !== id) : undefined;
      return {
        // The start balance is not in the list.
        date, source: source as Exclude<typeof source, 'opening'>, method: method ?? null, recordId: record?.id ?? null, number: record?.number ?? '', text: record?.name ?? '',
        other: names.get(other?.account.moneyId ?? '') ?? '', isBack: record?.isBack ?? false, moneyIn: money(Math.max(amountMinor, 0)), moneyOut: money(Math.max(0 - amountMinor, 0)), balance: money(balance),
      };
    });
    const { page } = query;
    return {
      account: named(account), from, to, opening: money(openingMinor), moneyIn: money(inMinor), moneyOut: money(outMinor), closing: money(balance),
      items: page ? items.slice((page - 1) * PAGE, page * PAGE) : items, total: items.length, page: page ?? 1, pageSize: page ? PAGE : items.length,
    };
  }

  /** Where the money of all accounts came from and went to. Money between two accounts of the business is neither. */
  async cashFlow(business: CurrentBusinessInfo, query: AccountDaysDto): Promise<CashFlowView> {
    const { accounts, entries, books, money } = await this.read(business, query);
    const names = new Map((await business.db.model(MoneyCategory).find({}, { name: 1 }).lean()).map(({ _id, name }) => [_id, name]));
    const { to } = query;
    const from = later(query.from, books.startDate);

    const sums = new Map(accounts.map(({ _id }) => [_id, { opening: 0, in: 0, out: 0, moved: 0 }]));
    const days = new Map<string, { in: number; out: number }>();
    const lines = new Map<string, Flow>();
    for (const entry of entries) {
      if (entry.date > to) continue;
      const isBefore = entry.date < from || (entry.source === 'opening' && entry.date === from);
      for (const line of entry.lines) {
        const sum = isMoney(line) && sums.get(line.account.moneyId);
        if (!sum) continue;
        const flow = flowOf(entry, line);
        if (isBefore) sum.opening += line.amountMinor;
        else if (!flow) sum.moved += line.amountMinor;
        else {
          const { side, group, method, categoryId, amountMinor } = flow;
          sum[side] += amountMinor;
          const day = days.get(entry.date) ?? { in: 0, out: 0 };
          day[side] += amountMinor;
          days.set(entry.date, day);
          const key = [side, group, method, categoryId].join();
          lines.set(key, { ...flow, amountMinor: (lines.get(key)?.amountMinor ?? 0) + amountMinor });
        }
      }
    }
    const all = [...sums.values()];
    const totalOf = (part: 'opening' | 'in' | 'out') => all.reduce((total, sum) => total + sum[part], 0);
    let balance = totalOf('opening');
    const byDay = [...days].sort(([a], [b]) => a.localeCompare(b)).flatMap(([date, day]) => {
      balance += day.in - day.out;
      // Everything of it was reversed on the same day.
      return day.in === 0 && day.out === 0 ? [] : [{ date, moneyIn: money(day.in), moneyOut: money(day.out), closing: money(balance) }];
    });
    const side = (which: Flow['side']) => [...lines.values()].filter((one) => one.side === which && one.amountMinor !== 0)
      .sort((a, b) => FLOW_GROUPS.indexOf(a.group) - FLOW_GROUPS.indexOf(b.group) || order(a.method) - order(b.method) || b.amountMinor - a.amountMinor)
      .map(({ group, method, categoryId, amountMinor }) => ({ group, method, name: names.get(categoryId ?? '') ?? '', amount: money(amountMinor) }));
    return {
      from, to, opening: money(totalOf('opening')), moneyIn: money(totalOf('in')), moneyOut: money(totalOf('out')), closing: money(balance), comesFrom: side('in'), goesTo: side('out'),
      accounts: accounts.map((account) => {
        const sum = sums.get(account._id) ?? { opening: 0, in: 0, out: 0, moved: 0 };
        return { ...named(account), opening: money(sum.opening), moneyIn: money(sum.in), moneyOut: money(sum.out), moved: money(sum.moved), closing: money(sum.opening + sum.in - sum.out + sum.moved) };
      }),
      days: byDay.reverse(),
    };
  }

  private async read(business: CurrentBusinessInfo, { from, to }: AccountDaysDto) {
    if (to < from) throw AppError.onField('VALIDATION_FAILED', 'to', 'The last day is before the first one');
    if (Date.parse(to) - Date.parse(from) >= MOST_DAYS * DAY) throw AppError.onField('VALIDATION_FAILED', 'to', `Choose at most ${MOST_DAYS} days`);
    const { books, digits, ...rest } = await this.accounts.read(business);
    if (!books) throw new AppError('ACCOUNTS_NOT_STARTED');
    return { ...rest, books, money: (minor: number) => fromMinor(minor, digits) };
  }
}

const named = ({ _id, name, kind, last4 }: MoneyAccount) => ({ id: _id, name, kind, last4 });
const order = (method: PaymentMethod | null) => (method ? PAYMENT_METHODS.indexOf(method) : -1);

/** Null: it only went to another account. What was reversed is taken off its own side, so a mistake is neither income nor an expense. */
function flowOf({ source, record, lines }: BookEntry, { amountMinor, method }: BookLine): Flow | null {
  const flow = (side: Flow['side'], group: FlowGroup): Flow => ({ side, group, method: method ?? null, categoryId: record?.categoryId ?? null, amountMinor: side === 'in' ? amountMinor : 0 - amountMinor });
  switch (source) {
    case 'opening': return flow('in', 'new_accounts');
    case 'bills': return flow('in', 'sales');
    case 'returns': return flow('out', 'refunds');
    case 'income': return flow('in', 'income');
    case 'expenses': return flow('out', 'expenses');
    case 'closings': return flow(amountMinor > 0 ? 'in' : 'out', 'cash_difference');
    case 'transfers': return lines.every(isMoney) ? null : flow(amountMinor > 0 === record?.isBack ? 'out' : 'in', 'owner');
  }
}
