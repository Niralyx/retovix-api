import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { Invitation } from '../../staff/staff.schemas';
import { OrganizationAccessService } from '../access/organization-access.service';
import { Membership, type Tenant } from '../access/organization.schemas';
import type { ChangePlanDto, PlanView, SubscriptionView } from './organization-billing.dto';
import { Subscription } from './organization-subscription.schema';
import { type BillingCycle, CURRENCY, featuresOf, fits, type Plan, planOf, PLANS, priceOf, TRIAL_DAYS } from './plans';

const DAY = 86_400_000;
const LONGEST_TRIAL_DAYS = 366;

/** Plans and trials. No money is collected yet: a payment provider comes with subscription billing (docs/12, M9). */
@Injectable()
export class OrganizationBillingService {
  constructor(
    @InjectModel(Subscription.name) private readonly subscriptions: Model<Subscription>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Invitation.name) private readonly invitations: Model<Invitation>,
    private readonly access: OrganizationAccessService,
  ) {}

  plans(): PlanView[] {
    return PLANS.map((plan) => ({ ...plan, currency: CURRENCY, trialDays: plan.monthlyMinor ? TRIAL_DAYS : 0 }));
  }

  /** Part of creating a business, in the same transaction. */
  async start(tenantId: string, plan: Plan, billing: BillingCycle, session: ClientSession) {
    await this.subscriptions.create([{ tenantId, plan, billing, ...stateFor(plan, null) }], { session });
  }

  async view(userId: string, tenantId: string): Promise<SubscriptionView> {
    const tenant = await this.access.requireOwner(userId, tenantId);
    return toView(await this.subscriptions.findOne({ tenantId }).orFail(), tenant);
  }

  /** Free of charge during the trial. Moving to Free always works. */
  async change(userId: string, tenantId: string, { plan, billing }: ChangePlanDto): Promise<SubscriptionView> {
    const tenant = await this.access.requireOwner(userId, tenantId);
    const current = await this.subscriptions.findOne({ tenantId }).orFail();
    // Paid plans are arranged with us; changing one here would turn it back into a trial.
    if (current.status === 'active' && current.plan !== 'free') throw new AppError('PLAN_IS_PAID');
    const state = stateFor(plan, current.trialEndsAt);
    if (state.status === 'trialing' && state.trialEndsAt < new Date()) throw new AppError('PAYMENT_REQUIRED');
    // Nobody and nothing is taken away by itself: the owner decides which stores and people go.
    const { maxStores, maxPeople } = planOf(plan);
    if (plan !== current.plan && !(fits(tenant.branchesCount, maxStores) && fits(await this.people(tenantId), maxPeople))) throw new AppError('PLAN_TOO_SMALL');
    const changed = await this.subscriptions
      .findOneAndUpdate({ tenantId }, { $set: { plan, billing, ...state } }, { returnDocument: 'after' })
      .orFail();
    return toView(changed, tenant);
  }

  /** What the plan of a business gives now. */
  async limits(tenantId: string) {
    return limitsOf(await this.subscriptions.findOne({ tenantId }).orFail().lean());
  }

  /** Members and open invitations: an invited person has a place already. */
  async people(tenantId: string, session: ClientSession | null = null) {
    const [members, invited] = [await this.memberships.countDocuments({ tenantId }).session(session), await this.invitations.countDocuments({ tenantId }).session(session)];
    return members + invited;
  }

  /** Before `count` people are invited. Changes the subscription, so that two at the same moment wait for each other. */
  async takePlaces(tenantId: string, count: number, session: ClientSession) {
    const { maxPeople, trialEnded } = await this.locked(tenantId, session);
    if (trialEnded) throw new AppError('PAYMENT_REQUIRED');
    if (!fits(await this.people(tenantId, session) + count, maxPeople)) throw new AppError('PLAN_PEOPLE_FULL');
  }

  /** Before an invited person joins: the plan may have become smaller since the invitation. */
  async takeMemberPlace(tenantId: string, session: ClientSession) {
    const { maxPeople } = await this.locked(tenantId, session);
    if (!fits(await this.memberships.countDocuments({ tenantId }).session(session) + 1, maxPeople)) throw new AppError('PLAN_PEOPLE_FULL');
  }

  private async locked(tenantId: string, session: ClientSession) {
    return limitsOf(await this.subscriptions.findOneAndUpdate({ tenantId }, { $set: { updatedAt: new Date() } }, { session }).orFail().lean());
  }

  /** By our team, in its transaction. Answers with what was changed, in words. */
  async set({ _id: tenantId, timezone }: Tenant, { plan, billing, status, trialEndsOn }: PlanSetting, session: ClientSession) {
    const current = await this.subscriptions.findOne({ tenantId }, null, { session }).orFail();
    const trial = plan !== 'free' && status === 'trialing' && trialEndsOn ? endOfDay(trialEndsOn, timezone) : null;
    if (trial && trial < new Date()) throw AppError.onField('VALIDATION_FAILED', 'trialEndsOn', 'Choose today or a later day');
    if (trial && trial.getTime() > Date.now() + LONGEST_TRIAL_DAYS * DAY) throw AppError.onField('VALIDATION_FAILED', 'trialEndsOn', 'Choose a day within one year');
    const next = { plan, billing, status: trial ? ('trialing' as const) : ('active' as const), trialEndsAt: trial ?? current.trialEndsAt };
    await this.subscriptions.updateOne({ tenantId }, { $set: next }, { session });
    return `${inWords(current, timezone)} → ${inWords(next, timezone)}`;
  }

  /** For so many open stores, and with one more or less. */
  async storePrice(tenantId: string, stores: number) {
    const subscription = await this.subscriptions.findOne({ tenantId }).orFail().lean();
    const view = (count: number) => toView(subscription, { branchesCount: count });
    const { planName, billing, status, trialEndsAt, currency, perPeriodMinor, maxStores } = view(stores);
    return { planName, billing, status, trialEndsAt, currency, maxStores, nowMinor: perPeriodMinor, oneMoreMinor: view(stores + 1).perPeriodMinor, oneLessMinor: view(Math.max(0, stores - 1)).perPeriodMinor };
  }

  /** For lists. */
  async viewsFor(tenants: Tenant[]) {
    const found = await this.subscriptions.find({ tenantId: { $in: tenants.map((t) => t._id) } }).lean();
    return new Map(found.flatMap((s) => {
      const tenant = tenants.find((t) => t._id === s.tenantId);
      return tenant ? [[s.tenantId, toView(s, tenant)] as const] : [];
    }));
  }
}

export interface PlanSetting {
  plan: Plan;
  billing: BillingCycle;
  status: 'trialing' | 'active';
  /** Last day, YYYY-MM-DD in the timezone of the shop. */
  trialEndsOn: string | null;
}

/** The last second of a day in a timezone. */
function endOfDay(day: string, timezone: string) {
  const next = Date.parse(day) + DAY;
  const local = new Date(next).toLocaleString('sv-SE', { timeZone: timezone });
  return new Date(next - (Date.parse(`${local.replace(' ', 'T')}Z`) - next) - 1000);
}

function inWords({ plan, billing, status, trialEndsAt }: Pick<Subscription, 'plan' | 'billing' | 'status' | 'trialEndsAt'>, timezone: string) {
  const { name } = priceOf(plan, billing, 1);
  if (plan === 'free') return name;
  const day = trialEndsAt?.toLocaleDateString('en-GB', { timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric' });
  return `${name} ${billing}, ${status === 'trialing' ? `trial until ${day}` : 'paid'}`;
}

const hasEnded = ({ status, trialEndsAt }: Pick<Subscription, 'status' | 'trialEndsAt'>) => status === 'trialing' && (!trialEndsAt || trialEndsAt.getTime() <= Date.now());

function limitsOf(subscription: Subscription) {
  const trialEnded = hasEnded(subscription);
  return { ...planOf(subscription.plan), features: featuresOf(subscription.plan, trialEnded), trialEnded };
}

/** The trial starts with the first paid plan and never starts again. */
function stateFor(plan: Plan, trialEndsAt: Date | null) {
  if (plan === 'free') return { status: 'active' as const, trialEndsAt };
  return { status: 'trialing' as const, trialEndsAt: trialEndsAt ?? new Date(Date.now() + TRIAL_DAYS * DAY) };
}

function toView(subscription: Subscription, { branchesCount }: Pick<Tenant, 'branchesCount'>): SubscriptionView {
  const { tenantId, plan, billing, status, trialEndsAt } = subscription;
  const left = status === 'trialing' && trialEndsAt ? Math.max(0, Math.ceil((trialEndsAt.getTime() - Date.now()) / DAY)) : 0;
  const { name, perMonthMinor, perPeriodMinor } = priceOf(plan, billing, branchesCount);
  const { maxStores, maxPeople, features, trialEnded } = limitsOf(subscription);
  return {
    tenantId, plan, planName: name, billing, status: trialEnded ? 'trial_ended' : status,
    trialEndsAt: status === 'trialing' ? trialEndsAt : null, trialDaysLeft: left,
    locations: branchesCount, currency: CURRENCY, perMonthMinor, perPeriodMinor, maxStores, maxPeople, features,
  };
}
