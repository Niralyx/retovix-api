import { Injectable } from '@nestjs/common';
import type { ClientSession, QueryFilter } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { onDays } from '../../common/http/days';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { containing } from '../../common/utils/search';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings, Staff } from '../../database/tenant.schemas';
import { Books, MoneyAccount } from '../accounts/accounts.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { moveCash } from '../registers/drawer';
import { expectedCash } from '../registers/register-sessions.service';
import { RegisterSession } from '../registers/registers.schemas';
import { pageOf } from '../sales/sale-filters.service';
import { today } from '../stock/stock-items.service';
import { Counter } from '../stock/stock.schemas';
import type { MoneyTransferDto, MoneyTransferFileView, MoneyTransferFilterDto, MoneyTransferOptionsView, MoneyTransferPageView, MoneyTransferQueryDto, MoneyTransferView } from './money-transfers.dto';
import { MoneyTransfer, type TransferKind } from './money-transfers.schemas';

const PAGE = 25;
/** Rows of one file. */
const MOST_ROWS = 5000;
const COUNTER = { _id: 'money_transfers' };
const NEWEST = { date: -1, _id: -1 } as const;
const SIDES = ['from', 'to'] as const;
type Side = (typeof SIDES)[number];
/** The side that is the owner has no account. */
const OWNER: Record<TransferKind, Side | null> = { transfer: null, owner_in: 'from', owner_out: 'to' };

@Injectable()
export class MoneyTransfersService {
  async options(business: CurrentBusinessInfo): Promise<MoneyTransferOptionsView> {
    allStores(business);
    const sessions = await business.db.model(RegisterSession).find({ status: 'open' }).sort({ openedAt: 1 }).lean();
    return { registers: sessions.map(({ _id, registerName, branchId, branchName }) => ({ sessionId: _id, name: registerName, branchId, branch: branchName })) };
  }

  async list(business: CurrentBusinessInfo, query: MoneyTransferQueryDto): Promise<MoneyTransferPageView> {
    allStores(business);
    const { db } = business;
    const filter = filterOf(query);
    const [{ digits }, { total, found }, sums] = await Promise.all([
      this.settings(business), pageOf(db.model(MoneyTransfer), filter, NEWEST, query.page, PAGE),
      db.model(MoneyTransfer).aggregate<{ _id: TransferKind; amountMinor: number }>([{ $match: { $and: [filter, { reversed: null }] } }, { $group: { _id: '$kind', amountMinor: { $sum: '$amountMinor' } } }]),
    ]);
    const sumOf = (kind: TransferKind) => fromMinor(sums.find(({ _id }) => _id === kind)?.amountMinor ?? 0, digits);
    return { items: await views(db, found, digits), total, page: query.page, pageSize: PAGE, ownerIn: sumOf('owner_in'), ownerOut: sumOf('owner_out') };
  }

  /** Everything that was found, for a file. */
  async file(business: CurrentBusinessInfo, query: MoneyTransferFilterDto): Promise<MoneyTransferFileView> {
    allStores(business);
    const [{ digits }, { total, found }] = await Promise.all([this.settings(business), pageOf(business.db.model(MoneyTransfer), filterOf(query), NEWEST, 1, MOST_ROWS)]);
    return { items: await views(business.db, found, digits), total };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<MoneyTransferView> {
    allStores(business);
    const [transfer, { digits }] = await Promise.all([business.db.model(MoneyTransfer).findById(id).lean(), this.settings(business)]);
    const [view] = await views(business.db, transfer ? [transfer] : [], digits);
    if (!view) throw new AppError('NOT_FOUND');
    return view;
  }

  async create(business: CurrentBusinessInfo, userId: string, key: string | undefined, input: MoneyTransferDto) {
    allStores(business);
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const same = () => db.model(MoneyTransfer).findOne({ requestKey }, { _id: 1 }).lean();
    const before = await same();
    if (before) return this.view(business, before._id);
    const [byName] = await Promise.all([this.nameOf(db, userId), db.model(Counter).updateOne(COUNTER, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false })]);
    const id = newId();
    try {
      await db.transaction(async (session) => {
        const { transfer, drawer, names } = await this.check(business, input, session);
        const { last } = await db.model(Counter).findOneAndUpdate(COUNTER, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
        const number = `TRF-${String(last).padStart(5, '0')}`;
        if (drawer) {
          const isOut = drawer.side === 'from';
          await moveCash(db, drawer.id, { key: id, type: isOut ? 'out' : 'in', amountMinor: transfer.amountMinor, reason: `${number}: ${isOut ? 'To' : 'From'} ${names[isOut ? 'to' : 'from'] || 'the owner'}`, byName }, session);
        }
        await db.model(MoneyTransfer).create([{ _id: id, number, requestKey, ...transfer, ...(drawer && { sessionId: drawer.id, registerName: drawer.name, registerSide: drawer.side }), createdById: userId, createdByName: byName }], { session });
      });
    } catch (error) {
      // The same request arrived twice at the same moment.
      const other = await same();
      if (!other) throw error;
      return this.view(business, other._id);
    }
    return this.view(business, id);
  }

  /** It stays in the list, and the money goes back today. */
  async reverse(business: CurrentBusinessInfo, userId: string, id: string, reason: string) {
    allStores(business);
    const { db } = business;
    const [byName, { now }] = await Promise.all([this.nameOf(db, userId), this.settings(business)]);
    await db.transaction(async (session) => {
      const transfer = await db.model(MoneyTransfer).findById(id, null, { session }).lean();
      if (!transfer) throw new AppError('NOT_FOUND');
      if (transfer.reversed) return;
      const { sessionId, registerSide, amountMinor, number } = transfer;
      await db.model(MoneyTransfer).updateOne({ _id: id }, { $set: { reversed: { at: new Date(), date: now, byName, reason } } }, { session });
      // After its closing the drawer was counted, so it does not change any more.
      const drawer = sessionId ? await db.model(RegisterSession).findOne({ _id: sessionId, status: 'open' }, null, { session }).lean() : null;
      if (!drawer) return;
      if (registerSide === 'to' && amountMinor > expectedCash(drawer)) throw new AppError('REGISTER_CASH_SHORT');
      await moveCash(db, drawer._id, { key: `${id}:back`, type: registerSide === 'to' ? 'out' : 'in', amountMinor, reason: `${number} reversed`, byName }, session);
    });
    return this.view(business, id);
  }

  /** What will be saved. The books are changed too, so that a change of the accounts at the same moment waits. */
  private async check(business: CurrentBusinessInfo, input: MoneyTransferDto, session: ClientSession) {
    const { db, tenant } = business;
    const { kind, amount, note, sessionId } = input;
    const { digits, now } = await this.settings(business);
    const books = await db.model(Books).findOneAndUpdate({ _id: tenant._id }, { $set: { updatedAt: new Date() } }, { session, returnDocument: 'after' }).lean();
    if (!books) throw new AppError('ACCOUNTS_NOT_STARTED');
    const errors: FieldError[] = [];
    const wrong = (field: string, message: string) => void errors.push({ field, message });
    const amountMinor = toMinor(amount, digits);
    if (!fitsCurrency(amount, digits)) wrong('amount', digits ? `Use at most ${digits} digits after the point` : 'Use a whole number');

    const ids = { from: input.fromId, to: input.toId };
    const owner = OWNER[kind];
    if (owner) ids[owner] = null;
    let { date } = input;
    let drawer: { id: string; name: string; side: Side } | null = null;
    if (sessionId) {
      const open = await db.model(RegisterSession).findById(sessionId, null, { session }).lean();
      if (!open) throw new AppError('NOT_FOUND');
      if (open.status !== 'open') throw new AppError('REGISTER_NOT_OPEN');
      const side = SIDES.find((one) => one !== owner && !ids[one]);
      if (!side) throw new AppError('VALIDATION_FAILED');
      drawer = { id: open._id, name: open.registerName, side };
      ids[side] = books.routes.findLast(({ from }) => from <= now)?.cash ?? null;
      date = now;
      if (side === 'from' && amountMinor > expectedCash(open)) wrong('amount', 'There is not that much cash in the register');
    }
    if (date > now) wrong('date', 'This day has not come yet');

    const accounts = await db.model(MoneyAccount).find({ _id: { $in: SIDES.flatMap((side) => ids[side] ?? []) } }, null, { session }).lean();
    const names: Record<Side, string> = { from: '', to: '' };
    for (const side of SIDES) {
      if (side === owner) continue;
      const account = accounts.find(({ _id }) => _id === ids[side]);
      if (!account?.active) wrong(`${side}Id`, 'Choose an account');
      else if (date < account.openedOn && !errors.some(({ field }) => field === 'date')) wrong('date', `${account.name} begins on ${account.openedOn}. Money before that day is already in its start balance`);
      names[side] = account?.name ?? '';
    }
    if (ids.from && ids.from === ids.to) wrong('toId', drawer ? 'Cash of a register belongs to this account already. Use Cash In or Cash Out at the register' : 'Choose another account');
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    return { transfer: { kind, date, amountMinor, note, fromId: ids.from, toId: ids.to }, drawer, names };
  }

  private async settings({ tenant, db }: CurrentBusinessInfo) {
    const { currency, timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    return { digits: currencyDigits(currency), now: today(timezone) };
  }

  private async nameOf(db: TenantDatabase, userId: string) {
    return (await db.model(Staff).findOne({ userId }).lean())?.name ?? '';
  }
}

/** Accounts belong to the whole business. */
function allStores({ branchIds }: CurrentBusinessInfo) {
  if (branchIds) throw new AppError('ACCOUNTS_ALL_STORES');
}

function filterOf(query: MoneyTransferFilterDto): QueryFilter<MoneyTransfer> {
  const { search, kind, accountId } = query;
  const text = containing(search);
  const both: QueryFilter<MoneyTransfer>[] = [...(accountId ? [{ $or: [{ fromId: accountId }, { toId: accountId }] }] : []), ...(search ? [{ $or: [{ number: text }, { note: text }] }] : [])];
  return { ...onDays(query), ...(kind && { kind }), ...(both.length && { $and: both }) };
}

async function views(db: TenantDatabase, transfers: MoneyTransfer[], digits: number): Promise<MoneyTransferView[]> {
  const ids = [...new Set(transfers.flatMap(({ fromId, toId }) => [fromId, toId]))].filter((id) => id !== null);
  const names = new Map((await db.model(MoneyAccount).find({ _id: { $in: ids } }).lean()).map(({ _id, name }) => [_id, name]));
  return transfers.map(({ _id, number, kind, date, amountMinor, fromId, toId, registerName, registerSide, note, createdByName, createdAt, reversed }) => ({
    id: _id, number, kind, date, amount: fromMinor(amountMinor, digits), from: names.get(fromId ?? '') ?? '', to: names.get(toId ?? '') ?? '', register: registerName, registerSide, note,
    createdBy: createdByName, createdAt: createdAt.toISOString(), reversal: reversed && { at: reversed.at.toISOString(), by: reversed.byName, reason: reversed.reason },
  }));
}
