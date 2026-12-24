import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AppRequest } from '../../../common/http/request-context';

export interface CurrentUserInfo {
  id: string;
  sessionId: string;
  /** The open business. Use @CurrentBusiness() for its data. */
  tenantId: string | null;
}

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): CurrentUserInfo => {
  const { user } = context.switchToHttp().getRequest<AppRequest>();
  if (!user) throw new Error('CurrentUser used on a public endpoint');
  return user;
});
