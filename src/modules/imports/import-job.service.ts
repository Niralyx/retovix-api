import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { groupBy } from '../../common/utils/group-by';
import { type TenantDatabase, TenantDatabases } from '../../database/tenant-databases.service';
import { CONTINUE, JobRunner } from '../jobs/job-runner';
import { Tenant } from '../organization/access/organization.schemas';
import { saveStep } from '../organization/onboarding/setup-progress';
import { ImportHandlers, type LineResult } from './import-handlers';
import { Import, ImportRow, type ImportedField } from './imports.schemas';

export const IMPORT_JOB = 'import';
export interface ImportJobPayload {
  tenantId: string;
  importId: string;
}
/** Other jobs, such as emails with sign-in codes, wait at most this long for a large import. */
const TURN = 5000;
const BATCH = 100;
/** Records that are saved at the same time. */
const TOGETHER = 5;

/** Saves the rows of an import, a part at a time. */
@Injectable()
export class ImportJobService implements OnModuleInit {
  private readonly logger = new Logger('Import');

  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    private readonly databases: TenantDatabases,
    private readonly handlers: ImportHandlers,
    private readonly runner: JobRunner,
  ) {}

  onModuleInit() {
    this.runner.handle<ImportJobPayload>(IMPORT_JOB, { run: (payload) => this.work(payload), onFailed: (payload) => this.stop(payload) });
  }

  /** Goes on with the rows that have no result yet, also after a crash. */
  async work({ tenantId, importId }: ImportJobPayload, turn = TURN) {
    const until = Date.now() + turn;
    const tenant = await this.tenants.findById(tenantId).orFail();
    const db = await this.databases.open(tenant);
    const job = await db.model(Import).findById(importId).orFail();
    if (job.status === 'done') return undefined;
    await db.model(Import).updateOne({ _id: importId }, { $set: { status: 'running' } });
    const handler = this.handlers.get(job.module);
    const save = await handler.open({ tenant, db }, { importId, duplicates: job.duplicates, createNames: job.createNames });

    const finish = (results: LineResult[], session?: ClientSession) => this.finish(db, importId, results, session);
    let counted = Date.now();

    for (;;) {
      const waiting = await this.nextRows(db, importId);
      if (!waiting.length) break;
      const records = [...groupBy(waiting, ({ group }) => group).values()].map((rows) => rows.map(({ row, values }) => ({ row, values })));
      for (let i = 0; i < records.length; i += TOGETHER) {
        const part = records.slice(i, i + TOGETHER);
        const saved = await Promise.allSettled(part.map((lines) => save(lines, finish)));
        // Alone again: two records may only have been in each other's way, for example with the same new category.
        for (const lines of part.filter((_, at) => saved[at]?.status === 'rejected')) {
          try {
            await save(lines, finish);
          } catch (error) {
            const message = this.reason(error, job.fields, importId);
            await finish(lines.map(({ row }) => ({ row, result: 'failed', message })));
          }
        }
        if (Date.now() > until) {
          await this.count(db, importId);
          return CONTINUE;
        }
        if (Date.now() > counted + 1000) {
          await this.count(db, importId);
          counted = Date.now();
        }
      }
    }
    const { added, updated } = await this.count(db, importId);
    if (handler.setupStep && added + updated > 0) await saveStep(this.tenants, { tenant, db }, handler.setupStep);
    await db.model(Import).updateOne({ _id: importId }, { $set: { status: 'done' } });
    return undefined;
  }

  private async stop({ tenantId, importId }: ImportJobPayload) {
    const db = await this.databases.open(await this.tenants.findById(tenantId).orFail());
    await this.count(db, importId);
    await db.model(Import).updateOne({ _id: importId }, { $set: { status: 'failed' } });
  }

  /** Always with all rows of the last record. */
  private async nextRows(db: TenantDatabase, importId: string) {
    const waiting = { importId, result: null };
    const rows = await db.model(ImportRow).find(waiting).sort({ group: 1, row: 1 }).limit(BATCH).lean();
    const last = rows.at(-1);
    if (!last || rows.length < BATCH) return rows;
    return [...rows.filter(({ group }) => group !== last.group), ...(await db.model(ImportRow).find({ ...waiting, group: last.group }).sort({ row: 1 }).lean())];
  }

  private async finish(db: TenantDatabase, importId: string, results: LineResult[], session?: ClientSession): Promise<void> {
    if (!session) return db.transaction((own) => this.finish(db, importId, results, own));
    const { modifiedCount } = await db.model(ImportRow).bulkWrite(results.map(({ row, result, message = '', recordId }) => ({
      updateOne: { filter: { importId, row, result: null }, update: { $set: { result, message, ...(recordId && { recordId }) } } },
    })), { session });
    // Another worker took over. Failing undoes what this one just saved.
    if (modifiedCount !== results.length) throw new RowsTaken();
  }

  /** Counted from the rows, so the numbers are right also after a crash. */
  private async count(db: TenantDatabase, importId: string) {
    const rows = db.model(ImportRow);
    const [added = 0, updated = 0, skipped = 0, failed = 0] = await Promise.all((['added', 'updated', 'skipped', 'failed'] as const).map((result) => rows.countDocuments({ importId, result })));
    const counts = { added, updated, skipped, failed, processed: added + updated + skipped + failed };
    await db.model(Import).updateOne({ _id: importId }, { $set: counts });
    return counts;
  }

  /** Why rows could not be saved. Throws again when trying later may help. */
  private reason(error: unknown, fields: ImportedField[], importId: string) {
    if (error instanceof AppError) {
      if (!error.errors.length) return error.message;
      return error.errors.map(({ field, message }) => {
        const label = fields.find(({ key }) => key === field.split('.').at(-1))?.label;
        return label ? `${label}: ${message}` : message;
      }).join('. ');
    }
    const { name = '', code } = error as { name?: string; code?: unknown };
    if (error instanceof RowsTaken || (name.startsWith('Mongo') && code !== 11000)) throw error;
    // Where, but not the message: it can hold values of the shop.
    const at = error instanceof Error ? error.stack?.split('\n').filter((line) => line.startsWith('    at ')).slice(0, 5) : [];
    this.logger.error({ importId, name, code, at });
    return 'This row could not be saved';
  }
}

class RowsTaken extends Error {}
