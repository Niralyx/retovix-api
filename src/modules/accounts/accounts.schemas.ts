import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

export const ACCOUNT_KINDS = ['cash', 'bank', 'upi', 'card'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/** A place where the money of the business is. Its balance is never stored: it comes from the book. */
@Schema(collection('money_accounts'))
export class MoneyAccount extends BaseRecord {
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true, enum: ACCOUNT_KINDS }) kind: AccountKind;
  /** Only the end of its number, to recognise it. */
  @Prop({ type: String, default: '' }) last4: string;
  /** What was there in the morning of `openedOn`. */
  @Prop({ type: Number, required: true }) openingMinor: number;
  /** YYYY-MM-DD */
  @Prop({ type: String, required: true }) openedOn: string;
  @Prop({ type: Boolean, default: true }) active: boolean;
}

/** Which account the money of bills goes to, from a day on. */
@Schema({ _id: false })
export class SalesRoute {
  @Prop({ type: String, required: true }) from: string;
  @Prop({ type: String, required: true }) cash: string;
  @Prop({ type: String, required: true }) upi: string;
  @Prop({ type: String, required: true }) card: string;
}

/** One for each business, with its id. Missing: it does not use accounts yet. */
@Schema(collection('books'))
export class Books extends BaseRecord {
  /** Bills of earlier days do not count. */
  @Prop({ type: String, required: true }) startDate: string;
  /** Oldest first, and the first one is from the start date. Older days keep their accounts. */
  @Prop({ type: [SalesRoute], required: true }) routes: SalesRoute[];
}

const accounts = SchemaFactory.createForClass(MoneyAccount);
accounts.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const ACCOUNT_MODELS = [{ name: MoneyAccount.name, schema: accounts }, { name: Books.name, schema: SchemaFactory.createForClass(Books) }];
