import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { BaseRecord, collection } from '../../../database/base.schema';

/** What was chosen at sign-up. Used to fill in the first business setup. */
@Schema({ _id: false })
export class SignupChoices {
  @Prop({ type: String, required: true }) industry: string;
  @Prop({ type: String, required: true }) state: string;
  @Prop({ type: String, required: true }) plan: string;
  @Prop({ type: String, required: true }) billing: string;
}

@Schema(collection('users'))
export class User extends BaseRecord {
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, required: true }) name: string;
  /** Empty for invited staff, until they add it. */
  @Prop({ type: String, default: '' }) phone: string;
  @Prop({ type: String, required: true, select: false }) passwordHash: string;
  @Prop({ type: Date, required: true }) emailVerifiedAt: Date;
  @Prop({ type: Date, required: true }) termsAcceptedAt: Date;
  @Prop({ type: SignupChoices, required: true }) signup: SignupChoices;
}
export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ email: 1 }, { unique: true });
