import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { type HydratedDocument, Types } from 'mongoose';

// Indexes are created by ensureIndexes(), never automatically. See docs/04.
const options = (collection: string) => ({ collection, timestamps: true, autoIndex: false, autoCreate: false, versionKey: false as const });

@Schema(options('users'))
export class User {
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, required: true }) firstName: string;
  @Prop({ type: String, default: '' }) lastName: string;
  @Prop({ type: String, required: true, select: false }) passwordHash: string;
  @Prop({ type: Date, required: true }) emailVerifiedAt: Date;
  createdAt: Date;
}
export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ email: 1 }, { unique: true });

@Schema(options('sessions'))
export class Session {
  @Prop({ type: Types.ObjectId, required: true }) userId: Types.ObjectId;
  @Prop({ type: String, required: true }) tokenHash: string;
  /** Newest last. Using one of these again means the token was copied. */
  @Prop({ type: [String], default: [] }) usedHashes: string[];
  @Prop({ type: Date, required: true }) rotatedAt: Date;
  @Prop({ type: Boolean, required: true }) remember: boolean;
  @Prop({ type: Date, required: true }) expiresAt: Date;
  @Prop({ type: Date, default: null }) revokedAt: Date | null;
  @Prop({ type: String, default: '' }) ip: string;
  @Prop({ type: String, default: '' }) userAgent: string;
  createdAt: Date;
}
export type SessionDocument = HydratedDocument<Session>;
export const SessionSchema = SchemaFactory.createForClass(Session);
SessionSchema.index({ userId: 1 });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export interface PendingUser {
  firstName: string;
  lastName: string;
  passwordHash: string;
}

@Schema(options('verification_tokens'))
export class VerificationToken {
  @Prop({ type: String, required: true, enum: ['register', 'reset'] }) kind: 'register' | 'reset';
  /** Hash of the id the browser holds (register) or of the emailed link token (reset). */
  @Prop({ type: String, required: true }) keyHash: string;
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: Types.ObjectId, default: null }) userId: Types.ObjectId | null;
  @Prop({ type: String, default: null }) codeHash: string | null;
  @Prop({ type: Date, required: true }) codeExpiresAt: Date;
  @Prop({ type: Object, default: null }) pending: PendingUser | null;
  @Prop({ type: Number, default: 0 }) attempts: number;
  @Prop({ type: Number, default: 1 }) sent: number;
  @Prop({ type: Date, required: true }) lastSentAt: Date;
  @Prop({ type: Date, required: true }) expiresAt: Date;
  createdAt: Date;
}
export const VerificationTokenSchema = SchemaFactory.createForClass(VerificationToken);
VerificationTokenSchema.index({ keyHash: 1 }, { unique: true });
VerificationTokenSchema.index({ email: 1, kind: 1, createdAt: 1 });
VerificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

@Schema(options('login_events'))
export class LoginEvent {
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: Types.ObjectId, default: null }) userId: Types.ObjectId | null;
  @Prop({ type: String, required: true, enum: ['failed', 'success', 'blocked'] }) result: 'failed' | 'success' | 'blocked';
  /** A failure that no longer counts, because the person signed in or reset the password. */
  @Prop({ type: Boolean, default: false }) cleared: boolean;
  @Prop({ type: String, default: '' }) ip: string;
  @Prop({ type: String, default: '' }) userAgent: string;
  createdAt: Date;
}
export const LoginEventSchema = SchemaFactory.createForClass(LoginEvent);
LoginEventSchema.index({ userId: 1, createdAt: -1 });
LoginEventSchema.index({ email: 1, createdAt: -1 });
LoginEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

@Schema(options('jobs'))
export class Job {
  @Prop({ type: String, required: true }) type: string;
  /** Encrypted, because emails carry codes and links. Removed when the job ends. */
  @Prop({ type: String }) payload?: string;
  @Prop({ type: String, required: true, enum: ['queued', 'running', 'done', 'failed'] }) status: 'queued' | 'running' | 'done' | 'failed';
  @Prop({ type: Date, required: true }) runAt: Date;
  @Prop({ type: Date, default: null }) giveUpAt: Date | null;
  @Prop({ type: Number, default: 0 }) attempts: number;
  @Prop({ type: String, default: null }) leaseId: string | null;
  @Prop({ type: Date, default: null }) leaseUntil: Date | null;
  @Prop({ type: String }) dedupeKey?: string;
  @Prop({ type: String, default: null }) lastError: string | null;
  @Prop({ type: Date }) deleteAt?: Date;
}
export type JobDocument = HydratedDocument<Job>;
export const JobSchema = SchemaFactory.createForClass(Job);
JobSchema.index({ status: 1, runAt: 1 });
JobSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
JobSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });

export const PLATFORM_MODELS = [
  { name: User.name, schema: UserSchema },
  { name: Session.name, schema: SessionSchema },
  { name: VerificationToken.name, schema: VerificationTokenSchema },
  { name: LoginEvent.name, schema: LoginEventSchema },
  { name: Job.name, schema: JobSchema },
];
