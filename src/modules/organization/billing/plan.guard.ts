import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../../common/errors/app-error';
import { PLAN_FEATURE } from '../../../common/http/endpoint';
import type { AppRequest } from '../../../common/http/request-context';
import { OrganizationBillingService } from './organization-billing.service';
import { type PlanFeature, planOf } from './plans';

/** For endpoints with `plan: ...`. Runs after BusinessGuard, which has checked the business. */
@Injectable()
export class PlanGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly billing: OrganizationBillingService) {}

  async canActivate(context: ExecutionContext) {
    const feature = this.reflector.get<PlanFeature | undefined>(PLAN_FEATURE, context.getHandler());
    if (!feature) return true;
    const { user } = context.switchToHttp().getRequest<AppRequest>();
    if (!user?.tenantId) throw new AppError('NO_BUSINESS_OPEN');
    const { features, trialEnded, code } = await this.billing.limits(user.tenantId);
    if (!features.includes(feature)) throw new AppError(trialEnded && planOf(code).features.includes(feature) ? 'PAYMENT_REQUIRED' : 'PLAN_FEATURE_MISSING');
    return true;
  }
}
