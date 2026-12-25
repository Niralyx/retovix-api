import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { RotatingSession } from '../../common/auth/rotating-session';
import { BaseRecord, collection } from '../../database/base.schema';

/** Someone of our own team. Has nothing to do with the users of the shops. */
@Schema(collection('platform_admins'))
export class PlatformAdmin extends BaseRecord {
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true, select: false }) passwordHash: string;
  /** Key of the authenticator app, encrypted. Null until the first sign-in. */
  @Prop({ type: String, default: null, select: false }) totpSecret: string | null;
  /** Time step of the last code: a code works once. */
  @Prop({ type: Number, default: 0 }) totpLastStep: number;
}
const admins = SchemaFactory.createForClass(PlatformAdmin);
admins.index({ email: 1 }, { unique: true });

@Schema(collection('admin_sessions'))
export class AdminSession extends RotatingSession {
  @Prop({ type: String, required: true }) adminId: string;
}
const sessions = SchemaFactory.createForClass(AdminSession);
sessions.index({ adminId: 1 });
sessions.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type AdminLoginResult = 'failed' | 'blocked' | 'waiting' | 'success';

/** One attempt to sign in. `waiting`: the password was right, the code is still missing. */
@Schema(collection('admin_logins'))
export class AdminLogin extends BaseRecord {
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, default: null }) adminId: string | null;
  @Prop({ type: String, required: true, enum: ['failed', 'blocked', 'waiting', 'success'] }) result: AdminLoginResult;
  /** A failure that no longer counts, because the person signed in. */
  @Prop({ type: Boolean, default: false }) cleared: boolean;
  /** Of the token that the browser holds between password and code. */
  @Prop({ type: String }) keyHash?: string;
  /** First sign-in: the key that the authenticator app gets, encrypted. */
  @Prop({ type: String, default: null }) newTotpSecret: string | null;
  @Prop({ type: Number, default: 0 }) attempts: number;
  @Prop({ type: Date, default: null }) usableUntil: Date | null;
  @Prop({ type: String, default: '' }) ip: string;
  @Prop({ type: String, default: '' }) userAgent: string;
}
const logins = SchemaFactory.createForClass(AdminLogin);
logins.index({ keyHash: 1 }, { unique: true, sparse: true });
logins.index({ email: 1, createdAt: -1 });
logins.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const AUDIT_ACTIONS = ['signed_in', 'admin_saved', 'admin_removed', 'shop_suspended', 'shop_reopened', 'plan_changed', 'sales_viewed', 'release_saved', 'release_published', 'release_deleted'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** What our team did. Never changed or deleted. Names are copies from that moment. */
@Schema(collection('platform_audit_logs'))
export class PlatformAuditLog extends BaseRecord {
  /** Null: a command on the server. */
  @Prop({ type: String, default: null }) adminId: string | null;
  @Prop({ type: String, required: true }) adminName: string;
  @Prop({ type: String, required: true, enum: AUDIT_ACTIONS }) action: AuditAction;
  @Prop({ type: String, default: null }) tenantId: string | null;
  @Prop({ type: String, default: '' }) tenantName: string;
  @Prop({ type: String, default: '' }) details: string;
  @Prop({ type: String, default: '' }) reason: string;
  @Prop({ type: String, default: '' }) ip: string;
}
const audit = SchemaFactory.createForClass(PlatformAuditLog);
audit.index({ createdAt: -1 });
audit.index({ tenantId: 1, createdAt: -1 });

export const ADMIN_MODELS = [{ name: PlatformAdmin.name, schema: admins }, { name: AdminSession.name, schema: sessions }, { name: AdminLogin.name, schema: logins }, { name: PlatformAuditLog.name, schema: audit }];
