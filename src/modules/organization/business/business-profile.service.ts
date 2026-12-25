import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import type { UploadedPicture } from '../../../common/utils/picture';
import { type TenantDatabase, TenantDatabases } from '../../../database/tenant-databases.service';
import { Logo, Settings } from '../../../database/tenant.schemas';
import { OrganizationAccessService } from '../access/organization-access.service';
import { Tenant } from '../access/organization.schemas';
import { User } from '../account/organization-user.schema';
import { saveStep, updateFirstBranch } from '../onboarding/setup-progress';
import type { BusinessProfileView, UpdateBusinessProfileDto } from './business-profile.dto';
import { findBusinessType } from './business-types';
import { readLogo } from './logo-file';

/** The step of the first setup that this form is. */
const SETUP_STEP = 'store';

/** Business settings. They live in the business's own database; the platform keeps a copy for lists. */
@Injectable()
export class BusinessProfileService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly databases: TenantDatabases,
    private readonly access: OrganizationAccessService,
  ) {}

  async view(userId: string, tenantId: string) {
    const { tenant, db } = await this.open(userId, tenantId);
    return this.toView(tenant, db);
  }

  async update(userId: string, tenantId: string, input: UpdateBusinessProfileDto) {
    const { tenant, db } = await this.open(userId, tenantId);
    const {
      businessName, businessType, gstin, phone, currency, timezone, language, fiscalYearStartMonth, inventoryStartDate,
      street, line2, city, state, postalCode, website, dateFormat,
    } = input;
    if (businessType !== undefined && !findBusinessType(tenant.vertical, businessType)) {
      throw AppError.onField('VALIDATION_FAILED', 'businessType', 'Select your business type');
    }
    if (tenant.address.country === 'IN' && postalCode && !/^[1-9]\d{5}$/.test(postalCode)) {
      throw AppError.onField('VALIDATION_FAILED', 'postalCode', 'Enter a 6 digit PIN code');
    }
    const same = given({
      phone, currency, timezone, language, fiscalYearStartMonth, inventoryStartDate,
      'address.street': street, 'address.line2': line2, 'address.city': city, 'address.state': state, 'address.postalCode': postalCode,
    });
    const saved = await saveStep(
      this.tenants, { tenant, db }, SETUP_STEP,
      { ...same, ...given({ businessName, taxNumber: gstin, website, dateFormat }) }, { ...same, ...given({ name: businessName, gstin, businessType }) },
    );
    // With one branch, the shop and the branch are the same place.
    if (tenant.branchesCount === 1) {
      const { address, taxNumber } = saved.settings;
      await updateFirstBranch(db, { address, taxNumber, ...(businessType && { businessType }) });
    }
    return this.toView(saved.tenant, db);
  }

  async saveLogo(userId: string, tenantId: string, file: UploadedPicture | undefined) {
    const { tenant, db } = await this.open(userId, tenantId);
    await db.model(Logo).updateOne({ _id: tenantId }, { $set: readLogo(file) }, { upsert: true });
    return this.toView(tenant, db);
  }

  async removeLogo(userId: string, tenantId: string) {
    const { tenant, db } = await this.open(userId, tenantId);
    await db.model(Logo).deleteOne({ _id: tenantId });
    return this.toView(tenant, db);
  }

  private async open(userId: string, tenantId: string) {
    const tenant = await this.access.requireOwner(userId, tenantId);
    return { tenant, db: await this.databases.open(tenant) };
  }

  private async toView(tenant: Tenant, db: TenantDatabase): Promise<BusinessProfileView> {
    const [settings, logo] = await Promise.all([db.model(Settings).findById(tenant._id).orFail(), db.model(Logo).findById(tenant._id)]);
    const { street, line2, city, state, postalCode, country } = settings.address;
    return {
      tenantId: tenant._id, orgId: tenant.orgNumber, vertical: tenant.vertical, businessType: tenant.businessType,
      businessTypeLabel: findBusinessType(tenant.vertical, tenant.businessType)?.label ?? tenant.businessType,
      businessName: settings.businessName, phone: settings.phone, website: settings.website, gstin: settings.taxNumber,
      email: settings.email || (await this.users.findById(tenant.ownerUserId))?.email || '',
      logo: logo && `data:${logo.mimeType};base64,${logo.content.toString('base64')}`,
      street, line2, city, state, postalCode, country,
      language: settings.language, timezone: settings.timezone, currency: settings.currency, dateFormat: settings.dateFormat,
      fiscalYearStartMonth: settings.fiscalYearStartMonth, inventoryStartDate: settings.inventoryStartDate,
    };
  }
}

/** Only the fields that were sent. */
const given = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null));
