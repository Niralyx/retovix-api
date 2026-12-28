import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import type { Device } from '../../common/auth/rotating-session';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { sha256 } from '../../common/utils/crypto';
import { newId } from '../../common/utils/uuid';
import { TenantDatabases } from '../../database/tenant-databases.service';
import { Staff } from '../../database/tenant.schemas';
import { Membership, Tenant } from '../organization/access/organization.schemas';
import { roleOf } from '../organization/access/permissions';
import { toUserView } from '../organization/account/organization-account.service';
import { User } from '../organization/account/organization-user.schema';
import { OrganizationLoginService } from '../organization/auth/organization-login.service';
import { assertStrongPassword, hashPassword } from '../organization/auth/organization-password';
import { OrganizationBillingService } from '../organization/billing/organization-billing.service';
import { OrganizationSessionService } from '../organization/auth/organization-session.service';
import type { AcceptInvitationDto, InvitationView } from './staff.dto';
import { Invitation } from './staff.schemas';

/** For the person who was invited. The link proves that the email address is theirs. */
@Injectable()
export class InvitationsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Invitation.name) private readonly invitations: Model<Invitation>,
    @InjectModel(Membership.name) private readonly memberships: Model<Membership>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly databases: TenantDatabases,
    private readonly login: OrganizationLoginService,
    private readonly sessions: OrganizationSessionService,
    private readonly billing: OrganizationBillingService,
  ) {}

  async view(token: string): Promise<InvitationView> {
    const { invitation, tenant } = await this.find(token);
    const { email, role, invitedByName } = invitation;
    return { businessName: tenant.name, email, roleName: roleOf(role).name, invitedBy: invitedByName, hasAccount: Boolean(await this.users.exists({ email })) };
  }

  /** Joins the business and signs in. Someone with an account needs its password: the link alone does not open the account. */
  async accept(input: AcceptInvitationDto, device: Device) {
    const { invitation, tenant } = await this.find(input.token);
    const { _id, tokenHash, tenantId, email, role, branchIds } = invitation;
    const known = await this.users.exists({ email });
    const existing = known && await this.signIn(email, input.password, device);
    const created = existing ? null : await this.newAccount(email, input, tenant);
    const user = existing ?? created;
    if (!user) throw new Error('No account');

    // The shop's own database first: a name without a membership opens nothing.
    const db = await this.databases.open(tenant);
    await db.model(Staff).updateOne({ userId: user._id }, { $set: { name: user.name, active: true }, $setOnInsert: { _id: newId() } }, { upsert: true });
    try {
      await this.connection.transaction(async (session) => {
        const { deletedCount } = await this.invitations.deleteOne({ _id, tokenHash }, { session });
        if (!deletedCount) throw new AppError('LINK_INVALID');
        await this.billing.takeMemberPlace(tenantId, session);
        if (created) await this.users.create([created], { session });
        const first = !(await this.memberships.exists({ userId: user._id }).session(session));
        await this.memberships.create([{ userId: user._id, tenantId, role, branchIds, isDefault: first }], { session });
      });
    } catch (error) {
      // The same person signed up or accepted at the same moment.
      if ((error as { code?: unknown }).code === 11000) throw new AppError('CONFLICT');
      throw error;
    }
    return { issued: await this.sessions.start(user._id, false, device), user: toUserView(user as User), tenantId };
  }

  private async find(token: string) {
    const invitation = await this.invitations.findOne({ tokenHash: sha256(token), expiresAt: { $gt: new Date() } }).lean();
    const tenant = invitation && await this.tenants.findById(invitation.tenantId);
    if (!invitation || !tenant) throw new AppError('LINK_INVALID');
    if (tenant.status !== 'active') throw new AppError('ORGANIZATION_SUSPENDED');
    return { invitation, tenant };
  }

  private async signIn(email: string, password: string, device: Device) {
    try {
      return await this.login.checkPassword(email, password, device);
    } catch (error) {
      if (error instanceof AppError && error.code === 'WRONG_LOGIN') throw AppError.onField('WRONG_PASSWORD', 'password');
      throw error;
    }
  }

  private async newAccount(email: string, { name = '', password, terms }: AcceptInvitationDto, tenant: Tenant) {
    const errors: FieldError[] = [...(name ? [] : [{ field: 'name', message: 'Enter your name' }]), ...(terms ? [] : [{ field: 'terms', message: 'Accept the Terms of Service and Privacy Policy' }])];
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    assertStrongPassword(password, { email, name });
    const now = new Date();
    return {
      _id: newId(), email, name, phone: '', passwordHash: await hashPassword(password), emailVerifiedAt: now, termsAcceptedAt: now,
      // Fills in the setup, should this person ever open a business of their own.
      signup: { industry: 'general', state: tenant.address.state, plan: 'professional', billing: 'yearly' },
    };
  }
}
