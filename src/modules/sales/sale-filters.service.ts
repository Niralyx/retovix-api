import { Injectable } from '@nestjs/common';
import type { Model, PipelineStage, QueryFilter } from 'mongoose';
import { onDays } from '../../common/http/days';
import { Branch, Settings, Staff } from '../../database/tenant.schemas';
import { inBranches, mayUseBranch, requireBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { today } from '../stock/stock-items.service';
import type { SaleFiltersView, SalesQueryDto } from './sales.dto';
import { type PaymentMethod, Sale, SaleReturn } from './sales.schemas';

/** What the lists of bills and returns can be limited to. */
@Injectable()
export class SaleFiltersService {
  async options(business: CurrentBusinessInfo): Promise<SaleFiltersView> {
    const { tenant, db } = business;
    const mine = inBranches(business);
    const [branches, settings, sold, back] = await Promise.all([
      db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(), db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Sale).distinct('cashierId', mine), db.model(SaleReturn).distinct('cashierId', mine),
    ]);
    // Also people who left: their bills stay.
    const cashiers = await db.model(Staff).find({ userId: { $in: [...sold, ...back] } }).lean();
    return {
      stores: branches.filter(({ _id }) => mayUseBranch(business, _id)).map(({ _id, name }) => ({ id: _id, name })),
      cashiers: cashiers.map(({ userId, name }) => ({ id: userId, name })).sort((a, b) => a.name.localeCompare(b.name)), today: today(settings.timezone),
    };
  }
}

/** The part that bills and returns have in common. `moment` is the time of the record. */
export function limitedTo(business: CurrentBusinessInfo, query: SalesQueryDto, moment: 'soldAt' | 'returnedAt') {
  const { branchId, cashierId } = query;
  if (branchId) requireBranch(business, branchId);
  return { ...(branchId ? { branchId } : inBranches(business)), ...(cashierId && { cashierId }), ...onDays(query, moment) };
}

/**
 * Keeps the records that were paid with this method, also as a part. The payment of a bill has no `returnId`.
 * A plain $lookup by one field: with a `pipeline` inside it is ten times slower.
 */
export const paidBy = (method: PaymentMethod, of: 'sale' | 'return'): PipelineStage[] => [
  { $lookup: { from: 'payments', localField: of === 'sale' ? '_id' : 'saleId', foreignField: 'saleId', as: 'paid' } },
  {
    $match: of === 'sale' ? { paid: { $elemMatch: { method, returnId: null } } }
      : { $expr: { $anyElementTrue: [{ $map: { input: '$paid', in: { $and: [{ $eq: ['$$this.returnId', '$_id'] }, { $eq: ['$$this.method', method] }] } } }] } },
  },
  { $project: { paid: 0 } },
];

/** One page and the number of all. `only` leaves out more, by looking at other records. */
export async function pageOf<T extends { _id: string }>(records: Model<T>, filter: QueryFilter<T>, sort: Record<string, 1 | -1>, page: number, size: number, only?: PipelineStage[]) {
  const skip = (page - 1) * size;
  if (!only) {
    const [total, found] = await Promise.all([records.countDocuments(filter), records.find(filter).sort(sort).skip(skip).limit(size).lean<T[]>()]);
    return { total, found };
  }
  const match = { $match: filter } as PipelineStage;
  const [counted, found] = await Promise.all([
    records.aggregate<{ total: number }>([match, { $project: { saleId: 1 } }, ...only, { $count: 'total' }]), records.aggregate<T>([match, { $sort: sort }, ...only, { $skip: skip }, { $limit: size }]),
  ]);
  return { total: counted[0]?.total ?? 0, found };
}
