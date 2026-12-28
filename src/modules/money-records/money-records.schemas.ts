import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

export const RECORD_TYPES = ['expense', 'income'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export const RECORD_STATUSES = ['pending', 'approved', 'reversed'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** Rent and wages, or commission and interest. */
@Schema(collection('money_categories'))
export class MoneyCategory extends BaseRecord {
  @Prop({ type: String, required: true, enum: RECORD_TYPES }) type: RecordType;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) description: string;
  @Prop({ type: Boolean, default: true }) active: boolean;
  /** Paying for goods to sell. It lowers the profit when they are sold, not now. There is one, for expenses, and it stays. */
  @Prop({ type: Boolean, default: false }) stock: boolean;
  /** Paying the GST of bills. It was never money of the shop, so it is no cost. There is one, for expenses, and it stays. */
  @Prop({ type: Boolean, default: false }) tax: boolean;
}

@Schema({ _id: false })
export class RecordReversal {
  @Prop({ type: Date, required: true }) at: Date;
  /** Business day, YYYY-MM-DD */
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: String, default: '' }) byName: string;
  @Prop({ type: String, required: true }) reason: string;
}

/** Money that was paid or received for something other than a bill. Once approved it never changes; a mistake is reversed. */
@Schema(collection('money_records'))
export class MoneyRecord extends BaseRecord {
  @Prop({ type: String, required: true, enum: RECORD_TYPES }) type: RecordType;
  @Prop({ type: String, required: true }) number: string;
  @Prop({ type: String, required: true }) requestKey: string;
  /** Business day, YYYY-MM-DD */
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) note: string;
  @Prop({ type: String, required: true }) categoryId: string;
  @Prop({ type: Number, required: true }) amountMinor: number;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) accountId: string;
  /** Cash of a register: it left or entered the drawer when this was saved. */
  @Prop({ type: String }) sessionId?: string;
  @Prop({ type: String, default: '' }) registerName: string;
  /** Only approved ones are in the book. A reversed one is there twice, the second time the other way round. */
  @Prop({ type: String, required: true, enum: RECORD_STATUSES }) status: RecordStatus;
  @Prop({ type: String, required: true }) createdById: string;
  @Prop({ type: String, default: '' }) createdByName: string;
  @Prop({ type: Date, default: null }) approvedAt: Date | null;
  @Prop({ type: String, default: '' }) approvedByName: string;
  @Prop({ type: RecordReversal, default: null }) reversed: RecordReversal | null;
}

const categories = SchemaFactory.createForClass(MoneyCategory);
categories.index({ type: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
const records = SchemaFactory.createForClass(MoneyRecord);
records.index({ requestKey: 1 }, { unique: true });
records.index({ type: 1, number: 1 }, { unique: true });
records.index({ type: 1, date: 1 });
records.index({ accountId: 1, date: 1 });
records.index({ categoryId: 1 });

export const MONEY_RECORD_MODELS = [{ name: MoneyCategory.name, schema: categories }, { name: MoneyRecord.name, schema: records }];
