import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from './base.schema';

/**
 * Collections inside each tenant's own database. They need no tenantId: the database is the boundary.
 * Only what business setup fills. Catalogue, stock and sales add theirs with their modules.
 */
export const TENANT_SCHEMA_VERSION = 1;

@Schema(collection('tenant_meta'))
export class TenantMeta extends BaseRecord {
  /** `_id` is the id of the tenant that owns this database. */
  @Prop({ type: Number, required: true }) schemaVersion: number;
}

@Schema({ _id: false })
export class Address {
  @Prop({ type: String, default: '' }) street: string;
  @Prop({ type: String, default: '' }) line2: string;
  @Prop({ type: String, default: '' }) city: string;
  @Prop({ type: String, default: '' }) state: string;
  @Prop({ type: String, default: '' }) postalCode: string;
  @Prop({ type: String, default: '' }) country: string;
}

@Schema({ _id: false })
export class DefaultTax {
  @Prop({ type: Boolean, required: true }) enabled: boolean;
  @Prop({ type: String, default: '' }) name: string;
  /** Hundredths of a percent: 1800 is 18%. */
  @Prop({ type: Number, required: true }) rateBps: number;
  @Prop({ type: Boolean, required: true }) inclusive: boolean;
}

/** Progress of the first setup, and what was entered for modules that are not built. */
@Schema({ _id: false })
export class Onboarding {
  @Prop({ type: [Number], default: [] }) completedSteps: number[];
  @Prop({ type: Object }) catalog?: object;
  @Prop({ type: Object }) openingStock?: object;
  @Prop({ type: Object }) emailSender?: object;
  @Prop({ type: Object }) staffInvites?: object;
}

@Schema(collection('settings'))
export class Settings extends BaseRecord {
  @Prop({ type: String, required: true }) businessName: string;
  @Prop({ type: String, default: '' }) legalName: string;
  @Prop({ type: String, default: '' }) email: string;
  @Prop({ type: String, required: true }) phone: string;
  @Prop({ type: Address, required: true }) address: Address;
  @Prop({ type: String, default: '' }) taxNumber: string;
  @Prop({ type: String, required: true }) currency: string;
  @Prop({ type: String, required: true }) timezone: string;
  @Prop({ type: String, required: true }) language: string;
  /** 4 = April */
  @Prop({ type: Number, required: true }) fiscalYearStartMonth: number;
  /** YYYY-MM-DD */
  @Prop({ type: String, required: true }) inventoryStartDate: string;
  /** Missing until step 2 of the first setup. */
  @Prop({ type: DefaultTax }) tax?: DefaultTax;
  @Prop({ type: Onboarding, default: () => ({}) }) onboarding: Onboarding;
}

@Schema(collection('branches'))
export class Branch extends BaseRecord {
  @Prop({ type: String, required: true }) code: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true }) businessType: string;
  @Prop({ type: [String], default: [] }) modules: string[];
  @Prop({ type: String, default: '' }) phone: string;
  @Prop({ type: Address, required: true }) address: Address;
  @Prop({ type: String, default: '' }) taxNumber: string;
  /** HH:mm in the timezone of the business. */
  @Prop({ type: String, default: '09:00' }) openTime: string;
  @Prop({ type: String, default: '21:00' }) closeTime: string;
  @Prop({ type: [String], default: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }) workingDays: string[];
  @Prop({ type: Boolean, default: true }) active: boolean;
}

@Schema(collection('roles'))
export class Role extends BaseRecord {
  @Prop({ type: String, required: true }) code: string;
  @Prop({ type: String, required: true }) name: string;
}

@Schema(collection('staff'))
export class Staff extends BaseRecord {
  @Prop({ type: String, required: true }) userId: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: [String], required: true }) roles: string[];
  @Prop({ type: Boolean, default: false }) allBranches: boolean;
  @Prop({ type: [String], default: [] }) branchIds: string[];
  @Prop({ type: Boolean, default: true }) active: boolean;
}

@Schema(collection('units'))
export class Unit extends BaseRecord {
  @Prop({ type: String, required: true }) code: string;
  @Prop({ type: String, required: true }) name: string;
  /** Digits after the point that may be sold: 0 for pieces, 3 for kg. */
  @Prop({ type: Number, required: true }) decimals: number;
}

@Schema(collection('tax_rates'))
export class TaxRate extends BaseRecord {
  @Prop({ type: String, required: true }) code: string;
  @Prop({ type: String, required: true }) name: string;
  /** Hundredths of a percent: 1800 is 18%. */
  @Prop({ type: Number, required: true }) rateBps: number;
}

const define = <T>(type: new () => T, unique?: string) => {
  const schema = SchemaFactory.createForClass(type);
  if (unique) schema.index({ [unique]: 1 }, { unique: true });
  return { name: type.name, schema };
};

export const TENANT_MODELS = [
  define(TenantMeta), define(Settings), define(Branch, 'code'), define(Role, 'code'),
  define(Staff, 'userId'), define(Unit, 'code'), define(TaxRate, 'code'),
];
