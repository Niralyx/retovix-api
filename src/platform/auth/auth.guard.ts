import { type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../common/app-error';
import { ENV, type Env } from '../../common/env';
import type { AppRequest } from '../../common/http';
import { SessionsService } from './sessions.service';

const PUBLIC = 'public';
const ORIGIN = 'check-origin';

/** Everything needs sign-in unless it is marked with this. */
export const Public = () => SetMetadata(PUBLIC, true);
/** For endpoints that set or read the refresh cookie: only our own pages may call them. */
export const CheckOrigin = () => SetMetadata(ORIGIN, true);

export interface CurrentUserInfo {
  id: string;
  sessionId: string;
}

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): CurrentUserInfo => {
  const { user } = context.switchToHttp().getRequest<AppRequest>();
  if (!user) throw new Error('CurrentUser used on a public endpoint');
  return user;
});

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AppRequest>();
    const has = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]);

    if (has(ORIGIN) && request.headers.origin !== this.env.webOrigin) {
      throw new AppError(403, 'WRONG_ORIGIN', 'This request is not allowed from here.');
    }
    if (has(PUBLIC)) return true;

    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    const user = scheme === 'Bearer' && token ? await this.sessions.authenticate(token) : null;
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
    request.user = user;
    return true;
  }
}
