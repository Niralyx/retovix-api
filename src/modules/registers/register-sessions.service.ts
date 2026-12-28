import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import { Branch, Settings, Staff } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Payment, PAYMENT_METHODS, type PaymentMethod, Sale } from '../sales/sales.schemas';
import type { CashMoveDto, ClosingView, CloseRegisterDto, SessionPageView, SessionQueryDto, SessionRowView, SessionView } from './registers.dto';
import { Register, RegisterSession } from './registers.schemas';

const PAGE = 25;
/** Two servers may differ this much in time. */
const CLOCK_MS = 60_000;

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
    const closing = await this.closing(business, session, digits);
    return {
      ...row(session, digits), note: session.note, salesCount: session.salesCount ?? 0, cancelledCount: session.cancelledCount ?? 0, cashSales: session.status === 'open' ? null : fromMinor(session.cashSalesMinor ?? 0, digits),
      returnsCount: session.returnsCount ?? 0, cashRefunds: session.status === 'open' ? null : fromMinor(session.cashRefundsMinor ?? 0, digits),
      moves: session.moves.map(({ type, amountMinor, reason, at, byName }) => ({ type, amount: fromMinor(amountMinor, digits), reason, at: at.toISOString(), by: byName })),
      closing,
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

  /** Read from the bills and payments, so older closings have it too. The times only make the search short. */
  private async closing({ db }: CurrentBusinessInfo, { _id: sessionId, branchId, openedAt, closedAt }: RegisterSession, digits: number): Promise<ClosingView | null> {
    if (!closedAt) return null;
    const during = { $gte: new Date(openedAt.getTime() - CLOCK_MS), $lte: new Date(closedAt.getTime() + CLOCK_MS) };
    const [paid, bills] = await Promise.all([
      db.model(Payment).aggregate<{ _id: PaymentMethod; receivedMinor: number; refundedMinor: number }>([
        { $match: { receivedAt: during, sessionId, cancelled: { $ne: true } } },
        { $group: { _id: '$method', receivedMinor: { $sum: { $max: ['$amountMinor', 0] } }, refundedMinor: { $sum: { $max: [{ $subtract: [0, '$amountMinor'] }, 0] } } } },
      ]),
      db.model(Sale).aggregate<{ _id: boolean; totalMinor: number; discountMinor: number }>([
        { $match: { branchId, soldAt: during, sessionId } },
        { $group: { _id: { $gt: ['$cancelled', null] }, totalMinor: { $sum: '$totalMinor' }, discountMinor: { $sum: '$discountMinor' } } },
      ]),
    ]);
    const money = (minor: number) => fromMinor(minor, digits);
    return {
      payments: PAYMENT_METHODS.flatMap((method) => paid.filter(({ _id }) => _id === method).map(({ receivedMinor, refundedMinor }) => ({ method, received: money(receivedMinor), refunded: money(refundedMinor), net: money(receivedMinor - refundedMinor) }))),
      total: money(paid.reduce((sum, { receivedMinor, refundedMinor }) => sum + receivedMinor - refundedMinor, 0)),
      discounts: money(bills.find(({ _id }) => !_id)?.discountMinor ?? 0), cancelled: money(bills.find(({ _id }) => _id)?.totalMinor ?? 0),
    };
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
