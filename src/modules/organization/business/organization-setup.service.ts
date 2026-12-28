import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { randomInt } from 'node:crypto';
import { AppError } from '../../../common/errors/app-error';
import { newId } from '../../../common/utils/uuid';
import { ENV, type Env } from '../../../config/env';
import { databaseName } from '../../../database/tenant-databases.service';
import { JobsService } from '../../jobs/jobs.service';
import { User } from '../account/organization-user.schema';
import { OrganizationBillingService } from '../billing/organization-billing.service';
import type { BillingCycle, Plan } from '../billing/plans';
import { findBusinessType } from './business-types';
import { PROVISION_JOB, PROVISIONING_STEPS, type ProvisionPayload } from './organization-provisioning.service';
import { dashboardUrl, toSlug } from './organization-slug';
import { roleOf } from '../access/permissions';
import { Membership, receiptOf, Tenant } from '../access/organization.schemas';
import type { BusinessSetupDto, MyOrganizationsView, ProvisioningView } from './organization-setup.dto';

/** Each one is a real database, so one account must not create them without end. */
export const MAX_ORGANIZATIONS_PER_OWNER = 10;

@Injectable()
export class OrganizationSetupService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly billing: OrganizationBillingService,
    private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Reserves the workspace. The worker then creates its database. */
  async create(userId: string, requestKey: string | undefined, input: BusinessSetupDto): Promise<ProvisioningView> {
    if (!requestKey || requestKey.length < 8 || requestKey.length > 100) throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
    const repeated = await this.tenants.findOne({ ownerUserId: userId, requestKey });
    if (repeated) return this.provisioningView(repeated);

    const { signup } = await this.users.findById(userId).orFail();
    const slug = toSlug(input.businessName);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await this.reserve(userId, requestKey, input, attempt === 0 && slug.free ? slug.text : `${slug.text}-${randomInt(1000, 10_000)}`, {
          plan: input.plan ?? (signup.plan as Plan), billing: input.billing ?? (signup.billing as BillingCycle),
        });
      } catch (error) {
        if ((error as { code?: unknown }).code !== 11000) throw error;
        // The same request at the same moment, or else a taken slug or number: try another.
        const twin = await this.tenants.findOne({ ownerUserId: userId, requestKey });
        if (twin) return this.provisioningView(twin);
      }
    }
    throw new AppError('CONFLICT');
  }

  private async reserve(userId: string, requestKey: string, input: BusinessSetupDto, slug: string, { plan, billing }: { plan: Plan; billing: BillingCycle }) {
    const _id = newId();
    const tenant = await this.connection.transaction(async (session) => {
      // Writing to the user makes parallel requests of one person wait for each other, so the limit holds.
      await this.users.updateOne({ _id: userId }, { $set: { updatedAt: new Date() } }, { session });
      const owned = await this.tenants.countDocuments({ ownerUserId: userId }, { session });
      if (owned >= MAX_ORGANIZATIONS_PER_OWNER) throw new AppError('ORGANIZATION_LIMIT');

      const { businessName, street, city, postalCode, state, country, gstin, vertical, businessType, phone, currency, timezone, inventoryStartDate, language, fiscalYearStartMonth } = input;
      const [created] = await this.tenants.create(
        [{
          _id, slug, requestKey, orgNumber: `601${randomInt(0, 100_000_000).toString().padStart(8, '0')}`, ownerUserId: userId,
          name: businessName, status: 'provisioning', setupStep: 1, clusterKey: 'main', dbName: databaseName(_id),
          vertical, businessType, phone, gstin: gstin ?? '', currency, timezone, inventoryStartDate,
          language: language ?? 'en', fiscalYearStartMonth: fiscalYearStartMonth ?? (country === 'IN' ? 4 : 1),
          address: { street: street ?? '', city: city ?? '', state, postalCode: postalCode ?? '', country },
        }],
        { session },
      );
      const first = !(await this.memberships.exists({ userId }).session(session));
      await this.memberships.create([{ userId, tenantId: _id, role: 'owner', isDefault: first }], { session });
      await this.billing.start(_id, plan, billing, session);
      const payload: ProvisionPayload = { tenantId: _id };
      await this.jobs.add({ type: PROVISION_JOB, payload, dedupeKey: `${PROVISION_JOB}:${_id}` }, session);
      if (!created) throw new Error('Tenant was not created');
      return created;
    });
    return this.provisioningView(tenant);
  }

  /** Only for the person who created it. */
  async provisioning(userId: string, tenantId: string) {
    const tenant = await this.tenants.findOne({ _id: tenantId, ownerUserId: userId });
    if (!tenant) throw new AppError('NOT_FOUND');
    return this.provisioningView(tenant);
  }

  async listMine(userId: string): Promise<MyOrganizationsView> {
    const memberships = await this.memberships.find({ userId }).sort({ createdAt: -1 }).lean();
    const ids = memberships.map((m) => m.tenantId);
    const tenants = await this.tenants.find({ _id: { $in: ids } }).lean();
    const subscriptions = await this.billing.viewsFor(tenants);
    return {
      tenants: memberships.flatMap((m) => {
        const t = tenants.find((x) => x._id === m.tenantId);
        const s = subscriptions.get(m.tenantId);
        if (!t || !s) return [];
        return [{
          id: m._id, tenantId: t._id, orgId: t.orgNumber, slug: t.slug, name: t.name, vertical: t.vertical, businessType: t.businessType,
          businessTypeLabel: findBusinessType(t.vertical, t.businessType)?.label ?? t.businessType,
          status: t.status, role: roleOf(m.role).name, permissions: roleOf(m.role).permissions, allBranches: !m.branchIds, isDefault: m.isDefault,
          country: t.address.country, state: t.address.state, currency: t.currency, receipt: receiptOf(t),
          subscription: s,
          branchesCount: t.branchesCount, onboardingCompleted: t.onboardingCompleted, onboardingStep: t.onboardingStep,
          createdAt: t.createdAt, dashboardUrl: t.status === 'active' ? dashboardUrl(this.env.webOrigin, t, s.plan) : null,
        }];
      }),
      pendingInvitations: [],
    };
  }

  private async provisioningView(tenant: Tenant): Promise<ProvisioningView> {
    const { _id, status, setupStep } = tenant;
    const subscription = status === 'active' ? (await this.billing.viewsFor([tenant])).get(_id) : null;
    return {
      tenantId: _id, status,
      steps: PROVISIONING_STEPS.map((step, index) => ({
        ...step,
        state: index < setupStep ? 'done' : index > setupStep ? 'waiting' : status === 'provisioning_failed' ? 'failed' : 'running',
      })),
      dashboardUrl: subscription ? dashboardUrl(this.env.webOrigin, tenant, subscription.plan) : null,
    };
  }
}
