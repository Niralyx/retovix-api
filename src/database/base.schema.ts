import { Prop, Schema } from '@nestjs/mongoose';
import { newId } from '../common/utils/uuid';

/** Fields of every record. The id is a UUID text, never an ObjectId. */
@Schema()
export class BaseRecord {
  @Prop({ type: String, default: newId }) _id: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Indexes are created by ensureIndexes(), never automatically. See docs/04. */
export const collection = (name: string) => ({
  collection: name, timestamps: true, autoIndex: false, autoCreate: false, versionKey: false as const,
});
