import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import type { Permission } from '../organization/access/permissions';
import type { OpenBusiness, SetupStep } from '../organization/onboarding/setup-progress';

export type ImportValues = Record<string, string | number | boolean>;
export interface ImportLine {
  /** Number of the row in the file. */
  row: number;
  /** By field key. Empty cells are missing. */
  values: ImportValues;
}
export interface LineResult {
  row: number;
  result: 'added' | 'updated' | 'skipped' | 'failed';
  /** Why it was skipped or failed. */
  message?: string;
  /** Of an added record, to undo it. */
  recordId?: string;
}
export interface ImportOptions {
  /** For records that point to where they came from. */
  importId: string;
  /** `skip` leaves records alone that exist already. */
  duplicates: 'skip' | 'overwrite';
  /** Fields whose new names, such as a category, may be created. Other new names are left out. */
  createNames: string[];
}
/** Writes down what came of the rows. Must run in the transaction that saves them, so that no row is ever added twice. */
export type Finish = (results: LineResult[], session?: ClientSession) => Promise<void>;

/** What a module gives to be importable. Everything else is common. */
export interface ImportHandler {
  /** The same as in the web app: "items". */
  module: string;
  permission: Permission;
  /** Its rows can name any store, so it is only for people who may use all. */
  allBranches?: boolean;
  /** A step of the shop setup that the first import finishes. */
  setupStep?: SetupStep;
  /** Which match values exist already, and which names, by field, do not. */
  check(db: TenantDatabase, keys: string[], names: Record<string, string[]>): Promise<{ existing: string[]; newNames: Record<string, string[]> }>;
  /** Rows with the same text are one record and are saved together. */
  groupOf?(values: ImportValues): string | undefined;
  /** Loads what all rows need, then answers with the function that saves the rows of one record. An AppError fails only these rows. */
  open(business: OpenBusiness, options: ImportOptions): Promise<(lines: ImportLine[], finish: Finish) => Promise<void>>;
  /** Removes added records. Answers with the ids that have to stay, because something uses them. */
  undo(db: TenantDatabase, recordIds: string[], session: ClientSession): Promise<string[]>;
}

/** Every module registers its handler here when it starts. */
@Injectable()
export class ImportHandlers {
  private readonly handlers = new Map<string, ImportHandler>();

  register(handler: ImportHandler) {
    if (this.handlers.has(handler.module)) throw new Error(`Import of ${handler.module} is registered twice`);
    this.handlers.set(handler.module, handler);
  }

  get(module: string) {
    const handler = this.handlers.get(module);
    if (!handler) throw AppError.onField('VALIDATION_FAILED', 'module', 'This cannot be imported');
    return handler;
  }
}
