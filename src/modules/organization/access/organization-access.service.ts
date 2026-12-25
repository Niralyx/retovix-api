import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { Membership, Tenant } from './organization.schemas';

/** Decides who may use a business. Every endpoint with an organization id must ask here first. */
@Injectable()
export class OrganizationAccessService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
  ) {}

  /** Someone else's business answers like one that does not exist. */
  async requireMember(userId: string, tenantId: string) {
    const member = await this.memberships.findOne({ userId, tenantId }).lean();
    const tenant = member && (await this.tenants.findById(tenantId));
    if (!tenant) throw new AppError('NOT_FOUND');
    if (tenant.status === 'suspended' || tenant.status === 'archived') throw new AppError('ORGANIZATION_SUSPENDED');
    if (tenant.status !== 'active') throw new AppError('ORGANIZATION_NOT_READY');
    return { tenant, role: member.role, branchIds: member.branchIds ?? null };
  }

  async requireOwner(userId: string, tenantId: string) {
    const { tenant, role } = await this.requireMember(userId, tenantId);
    if (role !== 'owner') throw new AppError('NOT_FOUND');
    return tenant;
  }
}
