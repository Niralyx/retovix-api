import { type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../../common/errors/app-error';
import { ADMIN, CHECK_ORIGIN, PUBLIC } from '../../../common/http/endpoint';
import type { AppRequest } from '../../../common/http/request-context';
import { ENV, type Env } from '../../../config/env';
import type { Actor } from '../audit/admin-audit.service';
import { AdminSessionService } from './admin-session.service';

/** For endpoints with `admin: true`. The shop guard leaves them to this one. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: AdminSessionService, @Inject(ENV) private readonly env: Env) {}

  async canActivate(context: ExecutionContext) {
    const has = (key: string) => this.reflector.get<boolean | undefined>(key, context.getHandler());
    if (!has(ADMIN)) return true;
    const request = context.switchToHttp().getRequest<AppRequest>();
    if (has(CHECK_ORIGIN) && !this.env.adminOrigins.includes(request.headers.origin ?? '')) throw new AppError('WRONG_ORIGIN');
    if (has(PUBLIC)) return true;
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    const admin = scheme === 'Bearer' && token ? await this.sessions.authenticate(token) : null;
    if (!admin) throw new AppError('UNAUTHENTICATED');
    request.admin = admin;
    return true;
  }
}

export interface CurrentAdminInfo extends Actor {
  id: string;
  email: string;
}
export const CurrentAdmin = createParamDecorator((_: unknown, context: ExecutionContext): CurrentAdminInfo => {
  const { admin, ip } = context.switchToHttp().getRequest<AppRequest>();
  if (!admin) throw new Error('CurrentAdmin used on an endpoint without `admin`');
  return { ...admin, ip: ip ?? '' };
});
