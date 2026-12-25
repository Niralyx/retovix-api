import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import { Branch, Settings, Staff } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import type { CashMoveDto, CloseRegisterDto, SessionPageView, SessionQueryDto, SessionRowView, SessionView } from './registers.dto';
import { Register, RegisterSession } from './registers.schemas';

const PAGE = 25;

/** Opening, cash in and out, and closing of a register. */
@Injectable()
export class RegisterSessionsService {
  async list(business: CurrentBusinessInfo, { registerId, status, page }: SessionQueryDto): Promise<SessionPageView> {
    const sessions = business.db.model(RegisterSession);
    const filter = { ...inBranches(business), ...(registerId && { registerId }), ...(status !== 'all' && { status }) };
    const [total, found, digits] = await Promise.all([sessions.countDocuments(filter), sessions.find(filter).sort({ openedAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(), this.digits(business)]);
    return { items: found.map((one) => row(one, digits)), total, page, pageSize: PAGE };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<SessionView> {
    const [session, digits] = await Promise.all([this.find(business, id), this.digits(business)]);
    return {
      ...row(session, digits), note: session.note, salesCount: session.salesCount ?? 0, cancelledCount: session.cancelledCount ?? 0, cashSales: session.status === 'open' ? null : fromMinor(session.cashSalesMinor ?? 0, digits),
      returnsCount: session.returnsCount ?? 0, cashRefunds: session.status === 'open' ? null : fromMinor(session.cashRefundsMinor ?? 0, digits),
      moves: session.moves.map(({ type, amountMinor, reason, at, byName }) => ({ type, amount: fromMinor(amountMinor, digits), reason, at: at.toISOString(), by: byName })),
    };
  }

  async open(business: CurrentBusinessInfo, userId: string, registerId: string, openingCash: number) {
    const { db } = business;
    const [openingMinor, openedByName] = await Promise.all([this.minor(business, 'openingCash', openingCash), this.nameOf(business, userId)]);
    const id = newId();
    try {
      await db.transaction(async (session) => {
        const now = new Date();
        const register = await db.model(Register).findOneAndUpdate({ _id: registerId, ...inBranches(business) }, { $set: { lastOpenedAt: now } }, { session }).lean();
        if (!register) throw new AppError('NOT_FOUND');
        if (!register.active) throw new AppError('REGISTER_INACTIVE');
        const { branchId, name } = register;
        const branch = await db.model(Branch).findById(branchId, null, { session }).lean();
        if (!branch || branch.active === false) throw new AppError('STORE_CLOSED');
        await db.model(RegisterSession).create([{ _id: id, registerId, registerName: name, branchId, branchName: branch.name, status: 'open', openedAt: now, openedById: userId, openedByName, openingMinor }], { session });
      });
    } catch (error) {
      if ((error as { code?: unknown }).code === 11000) throw new AppError('REGISTER_ALREADY_OPEN');
      throw error;
    }
    return this.view(business, id);
  }

  async moveCash(business: CurrentBusinessInfo, userId: string, key: string | undefined, id: string, { type, amount, reason }: CashMoveDto) {
    const { db } = business;
    const requestKey = checkRequestKey(key);
    const [amountMinor, byName] = await Promise.all([this.minor(business, 'amount', amount), this.nameOf(business, userId)]);
    await db.transaction(async (session) => {
      const current = await db.model(RegisterSession).findOne({ _id: id, ...inBranches(business) }, null, { session }).lean();
      if (!current) throw new AppError('NOT_FOUND');
      if (current.moves.some((move) => move.key === requestKey)) return;
      if (current.status !== 'open') throw new AppError('REGISTER_NOT_OPEN');
      if (type === 'out' && amountMinor > expectedCash(current)) throw AppError.onField('VALIDATION_FAILED', 'amount', 'There is not that much cash in the register');
      await db.model(RegisterSession).updateOne({ _id: id }, { $push: { moves: { key: requestKey, type, amountMinor, reason, at: new Date(), byName } } }, { session });
    });
    return this.view(business, id);
  }

  /** The counted cash comes first; only the answer tells what was expected. */
  async close(business: CurrentBusinessInfo, userId: string, id: string, { countedCash, note }: CloseRegisterDto) {
    const { db } = business;
    const [countedMinor, closedByName] = await Promise.all([this.minor(business, 'countedCash', countedCash), this.nameOf(business, userId)]);
    await db.transaction(async (session) => {
      const current = await db.model(RegisterSession).findOne({ _id: id, ...inBranches(business) }, null, { session }).lean();
      if (!current) throw new AppError('NOT_FOUND');
      if (current.status !== 'open') throw new AppError('REGISTER_NOT_OPEN');
      await db.model(RegisterSession).updateOne({ _id: id }, { $set: { status: 'closed', closedAt: new Date(), closedByName, countedMinor, expectedMinor: expectedCash(current), note } }, { session });
    });
    return this.view(business, id);
  }

  private async find(business: CurrentBusinessInfo, id: string) {
    const session = await business.db.model(RegisterSession).findOne({ _id: id, ...inBranches(business) }).lean();
    if (!session) throw new AppError('NOT_FOUND');
    return session;
  }

  private async nameOf({ db }: CurrentBusinessInfo, userId: string) {
    return (await db.model(Staff).findOne({ userId }).lean())?.name ?? '';
  }

  private async digits({ tenant, db }: CurrentBusinessInfo) {
    return currencyDigits((await db.model(Settings).findById(tenant._id).orFail()).currency);
  }

  private async minor(business: CurrentBusinessInfo, field: string, amount: number) {
    const digits = await this.digits(business);
    if (!fitsCurrency(amount, digits)) throw AppError.onField('VALIDATION_FAILED', field, digits ? `Use at most ${digits} digits after the point` : 'Use a whole number');
    return toMinor(amount, digits);
  }
}

/** Opening + cash sales − cash refunds + cash in − cash out. Older sessions have no sales and returns. */
export const expectedCash = ({ openingMinor, cashSalesMinor = 0, cashRefundsMinor = 0, moves }: RegisterSession) => moves.reduce((sum, { type, amountMinor }) => (type === 'in' ? sum + amountMinor : sum - amountMinor), openingMinor + cashSalesMinor - cashRefundsMinor);

function row(session: RegisterSession, digits: number): SessionRowView {
  const { _id, registerId, registerName, branchName, status, openedAt, openedByName, openingMinor, closedAt, closedByName, countedMinor, expectedMinor } = session;
  const money = (minor: number | null) => (minor === null ? null : fromMinor(minor, digits));
  return {
    id: _id, registerId, register: registerName, branch: branchName, status, openedAt: openedAt.toISOString(), openedBy: openedByName, openingCash: fromMinor(openingMinor, digits),
    closedAt: closedAt?.toISOString() ?? null, closedBy: closedByName, expectedCash: money(expectedMinor), countedCash: money(countedMinor),
    difference: countedMinor === null || expectedMinor === null ? null : fromMinor(countedMinor - expectedMinor, digits),
  };
}
