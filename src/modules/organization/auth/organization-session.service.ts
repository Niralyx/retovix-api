import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { randomToken, sameHash, sha256 } from '../../../common/utils/crypto';
import { isId } from '../../../common/utils/uuid';
import { ENV, type Env } from '../../../config/env';
import { Session, type SessionDocument } from './organization-auth.schemas';

const HOUR = 3_600_000;
const REMEMBERED = 30 * 24 * HOUR;
const NOT_REMEMBERED = 12 * HOUR;
const ACCESS_SECONDS = 15 * 60;
/** Two tabs may refresh with the same cookie at the same moment. */
const TAB_GRACE = 10_000;
const KEEP_USED = 50;
const TOKEN = { algorithm: 'HS256', issuer: 'retovix', audience: 'shop' } as const;

export interface Device {
  ip: string;
  userAgent: string;
}
export interface IssuedSession {
  accessToken: string;
  /** Null when another tab has just set the new cookie. */
  refresh: { token: string; expires: Date | null } | null;
}

@Injectable()
export class OrganizationSessionService {
  private readonly logger = new Logger('Security');

  constructor(
    @InjectModel(Session.name) private readonly sessions: Model<Session>,
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async start(userId: string, remember: boolean, device: Device): Promise<IssuedSession> {
    const secret = randomToken();
    const now = Date.now();
    const session = await this.sessions.create({
      userId, remember, tokenHash: sha256(secret), rotatedAt: new Date(now),
      expiresAt: new Date(now + (remember ? REMEMBERED : NOT_REMEMBERED)),
      ip: device.ip, userAgent: device.userAgent,
    });
    return this.issue(session, secret);
  }

  /** Swaps the refresh token for a new one. */
  async refresh(token: string | undefined): Promise<IssuedSession | null> {
    const parsed = parse(token);
    if (!parsed) return null;
    const oldHash = sha256(parsed.secret);
    const active = { _id: parsed.id, revokedAt: null, expiresAt: { $gt: new Date() } };

    const secret = randomToken();
    const rotated = await this.sessions.findOneAndUpdate(
      { ...active, tokenHash: oldHash },
      { $set: { tokenHash: sha256(secret), rotatedAt: new Date() }, $push: { usedHashes: { $each: [oldHash], $slice: -KEEP_USED } } },
      { returnDocument: 'after' },
    );
    if (rotated) return this.issue(rotated, secret);

    const session = await this.sessions.findOne(active);
    if (!session?.usedHashes.includes(oldHash)) return null;
    const newestUsed = session.usedHashes.at(-1) ?? '';
    if (sameHash(newestUsed, oldHash) && Date.now() - session.rotatedAt.getTime() < TAB_GRACE) {
      return { accessToken: await this.accessToken(session), refresh: null };
    }
    // An old token came back: it was copied, so nobody keeps this session.
    await this.sessions.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
    this.logger.warn({ event: 'refresh token reused', userId: session.userId, sessionId: session._id });
    return null;
  }

  /** Looks the session up on every request, so signing out works at once and not after 15 minutes. */
  async authenticate(accessToken: string) {
    let claims: { sub: string; sid: string };
    try {
      claims = await this.jwt.verifyAsync(accessToken, {
        secret: this.env.jwtUserKey, algorithms: [TOKEN.algorithm], issuer: TOKEN.issuer, audience: TOKEN.audience,
      });
    } catch {
      return null;
    }
    const active = await this.sessions.exists({ _id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { $gt: new Date() } });
    return active ? { id: claims.sub, sessionId: claims.sid } : null;
  }

  async list(userId: string, currentId: string) {
    const sessions = await this.sessions
      .find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } })
      .sort({ rotatedAt: -1 });
    return sessions.map((s) => ({
      id: s._id, current: s._id === currentId,
      userAgent: s.userAgent, ip: s.ip, signedInAt: s.createdAt, lastUsedAt: s.rotatedAt,
    }));
  }

  async revoke(userId: string, id: string) {
    const result = await this.sessions.updateOne({ _id: id, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    if (!result.matchedCount) throw new AppError('NOT_FOUND');
  }

  /** Logout: works from the cookie, because the access token may have expired. */
  async revokeByToken(token: string | undefined) {
    const parsed = parse(token);
    if (!parsed) return;
    const hash = sha256(parsed.secret);
    await this.sessions.updateOne(
      { _id: parsed.id, revokedAt: null, $or: [{ tokenHash: hash }, { usedHashes: hash }] },
      { $set: { revokedAt: new Date() } },
    );
  }

  async revokeAll(userId: string, options: { except?: string; transaction?: ClientSession } = {}) {
    await this.sessions.updateMany(
      { userId, revokedAt: null, ...(options.except ? { _id: { $ne: options.except } } : {}) },
      { $set: { revokedAt: new Date() } },
      { session: options.transaction },
    );
  }

  private async issue(session: SessionDocument, secret: string): Promise<IssuedSession> {
    return {
      accessToken: await this.accessToken(session),
      refresh: { token: `${session._id}.${secret}`, expires: session.remember ? session.expiresAt : null },
    };
  }

  private accessToken(session: SessionDocument) {
    return this.jwt.signAsync(
      { sub: session.userId, sid: session._id },
      { secret: this.env.jwtUserKey, expiresIn: ACCESS_SECONDS, ...TOKEN },
    );
  }
}

function parse(token: unknown) {
  if (typeof token !== 'string') return null;
  const [id, secret, more] = token.split('.');
  if (!id || !secret || more !== undefined || !isId(id)) return null;
  return { id, secret };
}
