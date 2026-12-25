import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { checkRequestKey } from '../../common/http/request-key';
import { newId } from '../../common/utils/uuid';
import { Staff } from '../../database/tenant.schemas';
import { JobsService } from '../jobs/jobs.service';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { ImportHandlers, type ImportLine } from './import-handlers';
import { IMPORT_JOB, type ImportJobPayload } from './import-job.service';
import type { ImportDetailsDto, ImportQueryDto, ImportSummaryView, ImportView } from './imports.dto';
import { Import, ImportRow } from './imports.schemas';

const DAY = 24 * 60 * 60_000;
export const KEEP_ROWS_DAYS = 90;
export const UNDO_DAYS = 7;
const PAGE = 20;
const UNDO_BATCH = 500;

/** Starts, shows and undoes imports of every module. ImportJobService does the work. */
@Injectable()
export class ImportsService {
  constructor(private readonly handlers: ImportHandlers, private readonly jobs: JobsService) {}

  check(business: CurrentBusinessInfo, module: string, keys: string[], names: Record<string, string[]>) {
    return this.handler(business, module).check(business.db, keys, names);
  }

  async start(business: CurrentBusinessInfo, userId: string, key: string | undefined, details: ImportDetailsDto, lines: ImportLine[]): Promise<ImportView> {
    const { tenant, db } = business;
    const handler = this.handler(business, details.module);
    const requestKey = checkRequestKey(key);
    const before = await db.model(Import).findOne({ requestKey });
    if (before) return this.view(business, before._id);

    const importId = newId();
    const expiresAt = new Date(Date.now() + KEEP_ROWS_DAYS * DAY);
    const groups = new Map<string, number>();
    const rows = lines.map(({ row, values }) => {
      const same = handler.groupOf?.(values);
      const group = same === undefined ? row : (groups.get(same) ?? row);
      if (same !== undefined) groups.set(same, group);
      return { _id: newId(), importId, row, group, values, result: null, message: '', expiresAt };
    });
    // The rows first: without their import nobody sees them, and they remove themselves.
    await db.model(ImportRow).insertMany(rows, { lean: true });
    const person = await db.model(Staff).findOne({ userId }).lean();
    try {
      await db.transaction(async (session) => {
        await db.model(Import).create([{ ...details, _id: importId, requestKey, createdById: userId, createdByName: person?.name ?? '', status: 'queued', total: rows.length }], { session });
        await this.jobs.add({ type: IMPORT_JOB, payload: { tenantId: tenant._id, importId } satisfies ImportJobPayload }, session);
      });
    } catch (error) {
      await db.model(ImportRow).deleteMany({ importId });
      // The same request arrived twice at the same moment.
      const other = await db.model(Import).findOne({ requestKey });
      if (!other) throw error;
      return this.view(business, other._id);
    }
    return this.view(business, importId);
  }

  async list(business: CurrentBusinessInfo, { module, page }: ImportQueryDto) {
    this.handler(business, module);
    const { db } = business;
    const [total, imports] = await Promise.all([
      db.model(Import).countDocuments({ module }),
      db.model(Import).find({ module }).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(),
    ]);
    return { items: imports.map(summary), total };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<ImportView> {
    const { db } = business;
    const job = await this.find(business, id);
    const ended = job.status === 'done' || job.status === 'failed';
    const rows = ended ? await db.model(ImportRow).find({ importId: id, result: { $in: ['skipped', 'failed'] } }).sort({ row: 1 }).lean() : [];
    return {
      ...summary(job), fields: job.fields, decimal: job.decimal,
      problems: rows.map(({ row, result, message, values }) => ({ row, kind: result ?? '', message, values })),
    };
  }

  /** Removes what the import added. Can be repeated when it was interrupted. */
  async undo(business: CurrentBusinessInfo, id: string) {
    const { db } = business;
    const job = await this.find(business, id);
    if (job.undone) return this.view(business, id);
    if (!canUndo(job)) throw new AppError('IMPORT_UNDO_NOT_POSSIBLE');
    const handler = this.handlers.get(job.module);
    const rows = db.model(ImportRow);
    const open = { importId: id, result: 'added' as const, undo: { $exists: false } };
    while (await rows.exists(open)) {
      await db.transaction(async (session) => {
        const batch = await rows.find(open, { recordId: 1 }, { session }).limit(UNDO_BATCH).lean();
        const kept = new Set(await handler.undo(db, batch.flatMap(({ recordId }) => recordId ?? []), session));
        const ids = (stays: boolean) => batch.filter(({ recordId }) => kept.has(recordId ?? '') === stays).map(({ _id }) => _id);
        await rows.updateMany({ _id: { $in: ids(false) } }, { $set: { undo: 'removed' } }, { session });
        await rows.updateMany({ _id: { $in: ids(true) } }, { $set: { undo: 'kept' } }, { session });
      });
    }
    const [removed, kept] = await Promise.all((['removed', 'kept'] as const).map((undo) => rows.countDocuments({ importId: id, undo })));
    await db.model(Import).updateOne({ _id: id, undone: null }, { $set: { undone: { at: new Date(), removed, kept } } });
    return this.view(business, id);
  }

  private async find(business: CurrentBusinessInfo, id: string) {
    const job = await business.db.model(Import).findById(id).lean();
    if (!job) throw new AppError('NOT_FOUND');
    this.handler(business, job.module);
    return job;
  }

  private handler({ can, branchIds }: CurrentBusinessInfo, module: string) {
    const handler = this.handlers.get(module);
    if (!can(handler.permission) || (handler.allBranches && branchIds)) throw new AppError('FORBIDDEN');
    return handler;
  }
}

const canUndo = ({ status, added, undone, createdAt }: Import) =>
  (status === 'done' || status === 'failed') && added > 0 && !undone && createdAt.getTime() > Date.now() - UNDO_DAYS * DAY;

function summary(job: Import): ImportSummaryView {
  const { _id, module, fileName, status, createdAt, createdByName, duplicates, total, processed, added, updated, skipped, failed, leftOut, undone } = job;
  return {
    id: _id, module, fileName, status, createdAt: createdAt.toISOString(), createdBy: createdByName, duplicates, total, processed, added, updated, skipped, failed, leftOut,
    canUndo: canUndo(job), undone: undone && { ...undone, at: undone.at.toISOString() },
  };
}
