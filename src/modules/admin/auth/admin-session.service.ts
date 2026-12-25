import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import type { CookieOptions, Request, Response } from 'express';
import type { Model } from 'mongoose';
import { type Device, newSecret, refreshToken, rotate, usable } from '../../../common/auth/rotating-session';
import { ENV, type Env } from '../../../config/env';
import { AdminSession, PlatformAdmin } from '../admin.schemas';

const LIFE = 12 * 3_600_000;
const ACCESS_SECONDS = 15 * 60;
/** Its own key and audience: a token of a shop never works here, and the other way round. */
const TOKEN = { algorithm: 'HS256', issuer: 'retovix', audience: 'admin' } as const;
export const ADMIN_COOKIE = 'retovix_admin_refresh';

interface Issued {
  accessToken: string;
  /** Null when another tab has just set the new cookie. */
  refresh: string | null;
}

@Injectable()
export class AdminSessionService {
  private readonly logger = new Logger('Security');

  constructor(
    @InjectModel(AdminSession.name) private readonly sessions: Model<AdminSession>,
    @InjectModel(PlatformAdmin.name) private readonly admins: Model<PlatformAdmin>,
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async start(adminId: string, device: Device): Promise<Issued> {
    const { secret, fields } = newSecret(device, LIFE);
    const { _id } = await this.sessions.create({ adminId, ...fields });
    return { accessToken: await this.accessToken(adminId, _id), refresh: refreshToken(_id, secret) };
  }

  async refresh(token: string | undefined): Promise<Issued | null> {
    const found = await rotate(this.sessions, token, ({ _id, adminId }) => this.logger.warn({ event: 'admin refresh token reused', adminId, sessionId: _id }));
    if (!found) return null;
    const { session: { _id, adminId }, secret } = found;
    return { accessToken: await this.accessToken(adminId, _id), refresh: secret && refreshToken(_id, secret) };
  }

  /** Looks up session and account on every request, so signing out or removing someone works at once. */
  async authenticate(accessToken: string) {
    let claims: { sub: string; sid: string };
    try {
      claims = await this.jwt.verifyAsync(accessToken, { secret: this.env.jwtAdminKey, algorithms: [TOKEN.algorithm], issuer: TOKEN.issuer, audience: TOKEN.audience });
    } catch {
      return null;
    }
    const [active, admin] = await Promise.all([this.sessions.exists({ _id: claims.sid, adminId: claims.sub, ...usable() }), this.admins.findById(claims.sub).lean()]);
    return active && admin ? { id: admin._id, name: admin.name, email: admin.email } : null;
  }

  async end(token: string | undefined) {
    const found = await rotate(this.sessions, token, () => undefined);
    if (found) await this.sessions.updateOne({ _id: found.session._id }, { $set: { revokedAt: new Date() } });
  }

  async endAll(adminId: string) {
    await this.sessions.updateMany({ adminId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  }

  readCookie(req: Request) {
    return (req.cookies as Record<string, string | undefined>)[ADMIN_COOKIE];
  }

  /** Gone when the browser is closed. */
  send(res: Response, { accessToken, refresh }: Issued) {
    if (refresh) res.cookie(ADMIN_COOKIE, refresh, this.cookie());
    return { accessToken };
  }

  clearCookie(res: Response) {
    res.clearCookie(ADMIN_COOKIE, this.cookie());
  }

  private cookie(): CookieOptions {
    return { httpOnly: true, secure: this.env.production, sameSite: 'strict', path: '/v1/admin/auth' };
  }

  private accessToken(adminId: string, sessionId: string) {
    return this.jwt.signAsync({ sub: adminId, sid: sessionId }, { secret: this.env.jwtAdminKey, expiresIn: ACCESS_SECONDS, ...TOKEN });
  }
}
