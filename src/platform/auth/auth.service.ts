import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';
import { AppError } from '../../common/app-error';
import { keyedHash, randomCode, randomToken, sameHash, sha256 } from '../../common/crypto';
import { ENV, type Env } from '../../common/env';
import { LoginEvent, User, type UserDocument, VerificationToken } from '../db/schemas';
import { JobsService } from '../jobs/jobs.service';
import type { MailMessage } from '../mail/templates';
import type { ChangePasswordDto, LoginDto, RegisterDto, ResetPasswordDto, UpdateProfileDto, VerifyEmailDto } from './auth.dto';
import { assertStrongPassword, hashPassword, passwordMatches } from './passwords';
import { type Device, SessionsService } from './sessions.service';

const MINUTE = 60_000;
export const LIMITS = {
  codeLife: 10 * MINUTE, codeAttempts: 5, codesPerRegistration: 5, resendWait: MINUTE,
  registrationLife: 60 * MINUTE, registrationsPerHour: 5,
  resetLife: 30 * MINUTE, resetsPerHour: 3,
  failedLogins: 10, loginWindow: 15 * MINUTE,
};
const later = (ms: number) => new Date(Date.now() + ms);
const ago = (ms: number) => new Date(Date.now() - ms);

@Injectable()
export class AuthService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(VerificationToken.name) private readonly tokens: Model<VerificationToken>,
    @InjectModel(LoginEvent.name) private readonly logins: Model<LoginEvent>,
    private readonly sessions: SessionsService,
    private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * The account is created when the code is confirmed. Until then the details belong to the
   * verificationId, which only this browser knows, so nobody can claim an address in advance.
   * The answer is the same when the address already has an account.
   */
  async register(input: RegisterDto) {
    assertStrongPassword(input.password, input);
    const passwordHash = await hashPassword(input.password);
    const verificationId = randomToken();
    const code = randomCode();

    const recent = await this.tokens.countDocuments({ email: input.email, kind: 'register', createdAt: { $gt: ago(60 * MINUTE) } });
    if (recent >= LIMITS.registrationsPerHour) return { verificationId };

    const existing = await this.users.findOne({ email: input.email });
    const codeExpiresAt = later(LIMITS.codeLife);
    await this.connection.transaction(async (session) => {
      await this.tokens.create(
        [{
          kind: 'register', keyHash: sha256(verificationId), email: input.email, lastSentAt: new Date(),
          codeHash: existing ? null : this.codeHash(verificationId, code), codeExpiresAt,
          pending: existing ? null : { firstName: input.firstName, lastName: input.lastName ?? '', passwordHash },
          expiresAt: later(LIMITS.registrationLife),
        }],
        { session },
      );
      const payload: MailMessage = existing
        ? { template: 'already-registered', to: existing.email, name: existing.firstName, loginUrl: this.web('/login'), resetUrl: this.web('/forgot-password') }
        : { template: 'verify-email', to: input.email, name: input.firstName, code };
      await this.jobs.add({ type: 'email', payload, ...(existing ? {} : { giveUpAt: codeExpiresAt }) }, session);
    });
    return { verificationId };
  }

  async resendCode(verificationId: string) {
    const code = randomCode();
    const codeExpiresAt = later(LIMITS.codeLife);
    await this.connection.transaction(async (session) => {
      const token = await this.tokens.findOneAndUpdate(
        {
          keyHash: sha256(verificationId), kind: 'register', pending: { $ne: null }, expiresAt: { $gt: new Date() },
          lastSentAt: { $lt: ago(LIMITS.resendWait) }, sent: { $lt: LIMITS.codesPerRegistration },
        },
        { $set: { codeHash: this.codeHash(verificationId, code), codeExpiresAt, attempts: 0, lastSentAt: new Date() }, $inc: { sent: 1 } },
        { session },
      );
      // Too early, too often or unknown: the same answer, so it tells nothing about the address.
      if (!token?.pending) return;
      const payload: MailMessage = { template: 'verify-email', to: token.email, name: token.pending.firstName, code };
      await this.jobs.add({ type: 'email', payload, giveUpAt: codeExpiresAt }, session);
    });
  }

  async verifyEmail({ verificationId, code }: VerifyEmailDto) {
    const wrong = () => new AppError(400, 'CODE_INVALID', 'Check the code.', [{ path: 'code', message: 'This code is wrong or too old' }]);
    // Counted before comparing, so parallel guesses cannot pass the limit.
    const token = await this.tokens.findOneAndUpdate(
      { keyHash: sha256(verificationId), kind: 'register', attempts: { $lt: LIMITS.codeAttempts }, codeExpiresAt: { $gt: new Date() } },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    if (!token?.pending || !token.codeHash || !sameHash(token.codeHash, this.codeHash(verificationId, code))) throw wrong();
    const { pending, email, codeHash } = token;

    try {
      await this.connection.transaction(async (session) => {
        const used = await this.tokens.deleteOne({ _id: token._id, codeHash }, { session });
        if (!used.deletedCount) throw wrong();
        await this.users.create([{ email, ...pending, emailVerifiedAt: new Date() }], { session });
      });
    } catch (error) {
      if ((error as { code?: unknown }).code === 11000) throw wrong();
      throw error;
    }
  }

  async login({ email, password, remember = false }: LoginDto, device: Device) {
    const user = await this.users.findOne({ email }).select('+passwordHash');
    // Written as failed first, then counted: many attempts at once cannot pass the limit.
    const attempt = await this.logins.create({ email, userId: user?._id ?? null, result: 'failed', ...device });
    const failed = { email, result: 'failed' as const, cleared: false, createdAt: { $gt: ago(LIMITS.loginWindow) } };
    if ((await this.logins.countDocuments(failed)) > LIMITS.failedLogins) {
      await this.logins.updateOne({ _id: attempt._id }, { $set: { result: 'blocked' } });
      const oldest = await this.logins.findOne(failed).sort({ createdAt: 1 });
      const wait = Math.max(1, Math.ceil(((oldest?.createdAt.getTime() ?? Date.now()) + LIMITS.loginWindow - Date.now()) / 1000));
      throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes or set a new password.', undefined, wait);
    }
    if (!(await passwordMatches(password, user?.passwordHash)) || !user) {
      throw new AppError(401, 'WRONG_LOGIN', 'Email or password is incorrect.');
    }
    await this.logins.updateOne({ _id: attempt._id }, { $set: { result: 'success' } });
    await this.clearFailures(email);
    return this.sessions.start(user._id, remember, device);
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
      const payload: MailMessage | null = user && { template: 'reset-password', to: email, name: user.firstName, url: this.web(`/reset-password?token=${token}`) };
      await this.jobs.add({ type: payload ? 'email' : 'nothing', payload, giveUpAt: usableUntil }, session);
    });
  }

  async resetPassword({ token, password }: ResetPasswordDto) {
    const invalid = () => new AppError(400, 'LINK_INVALID', 'This link is old or already used. Ask for a new one.');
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
      await this.jobs.add({ type: 'email', payload: this.changedMail(user) }, session);
    });
    await this.clearFailures(user.email);
  }

  async changePassword(userId: string, sessionId: string, { currentPassword, password }: ChangePasswordDto) {
    const user = await this.users.findById(userId).select('+passwordHash').orFail();
    if (!(await passwordMatches(currentPassword, user.passwordHash))) {
      throw new AppError(400, 'WRONG_PASSWORD', 'Check your current password.', [{ path: 'currentPassword', message: 'This password is not correct' }]);
    }
    assertStrongPassword(password, user);
    const passwordHash = await hashPassword(password);
    await this.connection.transaction(async (session) => {
      await this.users.updateOne({ _id: user._id }, { $set: { passwordHash } }, { session });
      await this.sessions.revokeAll(user._id, { except: sessionId, transaction: session });
      await this.tokens.updateMany({ email: user.email, kind: 'reset' }, { $set: { attempts: 1 } }, { session });
      await this.jobs.add({ type: 'email', payload: this.changedMail(user) }, session);
    });
  }

  async profile(userId: string) {
    return view(await this.users.findById(userId).orFail());
  }

  async updateProfile(userId: string, changes: UpdateProfileDto) {
    return view(await this.users.findByIdAndUpdate(userId, { $set: changes }, { returnDocument: 'after' }).orFail());
  }

  async loginHistory(userId: string) {
    const events = await this.logins.find({ userId: new Types.ObjectId(userId) }).sort({ createdAt: -1 }).limit(20);
    return events.map((e) => ({ id: e._id.toHexString(), at: e.createdAt, result: e.result, ip: e.ip, userAgent: e.userAgent }));
  }

  private clearFailures(email: string) {
    return this.logins.updateMany({ email, result: 'failed', cleared: false }, { $set: { cleared: true } });
  }

  private changedMail(user: UserDocument): MailMessage {
    return { template: 'password-changed', to: user.email, name: user.firstName, resetUrl: this.web('/forgot-password') };
  }

  private codeHash(verificationId: string, code: string) {
    return keyedHash(`${verificationId}:${code}`, this.env.tokenPepper);
  }

  private web(path: string) {
    return this.env.webOrigin + path;
  }
}

const view = (user: UserDocument) => ({ id: user._id.toHexString(), email: user.email, firstName: user.firstName, lastName: user.lastName });
