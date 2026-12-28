import type { ClientSession } from 'mongoose';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { RegisterSession } from './registers.schemas';

export interface CashMove {
  key: string;
  type: 'in' | 'out';
  amountMinor: number;
  reason: string;
  byName: string;
}

/** Cash in or out of an open register, as a part of something else that is saved. Check first that the cash is there. */
export async function moveCash(db: TenantDatabase, sessionId: string, move: CashMove, session: ClientSession) {
  await db.model(RegisterSession).updateOne({ _id: sessionId, status: 'open' }, { $push: { moves: { ...move, at: new Date() } } }, { session });
}
