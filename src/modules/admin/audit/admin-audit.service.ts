import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { type AuditAction, PlatformAuditLog } from '../admin.schemas';
import type { AuditPageView, AuditQueryDto } from './admin-audit.dto';

const PAGE = 25;
const SAME_VIEW = 10 * 60_000;

/** Who does it. */
export interface Actor {
  id: string | null;
  name: string;
  ip: string;
}
interface Entry {
  action: AuditAction;
  tenant?: { _id: string; name: string };
  details?: string;
  reason?: string;
}

@Injectable()
export class AdminAuditService {
  constructor(@InjectModel(PlatformAuditLog.name) private readonly logs: Model<PlatformAuditLog>) {}

  /** Pass the transaction, so that no change is saved without its record. */
  async write({ id, name, ip }: Actor, { action, tenant, details = '', reason = '' }: Entry, session?: ClientSession) {
    await this.logs.create([{ adminId: id, adminName: name, action, tenantId: tenant?._id ?? null, tenantName: tenant?.name ?? '', details, reason, ip }], { session });
  }

  /** Looking again at the same thing within ten minutes is one view. */
  async viewed(actor: Actor, entry: Entry) {
    const { action, tenant, details = '' } = entry;
    const known = await this.logs.exists({ adminId: actor.id, action, tenantId: tenant?._id ?? null, details, createdAt: { $gt: new Date(Date.now() - SAME_VIEW) } });
    if (!known) await this.write(actor, entry);
  }

  async list({ shopId, page }: AuditQueryDto): Promise<AuditPageView> {
    const filter = shopId ? { tenantId: shopId } : {};
    const [total, found] = await Promise.all([this.logs.countDocuments(filter), this.logs.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
    return {
      total, page, pageSize: PAGE,
      items: found.map(({ _id, createdAt, adminName, action, tenantId, tenantName, details, reason, ip }) => ({ id: _id, at: createdAt.toISOString(), admin: adminName, action, shopId: tenantId, shop: tenantName, details, reason, ip })),
    };
  }
}
