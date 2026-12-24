import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { ENV, type Env } from '../../../config/env';
import { TenantDatabases } from '../../../database/tenant-databases.service';
import { Branch, Settings, Staff } from '../../../database/tenant.schemas';
import { JobRunner } from '../../jobs/job-runner';
import { MailService } from '../../mail/mail.service';
import { User } from '../account/organization-user.schema';
import { OrganizationBillingService } from '../billing/organization-billing.service';
import { seedStartingData } from './organization-seed';
import { dashboardUrl } from './organization-slug';
import { Tenant, type TenantDocument } from '../access/organization.schemas';

export const PROVISION_JOB = 'provision-tenant';
export interface ProvisionPayload {
  tenantId: string;
}

/** `tenant.setupStep` counts the finished ones. The first is done when the tenant record exists. */
export const PROVISIONING_STEPS = [
  { code: 'workspace', label: 'Reserving unique tenant workspace slug' },
  { code: 'database', label: 'Provisioning isolated tenant database & collections' },
  { code: 'data', label: 'Seeding branches, tax rates, units, and vertical modules' },
  { code: 'dashboard', label: 'Generating your tenant dashboard URL' },
];

/** Creates the private database of a tenant. Every step can run again, so a retry continues safely. */
@Injectable()
export class OrganizationProvisioningService implements OnModuleInit {
  private readonly logger = new Logger('Provisioning');

  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly billing: OrganizationBillingService,
    private readonly databases: TenantDatabases,
    private readonly runner: JobRunner,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    this.runner.handle<ProvisionPayload>(PROVISION_JOB, {
      run: ({ tenantId }) => this.provision(tenantId),
      onFailed: ({ tenantId }) => this.markFailed(tenantId),
    });
  }

  async provision(tenantId: string) {
    const tenant = await this.tenants.findById(tenantId).orFail();
    if (tenant.status !== 'provisioning') return;
    const owner = await this.users.findById(tenant.ownerUserId).orFail();

    const db = await this.databases.prepare(tenant);
    await this.finished(tenant, 2);
    await seedStartingData(db, tenant, owner);
    await this.finished(tenant, 3);

    const counts = await Promise.all([
      db.model(Settings).countDocuments(), db.model(Branch).countDocuments(), db.model(Staff).countDocuments(),
    ]);
    if (counts.some((count) => count !== 1)) throw new Error('Setup is incomplete');

    const activated = await this.tenants.updateOne({ _id: tenantId, status: 'provisioning' }, { $set: { status: 'active', setupStep: 4 } });
    if (!activated.modifiedCount) return;
    const subscription = (await this.billing.viewsFor([tenant])).get(tenantId);
    await this.mail.queue({
      template: 'workspace-ready', to: owner.email, name: owner.name, businessName: tenant.name,
      dashboardUrl: dashboardUrl(this.env.webOrigin, tenant, subscription?.plan ?? 'free'),
    });
  }

  private finished(tenant: TenantDocument, setupStep: number) {
    return this.tenants.updateOne({ _id: tenant._id }, { $max: { setupStep } });
  }

  private async markFailed(tenantId: string) {
    await this.tenants.updateOne({ _id: tenantId, status: 'provisioning' }, { $set: { status: 'provisioning_failed' } });
    this.logger.error({ event: 'tenant setup failed', tenantId });
  }
}
