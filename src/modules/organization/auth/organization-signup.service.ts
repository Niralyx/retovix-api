import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { keyedHash, randomCode, randomToken, sameHash, sha256 } from '../../../common/utils/crypto';
import { ENV, type Env } from '../../../config/env';
import { MailService } from '../../mail/mail.service';
import { User } from '../account/organization-user.schema';
import { toUserView } from '../account/organization-account.service';
import type { SignupDto, VerificationView, VerifyEmailDto } from './organization-auth.dto';
import { VerificationToken } from './organization-auth.schemas';
import { ago, later, LIMITS, MINUTE, secondsUntil } from './organization-auth.limits';
import { assertStrongPassword, hashPassword } from './organization-password';

@Injectable()
export class OrganizationSignupService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(VerificationToken.name) private readonly tokens: Model<VerificationToken>,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * The account is created when the code is confirmed. Until then the details belong to the
   * verificationId, which only this browser knows, so nobody can claim an address in advance.
   */
  async signUp(input: SignupDto): Promise<VerificationView> {
    const { email, name, phone, password, industry, state, plan = 'professional', billing = 'yearly' } = input;
    if (await this.users.exists({ email })) throw AppError.onField('EMAIL_EXISTS', 'email');
    assertStrongPassword(password, input);
    const recent = await this.tokens.countDocuments({ email, kind: 'register', createdAt: { $gt: ago(60 * MINUTE) } });
    if (recent >= LIMITS.registrationsPerHour) throw AppError.onField('TOO_MANY_CODES', 'email');

    const passwordHash = await hashPassword(password);
    const verificationId = randomToken();
    const code = randomCode();
    const codeExpiresAt = later(LIMITS.codeLife);
    await this.connection.transaction(async (session) => {
      await this.tokens.create(
        [{
          kind: 'register', keyHash: sha256(verificationId), email, lastSentAt: new Date(),
          codeHash: this.codeHash(verificationId, code), codeExpiresAt,
          pending: { name, phone, passwordHash, termsAcceptedAt: new Date(), signup: { industry, state, plan, billing } },
          expiresAt: later(LIMITS.registrationLife),
        }],
        { session },
      );
      await this.mail.queue({ template: 'verify-email', to: email, name, code }, { session, giveUpAt: codeExpiresAt });
    });
    return view(verificationId, email);
  }

  async resendCode(verificationId: string): Promise<VerificationView> {
    const code = randomCode();
    const codeExpiresAt = later(LIMITS.codeLife);
    const key = { keyHash: sha256(verificationId), kind: 'register' as const, expiresAt: { $gt: new Date() } };
    const email = await this.connection.transaction(async (session) => {
      const token = await this.tokens.findOneAndUpdate(
        { ...key, lastSentAt: { $lt: ago(LIMITS.resendWait) }, sent: { $lt: LIMITS.codesPerRegistration } },
        { $set: { codeHash: this.codeHash(verificationId, code), codeExpiresAt, attempts: 0, lastSentAt: new Date() }, $inc: { sent: 1 } },
        { session },
      );
      if (!token?.pending) return null;
      await this.mail.queue({ template: 'verify-email', to: token.email, name: token.pending.name, code }, { session, giveUpAt: codeExpiresAt });
      return token.email;
    });
    if (email) return view(verificationId, email);

    const token = await this.tokens.findOne(key);
    if (!token) throw new AppError('VERIFICATION_ENDED');
    if (token.sent >= LIMITS.codesPerRegistration) throw new AppError('TOO_MANY_CODES');
    throw new AppError('RESEND_TOO_SOON', { retryAfterSeconds: secondsUntil(token.lastSentAt.getTime() + LIMITS.resendWait) });
  }

  async verifyEmail({ verificationId, code }: VerifyEmailDto) {
    const key = { keyHash: sha256(verificationId), kind: 'register' as const, expiresAt: { $gt: new Date() } };
    // Counted before comparing, so parallel guesses cannot pass the limit.
    const token = await this.tokens.findOneAndUpdate(
      { ...key, attempts: { $lt: LIMITS.codeAttempts }, codeExpiresAt: { $gt: new Date() } },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    if (!token) {
      const unusable = await this.tokens.findOne(key);
      if (!unusable) throw new AppError('VERIFICATION_ENDED');
      throw AppError.onField(unusable.attempts >= LIMITS.codeAttempts ? 'CODE_LOCKED' : 'CODE_EXPIRED', 'code');
    }
    const { pending, email, codeHash } = token;
    if (!pending || !codeHash || !sameHash(codeHash, this.codeHash(verificationId, code))) throw AppError.onField('CODE_INVALID', 'code');

    try {
      return await this.connection.transaction(async (session) => {
        const used = await this.tokens.deleteOne({ _id: token._id, codeHash }, { session });
        if (!used.deletedCount) throw new AppError('VERIFICATION_ENDED');
        const [user] = await this.users.create([{ email, ...pending, emailVerifiedAt: new Date() }], { session });
        if (!user) throw new Error('User was not created');
        return toUserView(user);
      });
    } catch (error) {
      // Another sign-up with this address was confirmed first.
      if ((error as { code?: unknown }).code === 11000) throw new AppError('EMAIL_EXISTS');
      throw error;
    }
  }

  private codeHash(verificationId: string, code: string) {
    return keyedHash(`${verificationId}:${code}`, this.env.tokenPepper);
  }
}

const view = (verificationId: string, email: string): VerificationView => ({
  verificationId, email, codeExpiresInSeconds: LIMITS.codeLife / 1000, resendAfterSeconds: LIMITS.resendWait / 1000,
});
