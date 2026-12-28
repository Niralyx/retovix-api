import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { CUSTOMER_MODELS } from '../modules/customers/customers.schemas';
import { IMPORT_MODELS } from '../modules/imports/imports.schemas';
import { ITEM_MODELS } from '../modules/items/items.schemas';
import { ACCOUNT_MODELS } from '../modules/accounts/accounts.schemas';
import { MONEY_TRANSFER_MODELS } from '../modules/money-transfers/money-transfers.schemas';
import { MONEY_RECORD_MODELS } from '../modules/money-records/money-records.schemas';
import { REGISTER_MODELS } from '../modules/registers/registers.schemas';
import { SALE_MODELS } from '../modules/sales/sales.schemas';
import { STOCK_MODELS } from '../modules/stock/stock.schemas';
import { Address } from './address.schema';
import { BaseRecord, collection } from './base.schema';

export { Address };

/**
 * Collections inside each tenant's own database. They need no tenantId: the database is the boundary.
 * Here is what business setup fills. Items, stock and sales add theirs from their modules.
 * Raise the version when a collection or an index is added: older databases get it when they are opened.
 */
export const TENANT_SCHEMA_VERSION = 9;

@Schema(collection('tenant_meta'))
export class TenantMeta extends BaseRecord {
  /** `_id` is the id of the tenant that owns this database. */
  @Prop({ type: Number, required: true }) schemaVersion: number;
}

@Schema({ _id: false })
export class DefaultTax {
  @Prop({ type: Boolean, required: true }) enabled: boolean;
  /** The tax rate it came from. Name and rate are copies, changed together with it. */
  @Prop({ type: String, default: '' }) taxRateId: string;
  @Prop({ type: String, default: '' }) name: string;
  /** Hundredths of a percent: 1800 is 18%. */
  @Prop({ type: Number, required: true }) rateBps: number;
  @Prop({ type: Boolean, required: true }) inclusive: boolean;
}

/** Of a business with a GSTIN, which is `taxNumber` of the settings. */
@Schema({ _id: false })
export class GstRegistration {
  @Prop({ type: String, default: 'regular' }) registrationType: string;
  @Prop({ type: String, default: '' }) tradeName: string;
  /** YYYY-MM-DD, or empty. */
  @Prop({ type: String, default: '' }) registeredOn: string;
}

/** Progress of the first setup, and what was entered for modules that are not built. */
@Schema({ _id: false })
export class Onboarding {
  /** Names of the finished steps, see SETUP_STEPS. */
  @Prop({ type: [String], default: [] }) steps: string[];
  /** Numbers of the first version of the setup, which had other steps. Only read. */
  @Prop({ type: [Number], default: [] }) completedSteps: number[];
  @Prop({ type: Object }) catalog?: object;
  @Prop({ type: Object }) emailSender?: object;
}

@Schema(collection('settings'))
export class Settings extends BaseRecord {
  @Prop({ type: String, required: true }) businessName: string;
  @Prop({ type: String, default: '' }) legalName: string;
  @Prop({ type: String, default: '' }) email: string;
  @Prop({ type: String, required: true }) phone: string;
  @Prop({ type: String, default: '' }) website: string;
  @Prop({ type: Address, required: true }) address: Address;
  @Prop({ type: String, default: '' }) taxNumber: string;
  @Prop({ type: String, required: true }) currency: string;
  @Prop({ type: String, required: true }) timezone: string;
  @Prop({ type: String, required: true }) language: string;
  /** One of DATE_FORMATS. */
  @Prop({ type: String, default: 'dd MMM yyyy' }) dateFormat: string;
  /** 4 = April */
  @Prop({ type: Number, required: true }) fiscalYearStartMonth: number;
  /** YYYY-MM-DD */
  @Prop({ type: String, required: true }) inventoryStartDate: string;
  @Prop({ type: GstRegistration, default: () => ({}) }) gst: GstRegistration;
  /** Missing until a default tax was chosen. */
  @Prop({ type: DefaultTax }) tax?: DefaultTax;
  /** Bills end in a whole rupee or dollar. Missing: see roundsTotal(). */
  @Prop({ type: Boolean }) roundTotal?: boolean;
  /** The most that people without `sale.discount` may give, in hundredths of a percent. Null or missing: no limit. */
  @Prop({ type: Number }) discountLimitBps?: number | null;
  @Prop({ type: Onboarding, default: () => ({}) }) onboarding: Onboarding;
}

/** Apart from the settings, which are read often. `_id` is the id of the tenant: there is one logo. */
@Schema(collection('logos'))
export class Logo extends BaseRecord {
  @Prop({ type: String, required: true }) mimeType: string;
  @Prop({ type: Buffer, required: true }) content: Buffer;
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

/** Names for bills and lists. What a person may do is in their membership, in the platform database. */
@Schema(collection('staff'))
export class Staff extends BaseRecord {
  @Prop({ type: String, required: true }) userId: string;
  @Prop({ type: String, required: true }) name: string;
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
  @Prop({ type: Boolean, default: true }) active: boolean;
}

const define = <T>(type: new () => T, unique?: string) => {
  const schema = SchemaFactory.createForClass(type);
  if (unique) schema.index({ [unique]: 1 }, { unique: true });
  return { name: type.name, schema };
};

export const TENANT_MODELS = [
  define(TenantMeta), define(Settings), define(Logo), define(Branch, 'code'), define(Role, 'code'),
  define(Staff, 'userId'), define(Unit, 'code'), define(TaxRate, 'code'),
  ...ITEM_MODELS, ...IMPORT_MODELS, ...STOCK_MODELS, ...REGISTER_MODELS, ...SALE_MODELS, ...CUSTOMER_MODELS, ...ACCOUNT_MODELS, ...MONEY_RECORD_MODELS, ...MONEY_TRANSFER_MODELS,
];
