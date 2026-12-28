import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings } from '../../database/tenant.schemas';
import { MoneyRecord } from '../money-records/money-records.schemas';
import { MoneyTransfer } from '../money-transfers/money-transfers.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { today } from '../stock/stock-items.service';
import type { AccountDto, AccountsView, NewAccountDto, SalesRouteDto, StartAccountsDto } from './accounts.dto';
import { ACCOUNT_KINDS, Books, MoneyAccount, type SalesRoute } from './accounts.schemas';
import { type BookEntry, readBook } from './book';

const METHODS = ['cash', 'upi', 'card'] as const;
const uses = ({ cash, upi, card }: SalesRoute, id: string) => [cash, upi, card].includes(id);
interface Change { books: Books; accounts: MoneyAccount[]; session: ClientSession; now: string; digits: number; /** The first expense, income or transfer of each account. */ firstUsed: Map<string, string> }

/** Where the money of the business is, and which account the money of bills goes to. */
@Injectable()
export class AccountsService {
  /** Everything as it is at one moment. `books` is null before the accounts were started. `also` reads more at the same moment. */
  async read<T = null>(business: CurrentBusinessInfo, also?: (books: Books, session: ClientSession) => Promise<T>) {
    const { db, tenant } = business;
    const { digits, timezone, now } = await this.settings(business);
    let books: Books | null = null;
    let accounts: MoneyAccount[] = [];
    let firstUsed = new Map<string, string>();
    let entries: BookEntry[] = [];
    let more: T | null = null;
    await db.transaction(async (session) => {
      books = await db.model(Books).findById(tenant._id, null, { session }).lean();
      if (!books) return;
      accounts = (await db.model(MoneyAccount).find({}, null, { session }).sort({ createdAt: 1, _id: 1 }).lean()).sort((a, b) => ACCOUNT_KINDS.indexOf(a.kind) - ACCOUNT_KINDS.indexOf(b.kind));
      firstUsed = await firstUses(db, session);
      entries = await readBook(db, books, accounts, timezone, session);
      if (also) more = await also(books, session);
    });
    // Set inside the transaction, which the compiler does not follow.
    return { books: books as Books | null, more: more as T | null, accounts, entries, firstUsed, digits, now };
  }

  async list(business: CurrentBusinessInfo): Promise<AccountsView> {
    const { books: found, accounts, entries, firstUsed, digits, now } = await this.read(business);
    const sums = new Map<string, { inMinor: number; outMinor: number }>();
    for (const { source, lines } of entries) {
      for (const { account, amountMinor } of lines) {
        if (typeof account === 'string' || source === 'opening') continue;
        const { inMinor, outMinor } = sums.get(account.moneyId) ?? { inMinor: 0, outMinor: 0 };
        sums.set(account.moneyId, amountMinor > 0 ? { inMinor: inMinor + amountMinor, outMinor } : { inMinor, outMinor: outMinor - amountMinor });
      }
    }
    if (!found) return { today: now, startDate: null, sales: null, accounts: [], total: 0 };
    const balance = ({ _id, openingMinor }: MoneyAccount) => openingMinor + (sums.get(_id)?.inMinor ?? 0) - (sums.get(_id)?.outMinor ?? 0);
    const money = (minor: number) => fromMinor(minor, digits);
    return {
      today: now, startDate: found.startDate, sales: found.routes.at(-1) ?? null, total: money(accounts.reduce((sum, one) => sum + balance(one), 0)),
      accounts: accounts.map((one) => ({
        id: one._id, name: one.name, kind: one.kind, last4: one.last4, openedOn: one.openedOn, active: one.active, openingBalance: money(one.openingMinor),
        moneyIn: money(sums.get(one._id)?.inMinor ?? 0), moneyOut: money(sums.get(one._id)?.outMinor ?? 0), balance: money(balance(one)), used: firstUsed.has(one._id) || found.routes.some((route) => uses(route, one._id)),
      })),
    };
  }

  /** The cash of the shop and its bank account. Card and UPI go to the bank until the owner changes it. */
  async start(business: CurrentBusinessInfo, { startDate, cashBalance, bankName, bankLast4, bankBalance }: StartAccountsDto) {
    const { db, tenant } = business;
    const { digits, now } = await this.settings(business);
    const errors = [...dayProblem('startDate', startDate, now), ...moneyProblem('cashBalance', cashBalance, digits), ...moneyProblem('bankBalance', bankBalance, digits)];
    if (bankName.toLowerCase() === 'cash') errors.push({ field: 'bankName', message: 'Enter the name of the bank' });
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    const [cash, bank] = [newId(), newId()];
    await db.transaction(async (session) => {
      await db.model(Books).create([{ _id: tenant._id, startDate, routes: [{ from: startDate, cash, upi: bank, card: bank }] }], { session });
      await db.model(MoneyAccount).create([
        { _id: cash, name: 'Cash', kind: 'cash', openedOn: startDate, openingMinor: toMinor(cashBalance, digits) },
        { _id: bank, name: bankName, kind: 'bank', last4: bankLast4, openedOn: startDate, openingMinor: toMinor(bankBalance, digits) },
      ], { session, ordered: true });
    }).catch((error: unknown) => { throw isTaken(error) ? new AppError('ACCOUNTS_STARTED') : error; });
    return this.list(business);
  }

  async create(business: CurrentBusinessInfo, input: NewAccountDto) {
    await this.change(business, async (change) => {
      check(change, input, input.kind, null);
      const { openingBalance, ...rest } = input;
      await business.db.model(MoneyAccount).create([{ _id: newId(), ...rest, openingMinor: toMinor(openingBalance, change.digits) }], { session: change.session });
    });
    return this.list(business);
  }

  async update(business: CurrentBusinessInfo, id: string, input: AccountDto) {
    await this.change(business, async (change) => {
      const old = find(change, id);
      check(change, input, old.kind, old);
      const { name, last4, openedOn, openingBalance } = input;
      await business.db.model(MoneyAccount).updateOne({ _id: id }, { $set: { name, last4, openedOn, openingMinor: toMinor(openingBalance, change.digits) } }, { session: change.session });
    });
    return this.list(business);
  }

  async setActive(business: CurrentBusinessInfo, id: string, active: boolean) {
    await this.change(business, async (change) => {
      find(change, id);
      const current = change.books.routes.at(-1);
      if (!active && current && uses(current, id)) throw new AppError('ACCOUNT_GETS_SALES');
      await business.db.model(MoneyAccount).updateOne({ _id: id }, { $set: { active } }, { session: change.session });
    });
    return this.list(business);
  }

  async remove(business: CurrentBusinessInfo, id: string) {
    await this.change(business, async (change) => {
      find(change, id);
      if (change.firstUsed.has(id) || change.books.routes.some((route) => uses(route, id))) throw new AppError('ACCOUNT_IN_USE');
      await business.db.model(MoneyAccount).deleteOne({ _id: id }, { session: change.session });
    });
    return this.list(business);
  }

  async setStartDate(business: CurrentBusinessInfo, startDate: string) {
    const { db, tenant } = business;
    await this.change(business, async ({ books, accounts, session, now, firstUsed }) => {
      const wrong = (message: string) => AppError.onField('VALIDATION_FAILED', 'startDate', message);
      const [problem] = dayProblem('startDate', startDate, now);
      if (problem) throw wrong(problem.message);
      const [first, ...later] = books.routes;
      if (!first) return;
      if (later.some(({ from }) => from <= startDate)) throw wrong('Bills went to other accounts before this day. Choose an earlier one');
      const early = accounts.find(({ openedOn }) => openedOn !== books.startDate && openedOn < startDate);
      if (early) throw wrong(`${early.name} began before this day. Choose an earlier one`);
      if ([...firstUsed.values()].some((day) => day < startDate)) throw wrong('There are expenses, income or transfers before this day. Choose an earlier one');
      await db.model(MoneyAccount).updateMany({ openedOn: books.startDate }, { $set: { openedOn: startDate } }, { session });
      await db.model(Books).updateOne({ _id: tenant._id }, { $set: { startDate, routes: [{ ...first, from: startDate }, ...later] } }, { session });
    });
    return this.list(business);
  }

  /** Replaces what was chosen for this day and later ones. */
  async setSales(business: CurrentBusinessInfo, { from, cash, upi, card }: SalesRouteDto) {
    const { db, tenant } = business;
    await this.change(business, async ({ books, accounts, session, now }) => {
      const errors = dayProblem('from', from, now);
      if (from < books.startDate) errors.push({ field: 'from', message: 'This is before the start date of your accounts' });
      const chosen = { cash, upi, card };
      for (const method of METHODS) {
        const account = accounts.find(({ _id }) => _id === chosen[method]);
        const message = !account?.active ? 'Choose an account' : (account.kind === 'cash') !== (method === 'cash') ? `Choose ${method === 'cash' ? 'a cash account' : 'an account that is not cash'}` : account.openedOn > from ? `This account begins later, on ${account.openedOn}` : null;
        if (message) errors.push({ field: method, message });
      }
      if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
      await db.model(Books).updateOne({ _id: tenant._id }, { $set: { routes: [...books.routes.filter((route) => route.from < from), { from, ...chosen }] } }, { session });
    });
    return this.list(business);
  }

  /** Changing the books first makes two changes at the same moment wait for each other. */
  private async change(business: CurrentBusinessInfo, work: (change: Change) => Promise<void>) {
    const { db, tenant } = business;
    const { digits, now } = await this.settings(business);
    await db.transaction(async (session) => {
      const books = await db.model(Books).findOneAndUpdate({ _id: tenant._id }, { $set: { updatedAt: new Date() } }, { session, returnDocument: 'after' }).lean();
      if (!books) throw new AppError('ACCOUNTS_NOT_STARTED');
      const accounts = await db.model(MoneyAccount).find({}, null, { session }).lean();
      await work({ books, accounts, session, now, digits, firstUsed: await firstUses(db, session) });
    });
  }

  private async settings({ tenant, db, branchIds }: CurrentBusinessInfo) {
    // Balances are of all stores together, so somebody of one store may not see them.
    if (branchIds) throw new AppError('ACCOUNTS_ALL_STORES');
    const { currency, timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    return { digits: currencyDigits(currency), timezone, now: today(timezone) };
  }
}

const isTaken = (error: unknown) => (error as { code?: unknown }).code === 11000;

/** The day of the first expense, income or transfer of each account. */
async function firstUses(db: TenantDatabase, session: ClientSession) {
  const days = new Map<string, string>();
  const note = (uses: { _id: string | null; day: string }[]) => { for (const { _id, day } of uses) if (_id && day < (days.get(_id) ?? '9999')) days.set(_id, day); };
  const firstBy = (field: string) => [{ $group: { _id: `$${field}`, day: { $min: '$date' as const } } }];
  note(await db.model(MoneyRecord).aggregate<{ _id: string; day: string }>(firstBy('accountId')).session(session));
  note(await db.model(MoneyTransfer).aggregate<{ _id: string | null; day: string }>(firstBy('fromId')).session(session));
  note(await db.model(MoneyTransfer).aggregate<{ _id: string | null; day: string }>(firstBy('toId')).session(session));
  return days;
}

function find({ accounts }: Change, id: string) {
  const account = accounts.find(({ _id }) => _id === id);
  if (!account) throw new AppError('NOT_FOUND');
  return account;
}

const dayProblem = (field: string, day: string, now: string): FieldError[] => (day > now ? [{ field, message: 'This day has not come yet' }] : []);
const moneyProblem = (field: string, amount: number, digits: number): FieldError[] => (fitsCurrency(amount, digits) ? [] : [{ field, message: digits ? `Use at most ${digits} digits after the point` : 'Use a whole number' }]);

function check({ books, accounts, now, digits, firstUsed }: Change, { name, openedOn, openingBalance }: AccountDto, kind: MoneyAccount['kind'], old: MoneyAccount | null) {
  const errors = [...dayProblem('openedOn', openedOn, now), ...moneyProblem('openingBalance', openingBalance, digits)];
  if (accounts.some((one) => one._id !== old?._id && one.name.toLowerCase() === name.toLowerCase())) errors.push({ field: 'name', message: 'Another account has this name' });
  if (kind === 'cash' && openingBalance < 0) errors.push({ field: 'openingBalance', message: 'Cash cannot be less than 0' });
  if (openedOn < books.startDate) errors.push({ field: 'openedOn', message: 'This is before the start date of your accounts' });
  const first = old && books.routes.find((route) => uses(route, old._id));
  if (first && openedOn > first.from) errors.push({ field: 'openedOn', message: 'Bills went to this account before this day' });
  if (old && openedOn > (firstUsed.get(old._id) ?? openedOn)) errors.push({ field: 'openedOn', message: 'Expenses, income or transfers used this account before this day' });
  if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
}
