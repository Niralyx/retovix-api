import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

/** Of the whole business, not of one store. Bills keep their own copy, so a change here never changes them. */
@Schema(collection('customers'))
export class Customer extends BaseRecord {
  @Prop({ type: String, required: true }) name: string;
  /** E.164, or empty. */
  @Prop({ type: String, default: '' }) phone: string;
  /** In India the GSTIN, or empty. */
  @Prop({ type: String, default: '' }) taxNumber: string;
  @Prop({ type: String, default: '' }) address: string;
}

const customers = SchemaFactory.createForClass(Customer);
customers.index({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $gt: '' } } });
customers.index({ name: 1 });

export const CUSTOMER_MODELS = [{ name: Customer.name, schema: customers }];
