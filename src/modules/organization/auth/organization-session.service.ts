import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { type Device, newSecret, refreshToken, parseRefresh, rotate } from '../../../common/auth/rotating-session';
import { AppError } from '../../../common/errors/app-error';
import { sha256 } from '../../../common/utils/crypto';
import { ENV, type Env } from '../../../config/env';
import { OrganizationAccessService } from '../access/organization-access.service';
import type { TenantView } from '../access/organization-access.dto';
import { Session, type SessionDocument } from './organization-auth.schemas';

const HOUR = 3_600_000;
const REMEMBERED = 30 * 24 * HOUR;
const NOT_REMEMBERED = 12 * HOUR;
const ACCESS_SECONDS = 15 * 60;
const TOKEN = { algorithm: 'HS256', issuer: 'retovix', audience: 'shop' } as const;

export interface IssuedSession {
  accessToken: string;
  /** The business the token opens. */
  tenant: TenantView | null;
  /** Null when another tab has just set the new cookie. */
  refresh: { token: string; expires: Date | null } | null;
}

@Injectable()
export class OrganizationSessionService {
  private readonly logger = new Logger('Security');

  constructor(
    @InjectModel(Session.name) private readonly sessions: Model<Session>,
    private readonly jwt: JwtService,
    private readonly access: OrganizationAccessService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async start(userId: string, remember: boolean, device: Device): Promise<IssuedSession> {
    const { secret, fields } = newSecret(device, remember ? REMEMBERED : NOT_REMEMBERED);
    const session = await this.sessions.create({ userId, remember, ...fields });
    return this.issue(session, secret);
  }

  /** A token for one business. The browser keeps the choice per tab, so two tabs can use two businesses. */
  async openBusiness(userId: string, sessionId: string, tenantId: string) {
    const { tenant } = await this.access.requireMember(userId, tenantId);
    const view = { id: tenant._id, slug: tenant.slug };
    return { accessToken: await this.accessToken(userId, sessionId, view), tenant: view };
  }

  /** Swaps the refresh token for a new one. */
  async refresh(token: string | undefined, tenantId?: string): Promise<IssuedSession | null> {
    const found = await rotate(this.sessions, token, ({ _id, userId }) => this.logger.warn({ event: 'refresh token reused', userId, sessionId: _id }));
    if (!found) return null;
    const { session, secret } = found;
    const tenant = await this.stillOpen(session.userId, tenantId);
    if (secret) return this.issue(session, secret, tenant);
    return { accessToken: await this.accessToken(session.userId, session._id, tenant), tenant, refresh: null };
  }

  /** Looks the session up on every request, so signing out works at once and not after 15 minutes. */
  async authenticate(accessToken: string) {
    let claims: { sub: string; sid: string; tid?: string };
    try {
      claims = await this.jwt.verifyAsync(accessToken, {
        secret: this.env.jwtUserKey, algorithms: [TOKEN.algorithm], issuer: TOKEN.issuer, audience: TOKEN.audience,
      });
    } catch {
      return null;
    }
    const active = await this.sessions.exists({ _id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { $gt: new Date() } });
    return active ? { id: claims.sub, sessionId: claims.sid, tenantId: claims.tid ?? null } : null;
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
    const parsed = parseRefresh(token);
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

  /** The person stays signed in when the business was suspended or they were removed from it. */
  private async stillOpen(userId: string, tenantId: string | undefined): Promise<TenantView | null> {
    if (!tenantId) return null;
    try {
      const { tenant } = await this.access.requireMember(userId, tenantId);
      return { id: tenant._id, slug: tenant.slug };
    } catch (error) {
      if (error instanceof AppError) return null;
      throw error;
    }
  }

  private async issue(session: SessionDocument, secret: string, tenant: TenantView | null = null): Promise<IssuedSession> {
    return {
      accessToken: await this.accessToken(session.userId, session._id, tenant), tenant,
      refresh: { token: refreshToken(session._id, secret), expires: session.remember ? session.expiresAt : null },
    };
  }

  private accessToken(userId: string, sessionId: string, tenant: TenantView | null) {
    return this.jwt.signAsync(
      { sub: userId, sid: sessionId, ...(tenant ? { tid: tenant.id } : {}) },
      { secret: this.env.jwtUserKey, expiresIn: ACCESS_SECONDS, ...TOKEN },
    );
  }
}
