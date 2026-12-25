import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

/** A billing counter of a store. */
@Schema(collection('registers'))
export class Register extends BaseRecord {
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) name: string;
  /** Short, for its bill numbers. */
  @Prop({ type: String, required: true }) code: string;
  @Prop({ type: Boolean, default: true }) active: boolean;
  @Prop({ type: Date }) lastOpenedAt?: Date;
}

/** Cash that is put into the drawer or taken out of it, not by a sale. */
@Schema({ _id: false })
export class CashMove {
  /** The Idempotency-Key of its request. */
  @Prop({ type: String, required: true }) key: string;
  @Prop({ type: String, required: true, enum: ['in', 'out'] }) type: 'in' | 'out';
  @Prop({ type: Number, required: true }) amountMinor: number;
  @Prop({ type: String, required: true }) reason: string;
  @Prop({ type: Date, required: true }) at: Date;
  @Prop({ type: String, default: '' }) byName: string;
}

/** The time between opening and closing a register. Names are copies from that day. */
@Schema(collection('register_sessions'))
export class RegisterSession extends BaseRecord {
  @Prop({ type: String, required: true }) registerId: string;
  @Prop({ type: String, required: true }) registerName: string;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) branchName: string;
  @Prop({ type: String, required: true, enum: ['open', 'closed'] }) status: 'open' | 'closed';
  @Prop({ type: Date, required: true }) openedAt: Date;
  @Prop({ type: String, required: true }) openedById: string;
  @Prop({ type: String, default: '' }) openedByName: string;
  @Prop({ type: Number, required: true }) openingMinor: number;
  @Prop({ type: [CashMove], default: [] }) moves: CashMove[];
  /** Cash of its bills, without the change. Added by each sale. */
  @Prop({ type: Number, default: 0 }) cashSalesMinor: number;
  @Prop({ type: Number, default: 0 }) salesCount: number;
  /** Not in the two above any more. */
  @Prop({ type: Number, default: 0 }) cancelledCount: number;
  /** Cash paid back for returns. */
  @Prop({ type: Number, default: 0 }) cashRefundsMinor: number;
  @Prop({ type: Number, default: 0 }) returnsCount: number;
  @Prop({ type: Date, default: null }) closedAt: Date | null;
  @Prop({ type: String, default: '' }) closedByName: string;
  @Prop({ type: Number, default: null }) countedMinor: number | null;
  /** What should have been there when it was closed. */
  @Prop({ type: Number, default: null }) expectedMinor: number | null;
  @Prop({ type: String, default: '' }) note: string;
}

const registers = SchemaFactory.createForClass(Register);
registers.index({ branchId: 1, code: 1 }, { unique: true });
const sessions = SchemaFactory.createForClass(RegisterSession);
// One open session for each register, also when two people open it at the same moment.
sessions.index({ registerId: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
sessions.index({ registerId: 1, openedAt: 1 });
sessions.index({ openedAt: 1 });

export const REGISTER_MODELS = [{ name: Register.name, schema: registers }, { name: RegisterSession.name, schema: sessions }];
