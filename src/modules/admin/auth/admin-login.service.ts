import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { Device } from '../../../common/auth/rotating-session';
import { AppError } from '../../../common/errors/app-error';
import { open, randomToken, seal, sha256 } from '../../../common/utils/crypto';
import { matchingStep, newTotpSecret, totpUri } from '../../../common/utils/totp';
import { ENV, type Env } from '../../../config/env';
import { ago, later, LIMITS, MINUTE, secondsUntil } from '../../organization/auth/organization-auth.limits';
import { passwordMatches } from '../../organization/auth/organization-password';
import { AdminLogin, PlatformAdmin } from '../admin.schemas';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AdminCodeDto, AdminLoginDto, AdminLoginStepView } from './admin-auth.dto';
import { AdminSessionService } from './admin-session.service';

const CODE_LIFE = 10 * MINUTE;
const CODE_ATTEMPTS = 5;
const ISSUER = 'Retovix Owner Console';
const sealedFor = (adminId: string) => `admin:${adminId}:totp`;

/** Two steps: the password, then a code of the authenticator app. Nobody gets in with one of them. */
@Injectable()
export class AdminLoginService {
  constructor(
    @InjectModel(PlatformAdmin.name) private readonly admins: Model<PlatformAdmin>,
    @InjectModel(AdminLogin.name) private readonly logins: Model<AdminLogin>,
    private readonly sessions: AdminSessionService,
    private readonly audit: AdminAuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async password({ email, password }: AdminLoginDto, device: Device): Promise<AdminLoginStepView> {
    const admin = await this.admins.findOne({ email }).select('+passwordHash +totpSecret').lean();
    // Written as failed first, then counted: many attempts at once cannot pass the limit.
    const attempt = await this.logins.create({ email, adminId: admin?._id ?? null, result: 'failed', ...device });
    const failed = { email, result: 'failed' as const, cleared: false, createdAt: { $gt: ago(LIMITS.loginWindow) } };
    if ((await this.logins.countDocuments(failed)) > LIMITS.failedLogins) {
      await this.logins.updateOne({ _id: attempt._id }, { $set: { result: 'blocked' } });
      const oldest = await this.logins.findOne(failed).sort({ createdAt: 1 }).lean();
      throw new AppError('SIGN_IN_LOCKED', { retryAfterSeconds: secondsUntil((oldest?.createdAt.getTime() ?? Date.now()) + LIMITS.loginWindow) });
    }
    if (!(await passwordMatches(password, admin?.passwordHash)) || !admin) throw new AppError('WRONG_LOGIN');

    const loginToken = randomToken();
    const secret = admin.totpSecret ? null : newTotpSecret();
    await this.logins.updateOne({ _id: attempt._id }, {
      $set: { result: 'waiting', keyHash: sha256(loginToken), usableUntil: later(CODE_LIFE), newTotpSecret: secret && seal(secret, this.env.encryptionKey, sealedFor(admin._id)) },
    });
    return { loginToken, setup: secret ? { secret, uri: totpUri(secret, email, ISSUER) } : null };
  }

  async code({ loginToken, code }: AdminCodeDto, device: Device) {
    const waiting = { keyHash: sha256(loginToken), result: 'waiting' as const, usableUntil: { $gt: new Date() } };
    const login = await this.logins.findOneAndUpdate({ ...waiting, attempts: { $lt: CODE_ATTEMPTS } }, { $inc: { attempts: 1 } }, { returnDocument: 'after' }).lean();
    const admin = login && (await this.admins.findById(login.adminId).select('+totpSecret').lean());
    // Someone finished the first sign-in elsewhere: the key shown here is worth nothing any more.
    if (!admin || Boolean(login.newTotpSecret) === Boolean(admin.totpSecret)) throw new AppError('SIGN_IN_EXPIRED');

    const sealed = login.newTotpSecret ?? admin.totpSecret ?? '';
    const step = matchingStep(open<string>(sealed, this.env.encryptionKey, sealedFor(admin._id)), code);
    const { matchedCount } = step === null ? { matchedCount: 0 } : await this.admins.updateOne(
      { _id: admin._id, totpSecret: admin.totpSecret, totpLastStep: { $lt: step } }, { $set: { totpSecret: sealed, totpLastStep: step } },
    );
    if (!matchedCount) {
      // Counts like a wrong password, so that codes cannot be guessed with one login after the other.
      await this.logins.create({ email: admin.email, adminId: admin._id, result: 'failed', ...device });
      throw AppError.onField('CODE_INVALID', 'code');
    }
    const used = await this.logins.updateOne(waiting, { $set: { result: 'success' } });
    if (!used.modifiedCount) throw new AppError('SIGN_IN_EXPIRED');
    await this.logins.updateMany({ email: admin.email, result: 'failed', cleared: false }, { $set: { cleared: true } });
    await this.audit.write({ id: admin._id, name: admin.name, ip: device.ip }, { action: 'signed_in', details: login.newTotpSecret ? 'Set up an authenticator app' : '' });
    return this.sessions.start(admin._id, device);
  }
}
