import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';
import { RecordReversal } from '../money-records/money-records.schemas';

/** Between two accounts, or money that the owner puts into the business or takes out of it. */
export const TRANSFER_KINDS = ['transfer', 'owner_in', 'owner_out'] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];

/** Money that only changes its place, so it is never income or an expense. It never changes; a mistake is reversed. */
@Schema(collection('money_transfers'))
export class MoneyTransfer extends BaseRecord {
  @Prop({ type: String, required: true }) number: string;
  @Prop({ type: String, required: true }) requestKey: string;
  @Prop({ type: String, required: true, enum: TRANSFER_KINDS }) kind: TransferKind;
  /** Business day, YYYY-MM-DD */
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: Number, required: true }) amountMinor: number;
  /** Null: from the owner. */
  @Prop({ type: String, default: null }) fromId: string | null;
  /** Null: to the owner. */
  @Prop({ type: String, default: null }) toId: string | null;
  /** The register whose drawer gave or got the cash, and on which side. */
  @Prop({ type: String }) sessionId?: string;
  @Prop({ type: String, default: '' }) registerName: string;
  @Prop({ type: String, default: null }) registerSide: 'from' | 'to' | null;
  @Prop({ type: String, default: '' }) note: string;
  @Prop({ type: String, required: true }) createdById: string;
  @Prop({ type: String, default: '' }) createdByName: string;
  @Prop({ type: RecordReversal, default: null }) reversed: RecordReversal | null;
}

const transfers = SchemaFactory.createForClass(MoneyTransfer);
transfers.index({ requestKey: 1 }, { unique: true });
transfers.index({ number: 1 }, { unique: true });
transfers.index({ date: 1 });
transfers.index({ fromId: 1, date: 1 });
transfers.index({ toId: 1, date: 1 });

export const MONEY_TRANSFER_MODELS = [{ name: MoneyTransfer.name, schema: transfers }];
