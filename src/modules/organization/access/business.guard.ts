import { type CanActivate, createParamDecorator, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../../common/errors/app-error';
import { BUSINESS_ROLES } from '../../../common/http/endpoint';
import type { AppRequest } from '../../../common/http/request-context';
import { type TenantDatabase, TenantDatabases } from '../../../database/tenant-databases.service';
import { OrganizationAccessService } from './organization-access.service';
import type { TenantDocument } from './organization.schemas';

/** The business this request works on, with its own database. */
export interface CurrentBusinessInfo {
  tenant: TenantDocument;
  role: string;
  db: TenantDatabase;
}
type BusinessRequest = AppRequest & { business?: CurrentBusinessInfo };

/**
 * For endpoints with `business: [...]`. The business comes from the access token only, and is checked
 * again on every request, so a removed member or a suspended business is stopped at once.
 */
@Injectable()
export class BusinessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: OrganizationAccessService,
    private readonly databases: TenantDatabases,
  ) {}

  async canActivate(context: ExecutionContext) {
    const roles = this.reflector.get<string[] | undefined>(BUSINESS_ROLES, context.getHandler());
    if (!roles) return true;
    const request = context.switchToHttp().getRequest<BusinessRequest>();
    if (!request.user?.tenantId) throw new AppError('NO_BUSINESS_OPEN');
    const { tenant, role } = await this.access.requireMember(request.user.id, request.user.tenantId);
    if (!roles.includes(role)) throw new AppError('FORBIDDEN');
    request.business = { tenant, role, db: await this.databases.open(tenant) };
    return true;
  }
}

export const CurrentBusiness = createParamDecorator((_: unknown, context: ExecutionContext): CurrentBusinessInfo => {
  const { business } = context.switchToHttp().getRequest<BusinessRequest>();
  // There is no default business: without one the code must stop.
  if (!business) throw new Error('CurrentBusiness used on an endpoint without `business`');
  return business;
});
