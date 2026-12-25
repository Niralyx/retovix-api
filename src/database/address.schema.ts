import { Prop, Schema } from '@nestjs/mongoose';

@Schema({ _id: false })
export class Address {
  @Prop({ type: String, default: '' }) street: string;
  @Prop({ type: String, default: '' }) line2: string;
  @Prop({ type: String, default: '' }) city: string;
  @Prop({ type: String, default: '' }) state: string;
  @Prop({ type: String, default: '' }) postalCode: string;
  @Prop({ type: String, default: '' }) country: string;
}
