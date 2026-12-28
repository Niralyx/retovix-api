import { Injectable } from '@nestjs/common';
import type { ClientSession, QueryFilter } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { onDays } from '../../common/http/days';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { containing } from '../../common/utils/search';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, Settings, Staff } from '../../database/tenant.schemas';
import { Books, MoneyAccount } from '../accounts/accounts.schemas';
import { inBranches, mayUseBranch, requireBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { expectedCash } from '../registers/register-sessions.service';
import { RegisterSession } from '../registers/registers.schemas';
import { today } from '../stock/stock-items.service';
import { Counter } from '../stock/stock.schemas';
import { MoneyCategoriesService } from './money-categories.service';
import type { MoneyRecordDto, MoneyRecordFileView, MoneyRecordFilterDto, MoneyRecordOptionsView, MoneyRecordPageView, MoneyRecordQueryDto, MoneyRecordView } from './money-records.dto';
import { MoneyCategory, MoneyRecord, type RecordType } from './money-records.schemas';

const PAGE = 25;
/** Rows of one file. */
const MOST_ROWS = 5000;
const PREFIX: Record<RecordType, string> = { expense: 'EXP', income: 'INC' };
const NEWEST = { date: -1, _id: -1 } as const;

/** Which way the cash of a register goes. */
const MOVE = { expense: 'out', income: 'in' } as const;

/** Expenses and income. Pending ones wait for the owner or accountant; from approval on they are in the book. */
@Injectable()
export class MoneyRecordsService {
  constructor(private readonly categories: MoneyCategoriesService) {}

  async options(business: CurrentBusinessInfo, type: RecordType): Promise<MoneyRecordOptionsView> {
    const { db, tenant } = business;
    const [{ now }, branches, categories, books, accounts, sessions] = await Promise.all([
      this.settings(business), db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(), this.categories.all(db, type), db.model(Books).findById(tenant._id).lean(),
      db.model(MoneyAccount).find({ active: true }).sort({ createdAt: 1, _id: 1 }).lean(), db.model(RegisterSession).find({ status: 'open', ...inBranches(business) }).sort({ openedAt: 1 }).lean(),
    ]);
    return {
      ready: Boolean(books), today: now, stores: branches.filter(({ _id }) => mayUseBranch(business, _id)).map(({ _id, name }) => ({ id: _id, name })),
      categories: categories.map(({ _id, name, stock, active }) => ({ id: _id, name, stock, active })),
      accounts: accounts.map(({ _id, name, kind, last4, openedOn }) => ({ id: _id, name, kind, last4, openedOn })),
      registers: sessions.map(({ _id, registerName, branchId, branchName }) => ({ sessionId: _id, name: registerName, branchId, branch: branchName })),
    };
  }

  async list(business: CurrentBusinessInfo, type: RecordType, query: MoneyRecordQueryDto): Promise<MoneyRecordPageView> {
    const { db } = business;
    const filter = this.filter(business, type, query);
    const [{ digits }, sums, found] = await Promise.all([
      this.settings(business), db.model(MoneyRecord).aggregate<{ _id: string; count: number; amountMinor: number }>([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 }, amountMinor: { $sum: '$amountMinor' } } }]),
      db.model(MoneyRecord).find(filter).sort(NEWEST).skip((query.page - 1) * PAGE).limit(PAGE).lean(),
    ]);
    const amountOf = (status: string) => fromMinor(sums.find(({ _id }) => _id === status)?.amountMinor ?? 0, digits);
    return { items: await this.views(db, found, digits), total: sums.reduce((sum, { count }) => sum + count, 0), page: query.page, pageSize: PAGE, approvedAmount: amountOf('approved'), pendingAmount: amountOf('pending') };
  }

  /** Everything that was found, for a file. */
  async file(business: CurrentBusinessInfo, type: RecordType, query: MoneyRecordFilterDto): Promise<MoneyRecordFileView> {
    const filter = this.filter(business, type, query);
    const records = business.db.model(MoneyRecord);
    const [{ digits }, total, found] = await Promise.all([this.settings(business), records.countDocuments(filter), records.find(filter).sort(NEWEST).limit(MOST_ROWS).lean()]);
    return { items: await this.views(business.db, found, digits), total };
  }

  async view(business: CurrentBusinessInfo, type: RecordType, id: string): Promise<MoneyRecordView> {
    const [record, { digits }] = await Promise.all([this.find(business, type, id), this.settings(business)]);
    const [view] = await this.views(business.db, [record], digits);
    if (!view) throw new AppError('NOT_FOUND');
    return view;
  }

  /** Approved at once when the person may approve. */
  async create(business: CurrentBusinessInfo, type: RecordType, userId: string, key: string | undefined, approves: boolean, input: MoneyRecordDto) {
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const same = () => db.model(MoneyRecord).findOne({ requestKey, type }, { _id: 1 }).lean();
    const before = await same();
    if (before) return this.view(business, type, before._id);
    const counter = { _id: `money_records:${type}` };
    const [byName] = await Promise.all([this.nameOf(db, userId), db.model(Counter).updateOne(counter, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false })]);
    const id = newId();
    try {
      await db.transaction(async (session) => {
        const { record, drawer } = await this.check(business, type, input, null, session);
        const { last } = await db.model(Counter).findOneAndUpdate(counter, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
        const number = `${PREFIX[type]}-${String(last).padStart(5, '0')}`;
        if (drawer) {
          if (type === 'expense' && record.amountMinor > expectedCash(drawer)) throw AppError.onField('VALIDATION_FAILED', 'amount', 'There is not that much cash in the register');
          await moveCash(db, drawer._id, { key: id, type: MOVE[type], amountMinor: record.amountMinor, reason: `${number}: ${record.name}`, byName }, session);
        }
        await db.model(MoneyRecord).create([{
          _id: id, type, number, requestKey, ...record, ...(drawer && { sessionId: drawer._id, registerName: drawer.registerName }), createdById: userId, createdByName: byName,
          status: approves ? 'approved' : 'pending', ...(approves && { approvedAt: new Date(), approvedByName: byName }),
        }], { session });
      });
    } catch (error) {
      // The same request arrived twice at the same moment.
      const other = await same();
      if (!other) throw error;
      return this.view(business, type, other._id);
    }
    return this.view(business, type, id);
  }

  /** Only while it is pending. */
  async update(business: CurrentBusinessInfo, type: RecordType, id: string, input: MoneyRecordDto) {
    const { db } = business;
    await db.transaction(async (session) => {
      const old = await this.pending(business, type, id, session);
      const { record } = await this.check(business, type, input, old, session);
      await db.model(MoneyRecord).updateOne({ _id: id }, { $set: record }, { session });
    });
    return this.view(business, type, id);
  }

  async approve(business: CurrentBusinessInfo, type: RecordType, userId: string, id: string) {
    const { db } = business;
    const [record, approvedByName] = await Promise.all([this.find(business, type, id), this.nameOf(db, userId)]);
    if (record.status === 'reversed') throw new AppError('MONEY_RECORD_FIXED');
    const { matchedCount } = await db.model(MoneyRecord).updateOne({ _id: id, status: 'pending' }, { $set: { status: 'approved', approvedAt: new Date(), approvedByName } });
    // Someone else deleted it in this moment. An approved one stays as it is.
    if (!matchedCount) await this.find(business, type, id);
    return this.view(business, type, id);
  }

  /** Deletes a pending one. The drawer of a register changes back too, if it is still open. */
  async remove(business: CurrentBusinessInfo, type: RecordType, userId: string, id: string) {
    const { db } = business;
    const byName = await this.nameOf(db, userId);
    await db.transaction(async (session) => {
      const record = await this.pending(business, type, id, session);
      await db.model(MoneyRecord).deleteOne({ _id: id }, { session });
      await moveBack(db, record, `${record.number} deleted`, byName, session);
    });
    return null;
  }

  /** An approved one stays in the list, and its account changes back today. */
  async reverse(business: CurrentBusinessInfo, type: RecordType, userId: string, id: string, reason: string) {
    const { db } = business;
    const [byName, { now }] = await Promise.all([this.nameOf(db, userId), this.settings(business)]);
    await db.transaction(async (session) => {
      const record = await this.find(business, type, id, session);
      if (record.status === 'reversed') return;
      if (record.status !== 'approved') throw new AppError('MONEY_RECORD_PENDING');
      await db.model(MoneyRecord).updateOne({ _id: id }, { $set: { status: 'reversed', reversed: { at: new Date(), date: now, byName, reason } } }, { session });
      await moveBack(db, record, `${record.number} reversed`, byName, session);
    });
    return this.view(business, type, id);
  }

  /** What will be saved. The books are changed too, so that a change of the accounts at the same moment waits. */
  private async check(business: CurrentBusinessInfo, type: RecordType, input: MoneyRecordDto, old: MoneyRecord | null, session: ClientSession) {
    const { db, tenant } = business;
    const { name, note, categoryId, amount, sessionId } = input;
    const { digits, now } = await this.settings(business);
    const books = await db.model(Books).findOneAndUpdate({ _id: tenant._id }, { $set: { updatedAt: new Date() } }, { session, returnDocument: 'after' }).lean();
    if (!books) throw new AppError('ACCOUNTS_NOT_STARTED');
    const errors: FieldError[] = [];
    const wrong = (field: string, message: string) => void errors.push({ field, message });

    const category = await db.model(MoneyCategory).findOne({ _id: categoryId, type }, null, { session }).lean();
    if (!category || (!category.active && categoryId !== old?.categoryId)) wrong('categoryId', 'Choose a category');
    const amountMinor = toMinor(amount, digits);
    if (!fitsCurrency(amount, digits)) wrong('amount', digits ? `Use at most ${digits} digits after the point` : 'Use a whole number');

    // The cash has moved already, so only the words can change.
    if (old?.sessionId) {
      if (amountMinor !== old.amountMinor) wrong('amount', 'The register has counted this amount. Delete this one and add it again');
      if (sessionId !== old.sessionId) wrong('accountId', 'This was cash of a register. Delete this one and add it again');
      if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
      return { record: { name, note, categoryId, amountMinor, date: old.date, branchId: old.branchId, accountId: old.accountId }, drawer: null };
    }
    let { branchId, date } = input;
    let accountId = input.accountId ?? '';
    let drawer: RegisterSession | null = null;
    if (sessionId) {
      if (old) wrong('accountId', 'To use a register, delete this one and add it again');
      drawer = await db.model(RegisterSession).findOne({ _id: sessionId, ...inBranches(business) }, null, { session }).lean();
      if (!drawer) throw new AppError('NOT_FOUND');
      if (drawer.status !== 'open') throw new AppError('REGISTER_NOT_OPEN');
      date = now;
      ({ branchId } = drawer);
      accountId = books.routes.findLast(({ from }) => from <= now)?.cash ?? '';
    } else {
      if (!mayUseBranch(business, branchId) || !(await db.model(Branch).exists({ _id: branchId }).session(session))) wrong('branchId', 'Select a store');
      if (date > now) wrong('date', 'This day has not come yet');
    }
    const account = await db.model(MoneyAccount).findById(accountId, null, { session }).lean();
    if (!account || (!account.active && accountId !== old?.accountId)) wrong('accountId', 'Choose an account');
    else if (date < account.openedOn) wrong('date', `This account begins on ${account.openedOn}. Money before that day is already in its start balance`);
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    return { record: { name, note, categoryId, amountMinor, date, branchId, accountId }, drawer };
  }

  private filter(business: CurrentBusinessInfo, type: RecordType, query: MoneyRecordFilterDto): QueryFilter<MoneyRecord> {
    const { search, categoryId, branchId, status } = query;
    if (branchId) requireBranch(business, branchId);
    const text = containing(search);
    return { type, ...(branchId ? { branchId } : inBranches(business)), ...(categoryId && { categoryId }), ...(status && { status }), ...onDays(query), ...(search && { $or: [{ number: text }, { name: text }, { note: text }] }) };
  }

  private async find(business: CurrentBusinessInfo, type: RecordType, id: string, session: ClientSession | null = null) {
    const record = await business.db.model(MoneyRecord).findOne({ _id: id, type, ...inBranches(business) }, null, { session }).lean();
    if (!record) throw new AppError('NOT_FOUND');
    return record;
  }

  private async pending(business: CurrentBusinessInfo, type: RecordType, id: string, session: ClientSession) {
    const record = await this.find(business, type, id, session);
    if (record.status !== 'pending') throw new AppError('MONEY_RECORD_FIXED');
    return record;
  }

  private async views(db: TenantDatabase, records: MoneyRecord[], digits: number): Promise<MoneyRecordView[]> {
    const named = async (type: new () => MoneyCategory | MoneyAccount | Branch, ids: string[]) => new Map((await db.model(type).find({ _id: { $in: [...new Set(ids)] } }).lean<{ _id: string; name: string; stock?: boolean }[]>()).map((one) => [one._id, one]));
    const [categories, accounts, branches] = await Promise.all([named(MoneyCategory, records.map(({ categoryId }) => categoryId)), named(MoneyAccount, records.map(({ accountId }) => accountId)), named(Branch, records.map(({ branchId }) => branchId))]);
    return records.map(({ _id, number, date, name, note, categoryId, amountMinor, branchId, accountId, sessionId, registerName, status, createdByName, createdAt, approvedAt, approvedByName, reversed }) => ({
      id: _id, number, date, name, note, categoryId, category: categories.get(categoryId)?.name ?? '', stock: categories.get(categoryId)?.stock ?? false, amount: fromMinor(amountMinor, digits), branchId, branch: branches.get(branchId)?.name ?? '',
      accountId, account: accounts.get(accountId)?.name ?? '', sessionId: sessionId ?? null, register: registerName, status, createdBy: createdByName, createdAt: createdAt.toISOString(), approvedBy: approvedByName, approvedAt: approvedAt?.toISOString() ?? null,
      reversal: reversed && { at: reversed.at.toISOString(), by: reversed.byName, reason: reversed.reason },
    }));
  }

  private async settings({ tenant, db }: CurrentBusinessInfo) {
    const { currency, timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    return { digits: currencyDigits(currency), now: today(timezone) };
  }

  private async nameOf(db: TenantDatabase, userId: string) {
    return (await db.model(Staff).findOne({ userId }).lean())?.name ?? '';
  }
}

async function moveCash(db: TenantDatabase, sessionId: string, move: { key: string; type: 'in' | 'out'; amountMinor: number; reason: string; byName: string }, session: ClientSession) {
  await db.model(RegisterSession).updateOne({ _id: sessionId, status: 'open' }, { $push: { moves: { ...move, at: new Date() } } }, { session });
}

/** After its closing the drawer was counted, so it does not change any more. */
async function moveBack(db: TenantDatabase, { _id, type, sessionId, amountMinor }: MoneyRecord, reason: string, byName: string, session: ClientSession) {
  const drawer = sessionId ? await db.model(RegisterSession).findOne({ _id: sessionId, status: 'open' }, null, { session }).lean() : null;
  if (!drawer) return;
  if (type === 'income' && amountMinor > expectedCash(drawer)) throw new AppError('REGISTER_CASH_SHORT');
  await moveCash(db, drawer._id, { key: `${_id}:back`, type: type === 'income' ? 'out' : 'in', amountMinor, reason, byName }, session);
}
