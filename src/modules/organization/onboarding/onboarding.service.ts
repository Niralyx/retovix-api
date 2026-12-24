import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError, type FieldError } from '../../../common/errors/app-error';
import { Branch, Settings } from '../../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../access/business.guard';
import { Tenant } from '../access/organization.schemas';
import { User } from '../account/organization-user.schema';
import { BUSINESS_MODULES } from '../business/business-modules';
import { findBusinessType } from '../business/business-types';
import { GSTIN } from '../business/organization-setup.dto';
import { firstBranch, progress, saveStep, type SetupStep, updateFirstBranch } from './setup-progress';
import type {
  BranchDto, BusinessDetailsDto, CatalogDto, EmailSenderDto, ModulesDto, OnboardingView, OpeningStockDto, StaffInvitesDto,
} from './onboarding.dto';

type Business = Pick<CurrentBusinessInfo, 'tenant' | 'db'>;
interface Drafts {
  catalog: CatalogDto;
  openingStock: OpeningStockDto;
  emailSender: EmailSenderDto;
  staffInvites: StaffInvitesDto;
}

/** The first setup of a shop. Everything is saved in the shop's own database; the platform keeps a copy for lists. */
@Injectable()
export class OnboardingService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  async view({ tenant, db }: Business): Promise<OnboardingView> {
    const settings = await db.model(Settings).findById(tenant._id).orFail();
    const branch = await firstBranch(db);
    const { address, tax } = settings;
    const saved = settings.onboarding as Partial<Drafts>;
    const suggested = findBusinessType(tenant.vertical, tenant.businessType)?.modules ?? [];
    const email = settings.email || (await this.users.findById(tenant.ownerUserId))?.email || '';
    return {
      tenantId: tenant._id, tenantName: settings.businessName, businessType: tenant.businessType, ...progress(settings.onboarding),
      businessDetails: {
        displayName: settings.businessName, legalName: settings.legalName || settings.businessName, taxNumber: settings.taxNumber,
        phone: settings.phone, email,
        address: {
          country: address.country, state: address.state || null, city: address.city || null,
          line1: address.street, line2: address.line2, postalCode: address.postalCode,
        },
      },
      currencyTax: {
        currency: settings.currency, timezone: settings.timezone,
        // Not answered yet: on for a shop with a tax number. The rate is never guessed.
        taxEnabled: tax?.enabled ?? Boolean(settings.taxNumber), taxName: tax?.name || (address.country === 'IN' ? 'GST' : 'Tax'),
        taxRatePercent: tax ? tax.rateBps / 100 : null, taxInclusive: tax?.inclusive ?? true,
        // Becomes true with the first sale, once sales are built.
        currencyLocked: false,
      },
      branch: {
        branchName: branch.name, branchCode: branch.code, branchPhone: branch.phone,
        openTime: branch.openTime, closeTime: branch.closeTime, workingDays: branch.workingDays,
      },
      modules: BUSINESS_MODULES.map((m) => ({ ...m, suggested: suggested.includes(m.code), enabled: branch.modules.includes(m.code) })),
      catalog: saved.catalog ?? { categories: [], starterProducts: [] },
      openingStock: saved.openingStock ?? { items: [] },
      emailSender: saved.emailSender ?? { mode: 'platform', host: '', port: 587, secure: true, username: '', fromName: settings.businessName, fromEmail: '' },
      staffInvites: saved.staffInvites ?? { invites: [] },
    };
  }

  async saveBusinessDetails(business: Business, input: BusinessDetailsDto) {
    const { tenant, db } = business;
    const { displayName, legalName, taxNumber, phone, email, address: { country, state, city, line1, line2, postalCode } } = input;
    // Tax rates were set up for this country.
    if (country !== tenant.address.country) throw AppError.onField('VALIDATION_FAILED', 'address.country', 'The country cannot be changed');
    if (country === 'IN' && taxNumber && !GSTIN.test(taxNumber)) {
      throw AppError.onField('VALIDATION_FAILED', 'taxNumber', 'Enter a valid 15 digit GSTIN number');
    }
    const address = { country, state, city, street: line1, line2, postalCode };
    // With one branch, the shop and the branch are the same place.
    if (tenant.branchesCount === 1) await updateFirstBranch(db, { address, taxNumber });
    return this.save(business, 'store', { businessName: displayName, legalName, taxNumber, phone, email, address }, { name: displayName, gstin: taxNumber, phone, address });
  }

  async saveBranch(business: Business, { branchName, branchCode, branchPhone, ...hours }: BranchDto) {
    const { db } = business;
    const { _id } = await firstBranch(db);
    if (await db.model(Branch).exists({ code: branchCode, _id: { $ne: _id } })) {
      throw AppError.onField('VALIDATION_FAILED', 'branchCode', 'Another branch has this code');
    }
    await updateFirstBranch(db, { name: branchName, code: branchCode, phone: branchPhone, ...hours });
    return this.view(business);
  }

  async saveModules(business: Business, { enabled }: ModulesDto) {
    await updateFirstBranch(business.db, { modules: enabled });
    return this.save(business, 'preferences');
  }

  saveCatalog(business: Business, catalog: CatalogDto) {
    const seen = new Set<string>();
    const errors: FieldError[] = [];
    catalog.starterProducts.forEach(({ sku, category }, i) => {
      if (seen.has(sku.toLowerCase())) errors.push({ field: `starterProducts.${i}.sku`, message: 'Another product has this SKU' });
      if (!catalog.categories.includes(category)) errors.push({ field: `starterProducts.${i}.category`, message: 'Choose a category' });
      seen.add(sku.toLowerCase());
    });
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    return this.saveDraft(business, 'items', { catalog });
  }

  async saveOpeningStock(business: Business, openingStock: OpeningStockDto) {
    const { onboarding } = await business.db.model(Settings).findById(business.tenant._id).orFail();
    const products = (onboarding as Partial<Drafts>).catalog?.starterProducts ?? [];
    const seen = new Set<string>();
    const errors: FieldError[] = [];
    openingStock.items.forEach(({ sku }, i) => {
      const field = `items.${i}.sku`;
      if (!products.some((p) => p.sku.toLowerCase() === sku.toLowerCase())) errors.push({ field, message: 'Use the SKU of a product from step 3' });
      else if (seen.has(sku.toLowerCase())) errors.push({ field, message: 'This product is already in the list' });
      seen.add(sku.toLowerCase());
    });
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    return this.saveDraft(business, 'stock', { openingStock });
  }

  /** Steps whose module is not built: kept exactly as entered, and used when it is. An empty draft only finishes the step. */
  saveDraft(business: Business, step: SetupStep, draft: Partial<Drafts>) {
    return this.save(business, step, Object.fromEntries(Object.entries(draft).map(([key, value]) => [`onboarding.${key}`, value])));
  }

  async saveEmailSender(business: Business, emailSender: EmailSenderDto) {
    await business.db.model(Settings).updateOne({ _id: business.tenant._id }, { $set: { 'onboarding.emailSender': emailSender } });
    return this.view(business);
  }

  private async save(business: Business, step: SetupStep, settings: Record<string, unknown> = {}, copy: Record<string, unknown> = {}) {
    return this.view(await saveStep(this.tenants, business, step, settings, copy));
  }
}
