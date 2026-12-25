import { Prop, Schema } from '@nestjs/mongoose';
import type { HydratedDocument, Model } from 'mongoose';
import { BaseRecord } from '../../database/base.schema';
import { randomToken, sameHash, sha256 } from '../utils/crypto';
import { isId } from '../utils/uuid';

/** Two tabs may refresh with the same cookie at the same moment. */
const TAB_GRACE = 10_000;
const KEEP_USED = 50;

export interface Device {
  ip: string;
  userAgent: string;
}

/** A signed-in device. Its refresh token works once and is then replaced. */
@Schema()
export class RotatingSession extends BaseRecord {
  @Prop({ type: String, required: true }) tokenHash: string;
  /** Newest last. Using one of these again means the token was copied. */
  @Prop({ type: [String], default: [] }) usedHashes: string[];
  @Prop({ type: Date, required: true }) rotatedAt: Date;
  @Prop({ type: Date, required: true }) expiresAt: Date;
  @Prop({ type: Date, default: null }) revokedAt: Date | null;
  @Prop({ type: String, default: '' }) ip: string;
  @Prop({ type: String, default: '' }) userAgent: string;
}

/** What a new session is saved with, and the secret that only the browser keeps. */
export function newSecret({ ip, userAgent }: Device, lifeMs: number) {
  const secret = randomToken();
  const now = Date.now();
  return { secret, fields: { tokenHash: sha256(secret), rotatedAt: new Date(now), expiresAt: new Date(now + lifeMs), ip, userAgent } };
}
export const refreshToken = (sessionId: string, secret: string) => `${sessionId}.${secret}`;

export const usable = () => ({ revokedAt: null, expiresAt: { $gt: new Date() } });

/**
 * Swaps the refresh token for a new one. `secret` is null when another tab has just done that.
 * An old token that comes back was copied: the session ends, and `onCopied` is told.
 */
export async function rotate<T extends RotatingSession>(model: Model<T>, token: unknown, onCopied: (session: HydratedDocument<T>) => void) {
  const parsed = parseRefresh(token);
  if (!parsed) return null;
  const sessions = model as unknown as Model<RotatingSession>;
  const typed = (session: unknown) => session as HydratedDocument<T>;
  const oldHash = sha256(parsed.secret);
  const active = { _id: parsed.id, ...usable() };

  const secret = randomToken();
  const rotated = await sessions.findOneAndUpdate(
    { ...active, tokenHash: oldHash },
    { $set: { tokenHash: sha256(secret), rotatedAt: new Date() }, $push: { usedHashes: { $each: [oldHash], $slice: -KEEP_USED } } },
    { returnDocument: 'after' },
  );
  if (rotated) return { session: typed(rotated), secret };

  const session = await sessions.findOne(active);
  if (!session?.usedHashes.includes(oldHash)) return null;
  if (sameHash(session.usedHashes.at(-1) ?? '', oldHash) && Date.now() - session.rotatedAt.getTime() < TAB_GRACE) return { session: typed(session), secret: null };
  await sessions.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
  onCopied(typed(session));
  return null;
}

export function parseRefresh(token: unknown) {
  if (typeof token !== 'string') return null;
  const [id, secret, more] = token.split('.');
  if (!id || !secret || more !== undefined || !isId(id)) return null;
  return { id, secret };
}
