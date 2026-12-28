import type { PipelineStage } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { inBranches, requireBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Sale, SaleReturn } from '../sales/sales.schemas';
import type { ReportQueryDto } from './reports.dto';

/** The owner console asks too, without being a member. */
export type ReportBusiness = Pick<CurrentBusinessInfo, 'db' | 'branchIds'> & { tenant: { _id: string } };

const DAY = 86_400_000;
const MOST_DAYS = 366;

/** The same question about the bills and about the returns. */
export async function onBoth<T>(business: ReportBusiness, query: ReportQueryDto, steps: (moment: 'soldAt' | 'returnedAt') => PipelineStage[]) {
  const where = { ...storesOf(business, query), date: { $gte: query.from, $lte: query.to } };
  const [sold, back] = await Promise.all([
    business.db.model(Sale).aggregate<T>([{ $match: { ...where, soldAt: around(query), cancelled: null } }, ...steps('soldAt')]),
    business.db.model(SaleReturn).aggregate<T>([{ $match: { ...where, returnedAt: around(query) } }, ...steps('returnedAt')]),
  ]);
  return { sold, back };
}

/** For records that have only a moment, not their business day. Match `around(query)` first. */
export const onLocalDays = (moment: string, { from, to }: ReportQueryDto, timezone: string): PipelineStage.Match => (
  { $match: { $expr: { $let: { vars: { day: { $dateToString: { date: `$${moment}`, format: '%Y-%m-%d', timezone } } }, in: { $and: [{ $gte: ['$$day', from] }, { $lte: ['$$day', to] }] } } } } }
);

export function storesOf(business: ReportBusiness, { branchId }: Pick<ReportQueryDto, 'branchId'>) {
  if (!branchId) return inBranches(business);
  requireBranch(business, branchId);
  return { branchId };
}

/** Moments that can belong to these days in any timezone. The day itself decides; this lets the indexes find them. */
export function around({ from, to }: ReportQueryDto) {
  const [start, end] = [Date.parse(from), Date.parse(to)];
  if (end < start) throw AppError.onField('VALIDATION_FAILED', 'to', 'The last day is before the first one');
  if ((end - start) / DAY >= MOST_DAYS) throw AppError.onField('VALIDATION_FAILED', 'to', 'Choose at most one year');
  return { $gte: new Date(start - DAY), $lt: new Date(end + 2 * DAY) };
}

export const moneyOf = (currency: string) => {
  const digits = currencyDigits(currency);
  return (minor: number) => fromMinor(minor, digits);
};

export const sum = <K extends string>(all: Record<K, number>[], key: K) => all.reduce((total, one) => total + one[key], 0);
