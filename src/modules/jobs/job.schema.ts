import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

@Schema(collection('jobs'))
export class Job extends BaseRecord {
  @Prop({ type: String, required: true }) type: string;
  /** Encrypted, because emails carry codes and links. Removed when the job ends. */
  @Prop({ type: String }) payload?: string;
  @Prop({ type: String, required: true, enum: ['queued', 'running', 'done', 'failed'] }) status: 'queued' | 'running' | 'done' | 'failed';
  @Prop({ type: Date, required: true }) runAt: Date;
  @Prop({ type: Date, default: null }) giveUpAt: Date | null;
  @Prop({ type: Number, default: 0 }) attempts: number;
  @Prop({ type: String, default: null }) leaseId: string | null;
  @Prop({ type: Date, default: null }) leaseUntil: Date | null;
  @Prop({ type: String }) dedupeKey?: string;
  @Prop({ type: String, default: null }) lastError: string | null;
  @Prop({ type: Date }) deleteAt?: Date;
}
export type JobDocument = HydratedDocument<Job>;
export const JobSchema = SchemaFactory.createForClass(Job);
JobSchema.index({ status: 1, runAt: 1 });
JobSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
JobSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });
