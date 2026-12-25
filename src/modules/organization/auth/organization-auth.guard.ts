import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../../common/errors/app-error';
import { ADMIN, CHECK_ORIGIN, PUBLIC } from '../../../common/http/endpoint';
import type { AppRequest } from '../../../common/http/request-context';
import { ENV, type Env } from '../../../config/env';
import { OrganizationSessionService } from './organization-session.service';

/** Everything needs sign-in unless its @Endpoint says `public: true`. */
@Injectable()
export class OrganizationAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: OrganizationSessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AppRequest>();
    const has = (key: string) => this.reflector.get<boolean | undefined>(key, context.getHandler());

    // AdminGuard decides there.
    if (has(ADMIN)) return true;
    if (has(CHECK_ORIGIN) && !this.env.shopOrigins.includes(request.headers.origin ?? '')) throw new AppError('WRONG_ORIGIN');
    if (has(PUBLIC)) return true;

    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    const user = scheme === 'Bearer' && token ? await this.sessions.authenticate(token) : null;
    if (!user) throw new AppError('UNAUTHENTICATED');
    request.user = user;
    return true;
  }
}
