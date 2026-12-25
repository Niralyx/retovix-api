import { type CanActivate, createParamDecorator, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../../common/errors/app-error';
import { BUSINESS_PERMISSIONS } from '../../../common/http/endpoint';
import type { AppRequest } from '../../../common/http/request-context';
import { type TenantDatabase, TenantDatabases } from '../../../database/tenant-databases.service';
import { OrganizationAccessService } from './organization-access.service';
import type { TenantDocument } from './organization.schemas';
import { type Permission, roleOf } from './permissions';

/** The business this request works on, with its own database. */
export interface CurrentBusinessInfo {
  tenant: TenantDocument;
  role: string;
  /** The stores this person may use, see branch-access.ts. Null: all. */
  branchIds: string[] | null;
  can: (permission: Permission) => boolean;
  db: TenantDatabase;
}
type BusinessRequest = AppRequest & { business?: CurrentBusinessInfo };

/**
 * For endpoints with `business: [...]`. The business comes from the access token only, and is checked
 * again on every request, so a removed member, a changed role or a suspended business is stopped at once.
 */
@Injectable()
export class BusinessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: OrganizationAccessService,
    private readonly databases: TenantDatabases,
  ) {}

  async canActivate(context: ExecutionContext) {
    const needed = this.reflector.get<Permission[] | undefined>(BUSINESS_PERMISSIONS, context.getHandler());
    if (!needed) return true;
    const request = context.switchToHttp().getRequest<BusinessRequest>();
    if (!request.user?.tenantId) throw new AppError('NO_BUSINESS_OPEN');
    const { tenant, role, branchIds } = await this.access.requireMember(request.user.id, request.user.tenantId);
    const granted = new Set(roleOf(role).permissions);
    const can = (permission: Permission) => granted.has(permission);
    if (!needed.some(can)) throw new AppError('FORBIDDEN');
    request.business = { tenant, role, branchIds, can, db: await this.databases.open(tenant) };
    return true;
  }
}

export const CurrentBusiness = createParamDecorator((_: unknown, context: ExecutionContext): CurrentBusinessInfo => {
  const { business } = context.switchToHttp().getRequest<BusinessRequest>();
  // There is no default business: without one the code must stop.
  if (!business) throw new Error('CurrentBusiness used on an endpoint without `business`');
  return business;
});
