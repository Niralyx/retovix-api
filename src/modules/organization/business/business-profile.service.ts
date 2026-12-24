import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { TenantDatabases } from '../../../database/tenant-databases.service';
import { Settings } from '../../../database/tenant.schemas';
import { OrganizationAccessService } from '../access/organization-access.service';
import { Tenant } from '../access/organization.schemas';
import type { BusinessProfileView, UpdateBusinessProfileDto } from './business-profile.dto';
import { findBusinessType } from './business-types';

/** Business settings. They live in the business's own database; the platform keeps a copy for lists. */
@Injectable()
export class BusinessProfileService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    private readonly databases: TenantDatabases,
    private readonly access: OrganizationAccessService,
  ) {}

  async view(userId: string, tenantId: string) {
    const tenant = await this.access.requireOwner(userId, tenantId);
    const db = await this.databases.open(tenant);
    return toView(tenant, await db.model(Settings).findById(tenantId).orFail());
  }

  async update(userId: string, tenantId: string, input: UpdateBusinessProfileDto) {
    const tenant = await this.access.requireOwner(userId, tenantId);
    const { businessName, gstin, phone, currency, timezone, language, fiscalYearStartMonth, inventoryStartDate, street, city, state, postalCode } = input;
    const same = given({
      phone, currency, timezone, language, fiscalYearStartMonth, inventoryStartDate,
      'address.street': street, 'address.city': city, 'address.state': state, 'address.postalCode': postalCode,
    });
    // The business's own database first. If the second write fails, saving again repairs the copy.
    const db = await this.databases.open(tenant);
    const settings = await db.model(Settings)
      .findByIdAndUpdate(tenantId, { $set: { ...same, ...given({ businessName, taxNumber: gstin }) } }, { returnDocument: 'after' }).orFail();
    const saved = await this.tenants
      .findByIdAndUpdate(tenantId, { $set: { ...same, ...given({ name: businessName, gstin }) } }, { returnDocument: 'after' }).orFail();
    return toView(saved, settings);
  }
}

/** Only the fields that were sent. */
const given = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null));

function toView(tenant: Tenant, settings: Settings): BusinessProfileView {
  const { street, city, state, postalCode, country } = settings.address;
  return {
    tenantId: tenant._id, orgId: tenant.orgNumber, vertical: tenant.vertical, businessType: tenant.businessType,
    businessTypeLabel: findBusinessType(tenant.vertical, tenant.businessType)?.label ?? tenant.businessType,
    businessName: settings.businessName, phone: settings.phone, gstin: settings.taxNumber, street, city, state, postalCode, country,
    language: settings.language, timezone: settings.timezone, currency: settings.currency,
    fiscalYearStartMonth: settings.fiscalYearStartMonth, inventoryStartDate: settings.inventoryStartDate,
  };
}
