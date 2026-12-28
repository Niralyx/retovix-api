import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { BaseRecord, collection } from '../../../database/base.schema';
import { Address } from '../../../database/tenant.schemas';
import type { Vertical } from '../business/business-types';

export const TENANT_STATUSES = ['provisioning', 'provisioning_failed', 'active', 'suspended', 'archived'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

@Schema({ _id: false })
export class TenantSuspension {
  @Prop({ type: Date, required: true }) at: Date;
  @Prop({ type: String, required: true }) byName: string;
  @Prop({ type: String, required: true }) reason: string;
}

/** One customer company. In the platform database; its own data is in `dbName`. */
/** How the shop prints. Here and not in its own database, because everyone who opens the shop needs it. */
@Schema({ _id: false })
export class ReceiptSettings {
  /** Width of the paper in millimetres. */
  @Prop({ type: Number, required: true, enum: [58, 80] }) paper: number;
  /** Below the bill. Empty: nothing. */
  @Prop({ type: String, default: '' }) lastLine: string;
}

@Schema(collection('tenants'))
export class Tenant extends BaseRecord {
  /** Short number for people and support. */
  @Prop({ type: String, required: true }) orgNumber: string;
  @Prop({ type: String, required: true }) slug: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true, enum: TENANT_STATUSES }) status: TenantStatus;
  /** Finished setup steps, see PROVISIONING_STEPS. */
  @Prop({ type: Number, required: true }) setupStep: number;
  @Prop({ type: String, required: true }) clusterKey: string;
  @Prop({ type: String, required: true }) dbName: string;
  @Prop({ type: String, required: true }) ownerUserId: string;
  /** Idempotency-Key of the request, so clicking twice creates one business. */
  @Prop({ type: String, required: true }) requestKey: string;

  @Prop({ type: String, required: true }) vertical: Vertical;
  @Prop({ type: String, required: true }) businessType: string;
  @Prop({ type: String, required: true }) phone: string;
  @Prop({ type: Address, required: true }) address: Address;
  @Prop({ type: String, default: '' }) gstin: string;
  @Prop({ type: String, required: true }) currency: string;
  @Prop({ type: String, required: true }) timezone: string;
  @Prop({ type: String, required: true }) inventoryStartDate: string;
  @Prop({ type: String, default: 'en' }) language: string;
  @Prop({ type: Number, default: 4 }) fiscalYearStartMonth: number;
  @Prop({ type: Number, default: 1 }) branchesCount: number;
  @Prop({ type: Boolean, default: false }) onboardingCompleted: boolean;
  @Prop({ type: Number, default: 1 }) onboardingStep: number;
  /** Missing until it was chosen: see receiptOf(). */
  @Prop({ type: ReceiptSettings }) receipt?: ReceiptSettings;
  /** Only while the status is `suspended`. */
  @Prop({ type: TenantSuspension, default: null }) suspension?: TenantSuspension | null;
}
export type TenantDocument = HydratedDocument<Tenant>;
export const receiptOf = ({ receipt }: Pick<Tenant, 'receipt'>) => ({ paper: receipt?.paper ?? 80, lastLine: receipt?.lastLine ?? 'Thank you. Please visit again.' });
export const TenantSchema = SchemaFactory.createForClass(Tenant);
TenantSchema.index({ slug: 1 }, { unique: true });
TenantSchema.index({ orgNumber: 1 }, { unique: true });
TenantSchema.index({ dbName: 1 }, { unique: true });
TenantSchema.index({ ownerUserId: 1, requestKey: 1 }, { unique: true });

@Schema(collection('memberships'))
export class Membership extends BaseRecord {
  @Prop({ type: String, required: true }) userId: string;
  @Prop({ type: String, required: true }) tenantId: string;
  /** One of ROLE_CODES. */
  @Prop({ type: String, required: true }) role: string;
  /** The stores this person may use. Null or missing: all. */
  @Prop({ type: [String], default: null }) branchIds?: string[] | null;
  @Prop({ type: Boolean, default: false }) isDefault: boolean;
}
export const MembershipSchema = SchemaFactory.createForClass(Membership);
MembershipSchema.index({ userId: 1, tenantId: 1 }, { unique: true });
MembershipSchema.index({ tenantId: 1 });
