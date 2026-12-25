import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';
import type { ImportValues, LineResult } from './import-handlers';

export interface ImportedField {
  key: string;
  label: string;
  choices?: Record<string, string>;
}

/** One import of any module. It stays as the history; its rows are removed after a while. */
@Schema(collection('imports'))
export class Import extends BaseRecord {
  @Prop({ type: String, required: true }) module: string;
  /** Idempotency-Key of the request, so sending twice makes one import. */
  @Prop({ type: String, required: true }) requestKey: string;
  @Prop({ type: String, required: true }) fileName: string;
  @Prop({ type: String, required: true }) createdById: string;
  @Prop({ type: String, default: '' }) createdByName: string;
  @Prop({ type: String, required: true, enum: ['queued', 'running', 'done', 'failed'] }) status: 'queued' | 'running' | 'done' | 'failed';
  @Prop({ type: String, required: true, enum: ['skip', 'overwrite'] }) duplicates: 'skip' | 'overwrite';
  @Prop({ type: String, required: true }) decimal: string;
  @Prop({ type: [String], default: [] }) createNames: string[];
  /** Kept so that rows can be written to a file again. */
  @Prop({ type: [Object], default: [] }) fields: ImportedField[];
  @Prop({ type: Number, required: true }) total: number;
  @Prop({ type: Number, default: 0 }) processed: number;
  @Prop({ type: Number, default: 0 }) added: number;
  @Prop({ type: Number, default: 0 }) updated: number;
  @Prop({ type: Number, default: 0 }) skipped: number;
  @Prop({ type: Number, default: 0 }) failed: number;
  /** Rows with problems in the preview, which were not sent. */
  @Prop({ type: Number, default: 0 }) leftOut: number;
  @Prop({ type: Object, default: null }) undone: { at: Date; removed: number; kept: number } | null;
}

@Schema(collection('import_rows'))
export class ImportRow extends BaseRecord {
  @Prop({ type: String, required: true }) importId: string;
  @Prop({ type: Number, required: true }) row: number;
  /** The first row of the same record. */
  @Prop({ type: Number, required: true }) group: number;
  @Prop({ type: Object, required: true }) values: ImportValues;
  /** Null: still waiting. */
  @Prop({ type: String, default: null }) result: LineResult['result'] | null;
  @Prop({ type: String, default: '' }) message: string;
  /** Of the record that was added. */
  @Prop({ type: String }) recordId?: string;
  @Prop({ type: String }) undo?: 'removed' | 'kept';
  @Prop({ type: Date, required: true }) expiresAt: Date;
}

const imports = SchemaFactory.createForClass(Import);
imports.index({ module: 1, createdAt: -1 });
imports.index({ requestKey: 1 }, { unique: true });
const rows = SchemaFactory.createForClass(ImportRow);
rows.index({ importId: 1, row: 1 }, { unique: true });
rows.index({ importId: 1, result: 1, group: 1, row: 1 });
rows.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IMPORT_MODELS = [{ name: Import.name, schema: imports }, { name: ImportRow.name, schema: rows }];
