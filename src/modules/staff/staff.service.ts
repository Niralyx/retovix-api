import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { randomToken, sha256 } from '../../common/utils/crypto';
import { ENV, type Env } from '../../config/env';
import { Branch, Staff } from '../../database/tenant.schemas';
import { MailService } from '../mail/mail.service';
import { mayUseBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Membership, Tenant } from '../organization/access/organization.schemas';
import { PERMISSIONS, ROLE_CODES, roleOf, ROLES } from '../organization/access/permissions';
import { User } from '../organization/account/organization-user.schema';
import { ago, later, MINUTE, secondsUntil } from '../organization/auth/organization-auth.limits';
import { OrganizationBillingService } from '../organization/billing/organization-billing.service';
import type { PlanLimits } from '../organization/billing/plans';
import { saveStep } from '../organization/onboarding/setup-progress';
import type { RolesView, StaffAccessDto, StaffInviteDto, StaffView } from './staff.dto';
import { Invitation } from './staff.schemas';

export const INVITATION_LIFE = 7 * 24 * 60 * MINUTE;
const RESEND_WAIT = MINUTE;
/** Each one sends an email, so one shop must not send them without end. */
const MAX_OPEN = 50;
/** Every plan has these; the others need the feature `roles`. */
const BASIC_ROLES = ['owner', 'manager', 'cashier'];

interface Access {
  role: string;
  branchIds?: string[] | null;
}

/** The people of a shop. Who may do what is in the membership, which every request checks again. */
@Injectable()
export class StaffService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Invitation.name) private readonly invitations: Model<Invitation>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    private readonly mail: MailService,
    private readonly billing: OrganizationBillingService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async roles({ tenant }: CurrentBusinessInfo): Promise<RolesView> {
    const plan = await this.billing.limits(tenant._id);
    return { permissions: Object.entries(PERMISSIONS).map(([code, name]) => ({ code, name })), roles: ROLE_CODES.map((code) => ({ code, ...ROLES[code], included: hasRole(plan, code) })) };
  }

  async list(business: CurrentBusinessInfo, userId: string): Promise<StaffView> {
    const { tenant, db } = business;
    const [members, invitations, branches, plan] = await Promise.all([
      this.memberships.find({ tenantId: tenant._id }).sort({ createdAt: 1, _id: 1 }).lean(), this.invitations.find({ tenantId: tenant._id }).sort({ createdAt: 1, _id: 1 }).lean(),
      db.model(Branch).find({ active: { $ne: false } }).sort({ createdAt: 1, _id: 1 }).lean(), this.billing.limits(tenant._id),
    ]);
    const users = await this.users.find({ _id: { $in: members.map((member) => member.userId) } }).lean();
    const access = ({ role, branchIds }: Access) => ({ role, roleName: roleOf(role).name, branchIds: branchIds ?? null });
    return {
      members: members.map((member) => {
        const { name = '', email = '' } = users.find(({ _id }) => _id === member.userId) ?? {};
        const self = member.userId === userId;
        return { id: member._id, name, email, ...access(member), self, changeable: !self && mayGive(business, member) };
      }),
      invitations: invitations.map((invitation) => ({
        id: invitation._id, email: invitation.email, ...access(invitation), invitedBy: invitation.invitedByName, expiresAt: invitation.expiresAt.toISOString(),
        expired: invitation.expiresAt.getTime() <= Date.now(), changeable: mayGive(business, invitation),
      })),
      roles: ROLE_CODES.filter((code) => hasRole(plan, code) && mayGive(business, { role: code, branchIds: business.branchIds })).map((code) => ({ code, name: ROLES[code].name, description: ROLES[code].description })),
      branches: branches.filter(({ _id }) => mayUseBranch(business, _id)).map(({ _id, name }) => ({ id: _id, name })),
      allBranches: business.branchIds === null,
      places: { used: members.length + invitations.length, most: plan.maxPeople, planName: plan.name },
    };
  }

  /** Invites all or nobody. */
  async invite(business: CurrentBusinessInfo, userId: string, invites: StaffInviteDto[]) {
    const { tenant } = business;
    const tenantId = tenant._id;
    const emails = invites.map(({ email }) => email);
    const [known, invited, open, person, wrong] = await Promise.all([
      this.users.find({ email: { $in: emails } }, { email: 1 }).lean(), this.invitations.find({ tenantId, email: { $in: emails } }, { email: 1 }).lean(),
      this.invitations.countDocuments({ tenantId, expiresAt: { $gt: new Date() } }), this.users.findById(userId).orFail().lean(), Promise.all(invites.map((invite) => this.accessProblems(business, invite))),
    ]);
    const members = await this.memberships.find({ tenantId, userId: { $in: known.map(({ _id }) => _id) } }).lean();
    const errors: FieldError[] = invites.flatMap(({ email }, i) => {
      const user = known.find((one) => one.email === email);
      const message = emails.indexOf(email) < i ? 'This address is already in the list'
        : members.some((member) => member.userId === user?._id) ? 'This person already works here'
          : invited.some((one) => one.email === email) ? 'Already invited. Send it again from the list of users' : undefined;
      return [...(message ? [{ field: `invites.${i}.email`, message }] : []), ...(wrong[i] ?? []).map((one) => ({ ...one, field: `invites.${i}.${one.field}` }))];
    });
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    if (open + invites.length > MAX_OPEN) throw new AppError('TOO_MANY_INVITATIONS');

    try {
      await this.connection.transaction(async (session) => {
        await this.billing.takePlaces(tenantId, invites.length, session);
        for (const { email, role, branchIds } of invites) {
          const token = randomToken();
          const expiresAt = later(INVITATION_LIFE);
          await this.invitations.create([{ tenantId, email, role, branchIds, tokenHash: sha256(token), invitedByName: person.name, lastSentAt: new Date(), expiresAt }], { session });
          await this.send(tenant, { email, role, invitedByName: person.name, expiresAt }, token, session);
        }
      });
    } catch (error) {
      // Someone else invited the same person at the same moment.
      if ((error as { code?: unknown }).code === 11000) throw new AppError('CONFLICT');
      throw error;
    }
    await saveStep(this.tenants, business, 'team');
    return this.list(business, userId);
  }

  /** With a new link, for 7 more days. The old link stops working. */
  async resend(business: CurrentBusinessInfo, userId: string, id: string) {
    const invitation = await this.invitation(business, id);
    const token = randomToken();
    const expiresAt = later(INVITATION_LIFE);
    await this.connection.transaction(async (session) => {
      const { modifiedCount } = await this.invitations.updateOne({ _id: id, lastSentAt: { $lt: ago(RESEND_WAIT) } }, { $set: { tokenHash: sha256(token), lastSentAt: new Date(), expiresAt } }, { session });
      if (!modifiedCount) throw new AppError('INVITATION_JUST_SENT', { retryAfterSeconds: secondsUntil(invitation.lastSentAt.getTime() + RESEND_WAIT) });
      await this.send(business.tenant, { ...invitation, expiresAt }, token, session);
    });
    return this.list(business, userId);
  }

  async withdraw(business: CurrentBusinessInfo, userId: string, id: string) {
    await this.invitation(business, id);
    await this.invitations.deleteOne({ _id: id });
    return this.list(business, userId);
  }

  async change(business: CurrentBusinessInfo, userId: string, id: string, access: StaffAccessDto) {
    const member = await this.member(business, userId, id);
    const errors = await this.accessProblems(business, access, member.role);
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    const { modifiedCount } = await this.memberships.updateOne({ _id: id, role: member.role }, { $set: { role: access.role, branchIds: access.branchIds } });
    if (!modifiedCount) throw new AppError('CONFLICT');
    return this.list(business, userId);
  }

  /** Works at once, also where the person is signed in. Their bills keep their name. */
  async remove(business: CurrentBusinessInfo, userId: string, id: string) {
    const member = await this.member(business, userId, id);
    await this.memberships.deleteOne({ _id: id });
    await business.db.model(Staff).updateOne({ userId: member.userId }, { $set: { active: false } });
    return this.list(business, userId);
  }

  private async member(business: CurrentBusinessInfo, userId: string, id: string) {
    const member = await this.memberships.findOne({ _id: id, tenantId: business.tenant._id }).lean();
    if (!member) throw new AppError('NOT_FOUND');
    if (member.userId === userId || !mayGive(business, member)) throw new AppError('FORBIDDEN');
    return member;
  }

  private async invitation(business: CurrentBusinessInfo, id: string) {
    const invitation = await this.invitations.findOne({ _id: id, tenantId: business.tenant._id }).lean();
    if (!invitation) throw new AppError('NOT_FOUND');
    if (!mayGive(business, invitation)) throw new AppError('FORBIDDEN');
    return invitation;
  }

  private async accessProblems(business: CurrentBusinessInfo, { role, branchIds }: StaffAccessDto, before = ''): Promise<FieldError[]> {
    // A role given on a larger plan may stay.
    const inPlan = role === before || hasRole(await this.billing.limits(business.tenant._id), role);
    const known = branchIds ? await business.db.model(Branch).countDocuments({ _id: { $in: branchIds }, active: { $ne: false } }) : 0;
    const storesAllowed = branchIds ? known === branchIds.length && branchIds.every((one) => mayUseBranch(business, one)) : business.branchIds === null;
    return [...(mayGive(business, { role, branchIds: business.branchIds }) ? (inPlan ? [] : [{ field: 'role', message: 'Your plan does not have this role' }]) : [{ field: 'role', message: 'Select a role' }]), ...(storesAllowed ? [] : [{ field: 'branchIds', message: 'Select a store' }])];
  }

  private send(tenant: Tenant, { email, role, invitedByName, expiresAt }: Pick<Invitation, 'email' | 'role' | 'invitedByName' | 'expiresAt'>, token: string, session: ClientSession) {
    return this.mail.queue({
      template: 'staff-invitation', to: email, name: '', businessName: tenant.name, invitedBy: invitedByName, role: roleOf(role).name, url: `${this.env.webOrigin}/invitations/accept?token=${token}`,
    }, { session, giveUpAt: expiresAt });
  }
}

const hasRole = ({ features }: PlanLimits, role: string) => BASIC_ROLES.includes(role) || features.includes('roles');

/** Nobody can give, change or take away more than they have themselves. The owner is never changed. */
function mayGive(business: CurrentBusinessInfo, { role, branchIds = null }: Access) {
  if (role === 'owner' || !roleOf(role).permissions.every(business.can)) return false;
  return business.branchIds === null || Boolean(branchIds?.every((id) => mayUseBranch(business, id)));
}
