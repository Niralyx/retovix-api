import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import type { Device } from '../../../common/auth/rotating-session';
import { AppError } from '../../../common/errors/app-error';
import { randomToken, sha256 } from '../../../common/utils/crypto';
import { ENV, type Env } from '../../../config/env';
import { JobsService } from '../../jobs/jobs.service';
import { MailService } from '../../mail/mail.service';
import type { MailMessage } from '../../mail/templates';
import { User } from '../account/organization-user.schema';
import type { ChangePasswordDto, LoginDto, ResetPasswordDto } from './organization-auth.dto';
import { LoginEvent, VerificationToken } from './organization-auth.schemas';
import { ago, later, LIMITS, MINUTE, secondsUntil } from './organization-auth.limits';
import { assertStrongPassword, hashPassword, passwordMatches } from './organization-password';
import { OrganizationSessionService } from './organization-session.service';

@Injectable()
export class OrganizationLoginService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(VerificationToken.name) private readonly tokens: Model<VerificationToken>,
    @InjectModel(LoginEvent.name) private readonly logins: Model<LoginEvent>,
    private readonly sessions: OrganizationSessionService,
    private readonly jobs: JobsService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async login({ email, password, remember = false }: LoginDto, device: Device) {
    const user = await this.checkPassword(email, password, device);
    return this.sessions.start(user._id, remember, device);
  }

  /** Answers with the account. Counts wrong passwords and locks the address for a while. */
  async checkPassword(email: string, password: string, device: Device) {
    const user = await this.users.findOne({ email }).select('+passwordHash');
    // Written as failed first, then counted: many attempts at once cannot pass the limit.
    const attempt = await this.logins.create({ email, userId: user?._id ?? null, result: 'failed', ...device });
    const failed = { email, result: 'failed' as const, cleared: false, createdAt: { $gt: ago(LIMITS.loginWindow) } };
    if ((await this.logins.countDocuments(failed)) > LIMITS.failedLogins) {
      await this.logins.updateOne({ _id: attempt._id }, { $set: { result: 'blocked' } });
      const oldest = await this.logins.findOne(failed).sort({ createdAt: 1 });
      throw new AppError('ACCOUNT_LOCKED', { retryAfterSeconds: secondsUntil((oldest?.createdAt.getTime() ?? Date.now()) + LIMITS.loginWindow) });
    }
    if (!(await passwordMatches(password, user?.passwordHash)) || !user) {
      throw new AppError('WRONG_LOGIN');
    }
    await this.logins.updateOne({ _id: attempt._id }, { $set: { result: 'success' } });
    await this.clearFailures(email);
    return user;
  }

  /** The same work and the same answer whether or not the account exists. */
  async forgotPassword(email: string) {
    const recent = await this.tokens.countDocuments({ email, kind: 'reset', createdAt: { $gt: ago(60 * MINUTE) } });
    if (recent >= LIMITS.resetsPerHour) return;
    const user = await this.users.findOne({ email });
    const token = randomToken();
    const usableUntil = later(LIMITS.resetLife);
    await this.connection.transaction(async (session) => {
      await this.tokens.create(
        [{
          kind: 'reset', keyHash: sha256(token), email, userId: user?._id ?? null, lastSentAt: new Date(),
          // Kept for an hour, so the limit above can count it.
          codeExpiresAt: usableUntil, expiresAt: later(60 * MINUTE),
        }],
        { session },
      );
      if (user) {
        const url = this.app(`/organization/reset-password?token=${token}`);
        await this.mail.queue({ template: 'reset-password', to: email, name: user.name, url }, { session, giveUpAt: usableUntil });
      } else await this.jobs.add({ type: 'nothing', payload: null, giveUpAt: usableUntil }, session);
    });
  }

  async resetPassword({ token, password }: ResetPasswordDto) {
    const invalid = () => new AppError('LINK_INVALID');
    const usable = { keyHash: sha256(token), kind: 'reset' as const, userId: { $ne: null }, attempts: 0, codeExpiresAt: { $gt: new Date() } };
    const found = await this.tokens.findOne(usable);
    const user = found && (await this.users.findById(found.userId));
    if (!user) throw invalid();
    assertStrongPassword(password, user);
    const passwordHash = await hashPassword(password);
    await this.connection.transaction(async (session) => {
      const used = await this.tokens.updateOne(usable, { $set: { attempts: 1 } }, { session });
      if (!used.modifiedCount) throw invalid();
      // Older links stop working too.
      await this.tokens.updateMany({ email: user.email, kind: 'reset' }, { $set: { attempts: 1 } }, { session });
      await this.users.updateOne({ _id: user._id }, { $set: { passwordHash } }, { session });
      await this.sessions.revokeAll(user._id, { transaction: session });
      await this.mail.queue(this.changedMail(user), { session });
    });
    await this.clearFailures(user.email);
  }

  async changePassword(userId: string, sessionId: string, { currentPassword, password }: ChangePasswordDto) {
    const user = await this.users.findById(userId).select('+passwordHash').orFail();
    if (!(await passwordMatches(currentPassword, user.passwordHash))) {
      throw AppError.onField('WRONG_PASSWORD', 'currentPassword');
    }
    assertStrongPassword(password, user);
    const passwordHash = await hashPassword(password);
    await this.connection.transaction(async (session) => {
      await this.users.updateOne({ _id: user._id }, { $set: { passwordHash } }, { session });
      await this.sessions.revokeAll(user._id, { except: sessionId, transaction: session });
      await this.tokens.updateMany({ email: user.email, kind: 'reset' }, { $set: { attempts: 1 } }, { session });
      await this.mail.queue(this.changedMail(user), { session });
    });
  }

  async loginHistory(userId: string) {
    const events = await this.logins.find({ userId: userId }).sort({ createdAt: -1 }).limit(20);
    return events.map((e) => ({ id: e._id, at: e.createdAt, result: e.result, ip: e.ip, userAgent: e.userAgent }));
  }

  private clearFailures(email: string) {
    return this.logins.updateMany({ email, result: 'failed', cleared: false }, { $set: { cleared: true } });
  }

  private changedMail(user: User): MailMessage {
    return { template: 'password-changed', to: user.email, name: user.name, resetUrl: this.app('/organization/forgot-password') };
  }

  private app(path: string) {
    return this.env.webOrigin + path;
  }
}
