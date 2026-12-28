import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import type { BaseRecord } from '../../database/base.schema';
import { Settings } from '../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import type { ExportOverviewView, ExportPartView } from './data-export.dto';
import { EXPORT_LISTS, type ExportContext } from './export-lists';

/** Records in one answer: small enough for a quick answer, also in a shop with years of bills. */
export const EXPORT_PAGE = 1000;

/** A full copy of a shop's data, read in parts. The app makes one file of them. */
@Injectable()
export class DataExportService {
  async overview({ tenant, db }: CurrentBusinessInfo): Promise<ExportOverviewView> {
    const { businessName, timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    const lists = await Promise.all(EXPORT_LISTS.map(async ({ id, name, columns, type, filter }) => ({ id, name, columns, records: await db.model(type).countDocuments(filter) })));
    return { businessName, today: clock(timezone)(new Date()).slice(0, 10), lists };
  }

  async part({ tenant, db }: CurrentBusinessInfo, id: string, after?: string): Promise<ExportPartView> {
    const list = EXPORT_LISTS.find((one) => one.id === id);
    if (!list) throw new AppError('NOT_FOUND');
    const [records, { currency, timezone }] = await Promise.all([
      db.model(list.type).find({ ...list.filter, ...(after && { _id: { $gt: after } }) }).sort({ _id: 1 }).limit(EXPORT_PAGE).lean<BaseRecord[]>(), db.model(Settings).findById(tenant._id).orFail().lean(),
    ]);
    const digits = currencyDigits(currency);
    const format = clock(timezone);
    const context: ExportContext = { db, money: (minor) => (minor === null ? null : fromMinor(minor, digits)), time: (at) => (at ? format(at) : '') };
    return { rows: await list.rows(records as never[], context), records: records.length, next: records.length === EXPORT_PAGE ? records.at(-1)?._id ?? null : null };
  }
}

/** Sweden writes dates as 2026-04-01 14:30:00, which every spreadsheet understands. */
function clock(timeZone: string) {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' });
  return (at: Date) => format.format(at);
}
