import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { BaseRecord, collection } from '../../../database/base.schema';
import type { SignupChoices } from '../account/organization-user.schema';

@Schema(collection('sessions'))
export class Session extends BaseRecord {
  @Prop({ type: String, required: true }) userId: string;
  @Prop({ type: String, required: true }) tokenHash: string;
  /** Newest last. Using one of these again means the token was copied. */
  @Prop({ type: [String], default: [] }) usedHashes: string[];
  @Prop({ type: Date, required: true }) rotatedAt: Date;
  @Prop({ type: Boolean, required: true }) remember: boolean;
  @Prop({ type: Date, required: true }) expiresAt: Date;
  @Prop({ type: Date, default: null }) revokedAt: Date | null;
  @Prop({ type: String, default: '' }) ip: string;
  @Prop({ type: String, default: '' }) userAgent: string;
}
export type SessionDocument = HydratedDocument<Session>;
export const SessionSchema = SchemaFactory.createForClass(Session);
SessionSchema.index({ userId: 1 });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export interface PendingUser {
  name: string;
  phone: string;
  passwordHash: string;
  termsAcceptedAt: Date;
  signup: SignupChoices;
}

@Schema(collection('verification_tokens'))
export class VerificationToken extends BaseRecord {
  @Prop({ type: String, required: true, enum: ['register', 'reset'] }) kind: 'register' | 'reset';
  /** Hash of the id the browser holds (register) or of the emailed link token (reset). */
  @Prop({ type: String, required: true }) keyHash: string;
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, default: null }) userId: string | null;
  @Prop({ type: String, default: null }) codeHash: string | null;
  @Prop({ type: Date, required: true }) codeExpiresAt: Date;
  @Prop({ type: Object, default: null }) pending: PendingUser | null;
  @Prop({ type: Number, default: 0 }) attempts: number;
  @Prop({ type: Number, default: 1 }) sent: number;
  @Prop({ type: Date, required: true }) lastSentAt: Date;
  @Prop({ type: Date, required: true }) expiresAt: Date;
}
export const VerificationTokenSchema = SchemaFactory.createForClass(VerificationToken);
VerificationTokenSchema.index({ keyHash: 1 }, { unique: true });
VerificationTokenSchema.index({ email: 1, kind: 1, createdAt: 1 });
VerificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

@Schema(collection('login_events'))
export class LoginEvent extends BaseRecord {
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, default: null }) userId: string | null;
  @Prop({ type: String, required: true, enum: ['failed', 'success', 'blocked'] }) result: 'failed' | 'success' | 'blocked';
  /** A failure that no longer counts, because the person signed in or reset the password. */
  @Prop({ type: Boolean, default: false }) cleared: boolean;
  @Prop({ type: String, default: '' }) ip: string;
  @Prop({ type: String, default: '' }) userAgent: string;
}
export const LoginEventSchema = SchemaFactory.createForClass(LoginEvent);
LoginEventSchema.index({ userId: 1, createdAt: -1 });
LoginEventSchema.index({ email: 1, createdAt: -1 });
LoginEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
