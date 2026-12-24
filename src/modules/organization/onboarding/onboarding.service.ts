import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError, type FieldError } from '../../../common/errors/app-error';
import type { TenantDatabase } from '../../../database/tenant-databases.service';
import { Branch, Settings } from '../../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../access/business.guard';
import { Tenant } from '../access/organization.schemas';
import { User } from '../account/organization-user.schema';
import { BUSINESS_MODULES } from '../business/business-modules';
import { findBusinessType } from '../business/business-types';
import { GSTIN } from '../business/organization-setup.dto';
import type {
  BranchDto, BusinessDetailsDto, CatalogDto, CurrencyTaxDto, EmailSenderDto, ModulesDto, OnboardingView, OpeningStockDto, StaffInvitesDto,
} from './onboarding.dto';

const STEPS = [1, 2, 3, 4, 5, 6, 7, 8];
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
    const { completedSteps } = settings.onboarding;
    const saved = settings.onboarding as Partial<Drafts>;
    const suggested = findBusinessType(tenant.vertical, tenant.businessType)?.modules ?? [];
    const email = settings.email || (await this.users.findById(tenant.ownerUserId))?.email || '';
    return {
      tenantId: tenant._id, tenantName: settings.businessName, businessType: tenant.businessType, ...progress(completedSteps),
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
    return this.save(business, 1, { businessName: displayName, legalName, taxNumber, phone, email, address }, { name: displayName, gstin: taxNumber, phone, address });
  }

  saveCurrencyTax(business: Business, { currency, timezone, taxEnabled, taxName, taxRatePercent, taxInclusive }: CurrencyTaxDto) {
    const tax = taxEnabled
      ? { enabled: true, name: taxName, rateBps: Math.round((taxRatePercent ?? 0) * 100), inclusive: taxInclusive }
      : { enabled: false, name: '', rateBps: 0, inclusive: taxInclusive };
    return this.save(business, 2, { currency, timezone, tax }, { currency, timezone });
  }

  async saveBranch(business: Business, { branchName, branchCode, branchPhone, ...hours }: BranchDto) {
    const { db } = business;
    const { _id } = await firstBranch(db);
    if (await db.model(Branch).exists({ code: branchCode, _id: { $ne: _id } })) {
      throw AppError.onField('VALIDATION_FAILED', 'branchCode', 'Another branch has this code');
    }
    await updateFirstBranch(db, { name: branchName, code: branchCode, phone: branchPhone, ...hours });
    return this.save(business, 3);
  }

  async saveModules(business: Business, { enabled }: ModulesDto) {
    await updateFirstBranch(business.db, { modules: enabled });
    return this.save(business, 4);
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
    return this.saveDraft(business, 5, { catalog });
  }

  async saveOpeningStock(business: Business, openingStock: OpeningStockDto) {
    const { onboarding } = await business.db.model(Settings).findById(business.tenant._id).orFail();
    const products = (onboarding as Partial<Drafts>).catalog?.starterProducts ?? [];
    const seen = new Set<string>();
    const errors: FieldError[] = [];
    openingStock.items.forEach(({ sku }, i) => {
      const field = `items.${i}.sku`;
      if (!products.some((p) => p.sku.toLowerCase() === sku.toLowerCase())) errors.push({ field, message: 'Use the SKU of a product from step 5' });
      else if (seen.has(sku.toLowerCase())) errors.push({ field, message: 'This product is already in the list' });
      seen.add(sku.toLowerCase());
    });
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    return this.saveDraft(business, 6, { openingStock });
  }

  /** Steps whose module is not built: kept exactly as entered, and used when it is. An empty draft only finishes the step. */
  saveDraft(business: Business, step: number, draft: Partial<Drafts>) {
    return this.save(business, step, Object.fromEntries(Object.entries(draft).map(([key, value]) => [`onboarding.${key}`, value])));
  }

  /** The shop's own database first. If the platform copy fails, saving again repairs it. */
  private async save({ tenant, db }: Business, step: number, settings: Record<string, unknown> = {}, copy: Record<string, unknown> = {}) {
    const saved = await db.model(Settings).findByIdAndUpdate(
      tenant._id, { $set: settings, $addToSet: { 'onboarding.completedSteps': step } }, { returnDocument: 'after' },
    ).orFail();
    const { completed, currentStep } = progress(saved.onboarding.completedSteps);
    const updated = await this.tenants.findByIdAndUpdate(
      tenant._id, { $set: { ...copy, onboardingCompleted: completed, onboardingStep: currentStep } }, { returnDocument: 'after' },
    ).orFail();
    return this.view({ tenant: updated, db });
  }
}

function progress(done: number[]) {
  const next = STEPS.find((step) => !done.includes(step));
  return { completedSteps: [...done].sort((a, b) => a - b), currentStep: next ?? STEPS.length, completed: next === undefined };
}

/** Its code can change, so the oldest one is meant. */
const oldest = { createdAt: 1, _id: 1 } as const;
const firstBranch = (db: TenantDatabase) => db.model(Branch).findOne().sort(oldest).orFail();
const updateFirstBranch = (db: TenantDatabase, changes: Partial<Branch>) =>
  db.model(Branch).findOneAndUpdate({}, { $set: changes }, { sort: oldest }).orFail();
