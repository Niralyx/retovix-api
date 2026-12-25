import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

export const RELEASE_STATUSES = ['planned', 'in_progress', 'testing', 'on_hold', 'released'] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];
export const ENTRY_CATEGORIES = ['feature', 'improvement', 'fix', 'design', 'performance', 'security', 'breaking'] as const;
export type EntryCategory = (typeof ENTRY_CATEGORIES)[number];
export const RELEASE_PRIORITIES = ['high', 'medium', 'low'] as const;
export type ReleasePriority = (typeof RELEASE_PRIORITIES)[number];

@Schema({ _id: false })
export class ReleaseEntry {
  @Prop({ type: String, required: true, enum: ENTRY_CATEGORIES }) category: EntryCategory;
  @Prop({ type: String, required: true }) text: string;
}

/** One version of Retovix, released or planned. The same for every shop. */
@Schema(collection('releases'))
export class Release extends BaseRecord {
  @Prop({ type: String, required: true }) number: string;
  /** The number as one value, so that 10.0 comes after 9.0. */
  @Prop({ type: Number, required: true }) order: number;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) description: string;
  @Prop({ type: String, required: true, enum: RELEASE_STATUSES }) status: ReleaseStatus;
  /** The day that shops read. Null until it is released. */
  @Prop({ type: String, default: null }) releaseDate: string | null;
  /** When it was published here. Decides who still has to hear about it. */
  @Prop({ type: Date, default: null }) publishedAt: Date | null;
  /** Free text such as "Early 2027". Empty: nothing is promised. */
  @Prop({ type: String, default: '' }) expected: string;
  /** Only for our own team. */
  @Prop({ type: String, required: true, enum: RELEASE_PRIORITIES }) priority: ReleasePriority;
  @Prop({ type: Boolean, default: true }) visible: boolean;
  @Prop({ type: [SchemaFactory.createForClass(ReleaseEntry)], default: [] }) entries: ReleaseEntry[];
}
const releases = SchemaFactory.createForClass(Release);
releases.index({ order: 1 }, { unique: true });

/** This person has read about this version. */
@Schema(collection('release_reads'))
export class ReleaseRead extends BaseRecord {
  @Prop({ type: String, required: true }) userId: string;
  @Prop({ type: String, required: true }) releaseId: string;
}
const reads = SchemaFactory.createForClass(ReleaseRead);
reads.index({ userId: 1, releaseId: 1 }, { unique: true });

export const RELEASE_MODELS = [{ name: Release.name, schema: releases }, { name: ReleaseRead.name, schema: reads }];

/** "2.10.1" becomes 2010001. */
export function orderOf(number: string) {
  const [major = 0, minor = 0, patch = 0] = number.split('.').map(Number);
  return major * 1_000_000 + minor * 1000 + patch;
}
