import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../../config/env';
import type { Device } from '../../../common/auth/rotating-session';
import type { IssuedSession } from './organization-session.service';

export const REFRESH_COOKIE = 'retovix_refresh';

const cookieOptions = (env: Env): CookieOptions => ({ httpOnly: true, secure: env.production, sameSite: 'lax', path: '/v1/organization/auth' });

export const readRefreshCookie = (req: Request) => (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];

export const deviceOf = (req: Request): Device => ({ ip: req.ip ?? '', userAgent: (req.headers['user-agent'] ?? '').slice(0, 300) });

export function sendSession(res: Response, { accessToken, refresh }: IssuedSession, env: Env) {
  if (refresh) res.cookie(REFRESH_COOKIE, refresh.token, { ...cookieOptions(env), ...(refresh.expires ? { expires: refresh.expires } : {}) });
  return { accessToken };
}

export const clearSession = (res: Response, env: Env) => res.clearCookie(REFRESH_COOKIE, cookieOptions(env));
