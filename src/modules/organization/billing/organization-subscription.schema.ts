import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../../database/base.schema';
import type { BillingCycle, Plan } from './plans';

@Schema({ _id: false })
export class TrialNotice {
  /** The end it was about. The end can move, and then the emails start again. */
  @Prop({ type: Date, required: true }) endsAt: Date;
  @Prop({ type: String, required: true, enum: ['soon', 'last_day'] }) kind: 'soon' | 'last_day';
}

@Schema(collection('subscriptions'))
export class Subscription extends BaseRecord {
  @Prop({ type: String, required: true }) tenantId: string;
  @Prop({ type: String, required: true }) plan: Plan;
  @Prop({ type: String, required: true }) billing: BillingCycle;
  @Prop({ type: String, required: true, enum: ['active', 'trialing'] }) status: 'active' | 'trialing';
  /** Kept when moving to Free, so there is one trial per business. */
  @Prop({ type: Date, default: null }) trialEndsAt: Date | null;
  /** The last email about the end of the trial. */
  @Prop({ type: TrialNotice, default: null }) trialNotice?: TrialNotice | null;
}
export const SubscriptionSchema = SchemaFactory.createForClass(Subscription);
SubscriptionSchema.index({ tenantId: 1 }, { unique: true });
SubscriptionSchema.index({ status: 1, trialEndsAt: 1 });
