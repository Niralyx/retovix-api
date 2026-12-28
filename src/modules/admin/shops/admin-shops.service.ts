import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { containing } from '../../../common/utils/search';
import { ENV, type Env } from '../../../config/env';
import { type TenantDatabase, TenantDatabases } from '../../../database/tenant-databases.service';
import { Branch } from '../../../database/tenant.schemas';
import { MailService } from '../../mail/mail.service';
import { Membership, Tenant } from '../../organization/access/organization.schemas';
import { User } from '../../organization/account/organization-user.schema';
import { OrganizationBillingService } from '../../organization/billing/organization-billing.service';
import { findBusinessType } from '../../organization/business/business-types';
import type { ReportQueryDto } from '../../reports/reports.dto';
import { ReportsService } from '../../reports/reports.service';
import { Sale } from '../../sales/sales.schemas';
import { today } from '../../stock/stock-items.service';
import { type Actor, AdminAuditService } from '../audit/admin-audit.service';
import type { ReasonDto, ShopPageView, ShopPlanDto, ShopRowView, ShopsQueryDto, ShopView } from './admin-shops.dto';

const PAGE = 25;
const MOST_OWNERS = 500;

/** The shops as our team sees them: who they are and totals, never bills, items or customers. */
@Injectable()
export class AdminShopsService {
  private readonly logger = new Logger('OwnerConsole');

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly databases: TenantDatabases,
    private readonly billing: OrganizationBillingService,
    private readonly reports: ReportsService,
    private readonly audit: AdminAuditService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async list({ search, status, asked, page }: ShopsQueryDto): Promise<ShopPageView> {
    const text = containing(search);
    const owners = search ? await this.users.find({ $or: [{ email: text }, { name: text }] }, { _id: 1 }).limit(MOST_OWNERS).lean() : [];
    const filter = { ...(status && { status }), ...(asked && { _id: { $in: await this.billing.askedTenants() } }), ...(search && { $or: [{ name: text }, { slug: text }, { orgNumber: text }, { ownerUserId: { $in: owners.map(({ _id }) => _id) } }] }) };
    const [total, found] = await Promise.all([this.tenants.countDocuments(filter), this.tenants.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
    return { items: await this.rows(found), total, page, pageSize: PAGE };
  }

  async view(id: string): Promise<ShopView> {
    const tenant = await this.find(id);
    const [[row], people, branches] = await Promise.all([this.rows([tenant]), this.memberships.countDocuments({ tenantId: id }), this.ask(tenant, (db) => db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean())]);
    if (!row) throw new AppError('NOT_FOUND');
    const { slug, phone, address: { street, line2, city, state, postalCode, country }, gstin, currency, timezone, suspension } = tenant;
    return {
      ...row, slug, phone, gstin, currency, timezone, today: today(timezone), people,
      address: [street, line2, [city, postalCode].filter(Boolean).join(' '), [state, country].filter(Boolean).join(', ')].filter(Boolean),
      stores: (branches ?? []).map(({ _id, name, address, active }) => ({ id: _id, name, city: address.city, active: active !== false })),
      suspension: suspension ? { at: suspension.at.toISOString(), by: suspension.byName, reason: suspension.reason } : null,
    };
  }

  /** The same numbers that the shop sees in its own report. Written down, because they are the shop's. */
  async sales(actor: Actor, id: string, query: ReportQueryDto) {
    const tenant = await this.find(id);
    if (!hasDatabase(tenant)) throw new AppError('ORGANIZATION_NOT_READY');
    const report = await this.reports.sales({ tenant, branchIds: null, db: await this.databases.open(tenant) }, query);
    await this.audit.viewed(actor, { action: 'sales_viewed', tenant, details: query.from === query.to ? query.from : `${query.from} to ${query.to}` });
    return report;
  }

  async suspend(actor: Actor, id: string, { reason }: ReasonDto) {
    await this.changeStatus(actor, id, 'suspended', reason);
    return this.view(id);
  }

  async reopen(actor: Actor, id: string, { reason }: ReasonDto) {
    await this.changeStatus(actor, id, 'active', reason);
    return this.view(id);
  }

  async changePlan(actor: Actor, id: string, input: ShopPlanDto) {
    const tenant = await this.find(id);
    await this.connection.transaction(async (session) => {
      const details = await this.billing.set(tenant, input, session);
      await this.audit.write(actor, { action: 'plan_changed', tenant, details, reason: input.reason }, session);
    });
    return this.view(id);
  }

  /** Works at once: the shop endpoints look at the status on every request. */
  private async changeStatus(actor: Actor, id: string, to: 'suspended' | 'active', reason: string) {
    const from = to === 'active' ? 'suspended' : 'active';
    const { ownerUserId } = await this.find(id);
    const owner = await this.users.findById(ownerUserId).lean();
    await this.connection.transaction(async (session) => {
      const suspension = to === 'suspended' ? { at: new Date(), byName: actor.name, reason } : null;
      const tenant = await this.tenants.findOneAndUpdate({ _id: id, status: from }, { $set: { status: to, suspension } }, { session, returnDocument: 'after' }).lean();
      if (!tenant) throw new AppError('CONFLICT');
      await this.audit.write(actor, { action: to === 'suspended' ? 'shop_suspended' : 'shop_reopened', tenant, reason }, session);
      if (!owner) return;
      const about = { to: owner.email, name: owner.name, businessName: tenant.name };
      await this.mail.queue(to === 'suspended' ? { template: 'shop-suspended', ...about, reason } : { template: 'shop-reopened', ...about, url: `${this.env.webOrigin}/organization/login` }, { session });
    });
  }

  private async find(id: string) {
    const tenant = await this.tenants.findById(id).lean();
    if (!tenant) throw new AppError('NOT_FOUND');
    return tenant;
  }

  private async rows(tenants: Tenant[]): Promise<ShopRowView[]> {
    const [owners, subscriptions, requests, sales] = await Promise.all([
      this.users.find({ _id: { $in: tenants.map(({ ownerUserId }) => ownerUserId) } }).lean(),
      this.billing.viewsFor(tenants), this.billing.requestsFor(tenants),
      Promise.all(tenants.map((tenant) => this.ask(tenant, async (db) => ({ last: await db.model(Sale).findOne({ cancelled: null }, { soldAt: 1 }).sort({ soldAt: -1 }).lean() })))),
    ]);
    return tenants.map((tenant, i) => {
      const { _id, orgNumber, name, vertical, businessType, status, createdAt, ownerUserId } = tenant;
      const owner = owners.find((one) => one._id === ownerUserId);
      return {
        id: _id, number: orgNumber, name, businessType: findBusinessType(vertical, businessType)?.label ?? businessType, status, createdAt: createdAt.toISOString(),
        owner: { name: owner?.name ?? '', email: owner?.email ?? '', phone: owner?.phone ?? '' }, subscription: subscriptions.get(_id) ?? null, planRequest: requests.get(_id) ?? null,
        lastSaleAt: sales[i]?.last?.soldAt.toISOString() ?? null, reachable: !hasDatabase(tenant) || sales[i] !== null,
      };
    });
  }

  /** Null when the shop has no database yet, or it does not answer: one broken shop must not hide the others. */
  private async ask<T>(tenant: Tenant, question: (db: TenantDatabase) => Promise<T>): Promise<T | null> {
    if (!hasDatabase(tenant)) return null;
    try {
      return await question(await this.databases.open(tenant));
    } catch (error) {
      this.logger.error({ event: 'shop database did not answer', tenantId: tenant._id, error: error instanceof Error ? error.message : 'unknown' });
      return null;
    }
  }
}

const hasDatabase = ({ status }: Tenant) => status !== 'provisioning' && status !== 'provisioning_failed';
