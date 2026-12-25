import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

const DAY_SECONDS = 24 * 3600;

/** Waits in the platform database until the person opens the emailed link. */
@Schema(collection('invitations'))
export class Invitation extends BaseRecord {
  /** Only the hash: the link itself exists only in the email. */
  @Prop({ type: String, required: true }) tokenHash: string;
  @Prop({ type: String, required: true }) tenantId: string;
  @Prop({ type: String, required: true }) email: string;
  @Prop({ type: String, required: true }) role: string;
  /** Null: all stores. */
  @Prop({ type: [String], default: null }) branchIds: string[] | null;
  @Prop({ type: String, default: '' }) invitedByName: string;
  @Prop({ type: Date, required: true }) lastSentAt: Date;
  @Prop({ type: Date, required: true }) expiresAt: Date;
}
export const InvitationSchema = SchemaFactory.createForClass(Invitation);
InvitationSchema.index({ tokenHash: 1 }, { unique: true });
InvitationSchema.index({ tenantId: 1, email: 1 }, { unique: true });
// An expired one stays in the list for a month, so that it can be sent again.
InvitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * DAY_SECONDS });
