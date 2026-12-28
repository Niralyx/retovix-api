import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

/** What is there now, for quick reading. Always the sum of the movements; only StockLedger writes it. */
@Schema(collection('stock_balances'))
export class StockBalance extends BaseRecord {
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) variantId: string;
  @Prop({ type: String, required: true }) productId: string;
  @Prop({ type: Number, default: 0 }) onHandMilli: number;
  /** What all of it cost. Divided by the quantity it is the average cost. */
  @Prop({ type: Number, default: 0 }) valueMinor: number;
  /** The movement of an imported opening stock, so that it is not added twice. */
  @Prop({ type: String, default: '' }) openingId: string;
  @Prop({ type: String, default: '' }) lastMovementId: string;
}

export const MOVEMENT_TYPES = ['opening', 'adjustment', 'reversal', 'sale', 'return'] as const;

/** The permanent history. Never changed or deleted: a mistake gets the opposite movement. */
@Schema(collection('stock_movements'))
export class StockMovement extends BaseRecord {
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) variantId: string;
  @Prop({ type: String, required: true }) productId: string;
  @Prop({ type: String, required: true, enum: MOVEMENT_TYPES }) type: (typeof MOVEMENT_TYPES)[number];
  /** More than 0 came in, less than 0 went out. The value has the same sign. */
  @Prop({ type: Number, required: true }) quantityMilli: number;
  @Prop({ type: Number, required: true }) valueMinor: number;
  @Prop({ type: Number, required: true }) afterMilli: number;
  /** Business day, YYYY-MM-DD */
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: String, required: true, enum: ['adjustment', 'import', 'sale', 'return'] }) refType: 'adjustment' | 'import' | 'sale' | 'return';
  @Prop({ type: String, required: true }) refId: string;
}

/** Name, SKU and unit are copies from that day. */
@Schema({ _id: false })
export class StockAdjustmentLine {
  @Prop({ type: String, required: true }) variantId: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) sku: string;
  @Prop({ type: String, default: '' }) unit: string;
  @Prop({ type: Number, required: true }) beforeMilli: number;
  @Prop({ type: Number, required: true }) changeMilli: number;
  @Prop({ type: Number, required: true }) valueMinor: number;
}

@Schema({ _id: false })
export class StockAdjustmentReversal {
  @Prop({ type: Date, required: true }) at: Date;
  @Prop({ type: String, default: '' }) byName: string;
}

@Schema(collection('stock_adjustments'))
export class StockAdjustment extends BaseRecord {
  @Prop({ type: String, required: true }) number: string;
  @Prop({ type: String, required: true }) requestKey: string;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) branchName: string;
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: String, required: true }) reason: string;
  @Prop({ type: String, default: '' }) reference: string;
  @Prop({ type: String, default: '' }) note: string;
  @Prop({ type: [StockAdjustmentLine], required: true }) lines: StockAdjustmentLine[];
  @Prop({ type: String, required: true }) createdById: string;
  @Prop({ type: String, default: '' }) createdByName: string;
  @Prop({ type: StockAdjustmentReversal, default: null }) reversed: StockAdjustmentReversal | null;
}

/** Last used number of a kind of document, which is the `_id`. */
@Schema(collection('counters'))
export class Counter extends BaseRecord {
  @Prop({ type: Number, default: 0 }) last: number;
}

const balances = SchemaFactory.createForClass(StockBalance);
balances.index({ branchId: 1, variantId: 1 }, { unique: true });
balances.index({ productId: 1 });
const movements = SchemaFactory.createForClass(StockMovement);
movements.index({ variantId: 1, branchId: 1, createdAt: 1 });
movements.index({ refType: 1, refId: 1 });
// Lost and damaged goods of some days. Bills are not in it, so it stays small.
movements.index({ date: 1 }, { partialFilterExpression: { refType: 'adjustment' } });
const adjustments = SchemaFactory.createForClass(StockAdjustment);
adjustments.index({ number: 1 }, { unique: true });
adjustments.index({ requestKey: 1 }, { unique: true });
adjustments.index({ createdAt: 1 });

export const STOCK_MODELS = [
  { name: StockBalance.name, schema: balances }, { name: StockMovement.name, schema: movements },
  { name: StockAdjustment.name, schema: adjustments }, { name: Counter.name, schema: SchemaFactory.createForClass(Counter) },
];
