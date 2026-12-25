import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { assertStrongPassword, hashPassword } from '../../organization/auth/organization-password';
import { PlatformAdmin } from '../admin.schemas';
import { AdminAuditService } from '../audit/admin-audit.service';
import { AdminSessionService } from './admin-session.service';

const SERVER = { id: null, name: 'Server command', ip: '' };

/** Only for the command on the server: who can run it owns the platform anyway. */
@Injectable()
export class AdminAccountsService {
  constructor(@InjectModel(PlatformAdmin.name) private readonly admins: Model<PlatformAdmin>, private readonly sessions: AdminSessionService, private readonly audit: AdminAuditService) {}

  /** A new account, or a new password for a known one. The authenticator app is set up again at the next sign-in. */
  async save(email: string, name: string, password: string) {
    assertStrongPassword(password, { email, name });
    const passwordHash = await hashPassword(password);
    const admin = await this.admins.findOneAndUpdate({ email }, { $set: { name, passwordHash, totpSecret: null, totpLastStep: 0 } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).orFail();
    await this.sessions.endAll(admin._id);
    await this.audit.write(SERVER, { action: 'admin_saved', details: `${name} (${email})` });
  }

  /** False: there is no such account. */
  async remove(email: string) {
    const admin = await this.admins.findOneAndDelete({ email });
    if (!admin) return false;
    await this.sessions.endAll(admin._id);
    await this.audit.write(SERVER, { action: 'admin_removed', details: `${admin.name} (${email})` });
    return true;
  }

  async list() {
    return (await this.admins.find().sort({ email: 1 }).lean()).map(({ name, email }) => ({ name, email }));
  }
}
