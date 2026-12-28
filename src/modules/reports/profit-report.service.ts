import { Injectable } from '@nestjs/common';
import { Settings } from '../../database/tenant.schemas';
import { MoneyCategory, MoneyRecord, type RecordType } from '../money-records/money-records.schemas';
import { StockAdjustment, StockMovement } from '../stock/stock.schemas';
import { around, moneyOf, onBoth, type ReportBusiness, storesOf, sum } from './report-query';
import type { ReportQueryDto } from './reports.dto';
import type { ProfitReportView } from './shop-reports.dto';

const MOST_ITEMS = 500;
/** Goods that were bought, made or there from the start are not lost. All other reasons change the profit. */
const NOT_LOST = ['received', 'made', 'opening'];

interface Sums { salesMinor: number; costMinor: number }
interface DaySums extends Sums { _id: string }
interface ItemSums extends Sums { _id: string; name: string; sku: string }

/** What is left of the sales. The cost is the one from the moment of the sale, so a new cost price does not change old days. */
@Injectable()
export class ProfitReportService {
  async profit(business: ReportBusiness, query: ReportQueryDto): Promise<ProfitReportView> {
    const { db, tenant } = business;
    // What came back damaged was lost, so its cost stays.
    const sums = { salesMinor: { $sum: '$lines.taxableMinor' }, costMinor: { $sum: { $cond: [{ $eq: ['$lines.restocked', false] }, 0, '$lines.costMinor'] } } };
    const [{ currency }, byDay, byItem, lostMinor, expensesMinor, incomeMinor] = await Promise.all([
      db.model(Settings).findById(tenant._id).orFail().lean(),
      onBoth<DaySums>(business, query, () => [{ $unwind: '$lines' }, { $group: { _id: '$date', ...sums } }]),
      onBoth<ItemSums>(business, query, (moment) => [{ $sort: { [moment]: 1 } }, { $unwind: '$lines' }, { $group: { _id: '$lines.variantId', name: { $last: '$lines.name' }, sku: { $last: '$lines.sku' }, ...sums } }]),
      this.lost(business, query), this.records(business, query, 'expense'), this.records(business, query, 'income'),
    ]);
    const money = moneyOf(currency);
    const view = ({ salesMinor, costMinor }: Sums) => ({ sales: money(salesMinor), cost: money(costMinor), profit: money(salesMinor - costMinor) });
    const items = merged(byItem).sort((a, b) => b.salesMinor - b.costMinor - (a.salesMinor - a.costMinor) || a.name.localeCompare(b.name));
    const days = merged(byDay);
    const all = { salesMinor: sum(days, 'salesMinor'), costMinor: sum(days, 'costMinor') };
    const { profit: grossProfit, ...totals } = view(all);
    return {
      totals: { ...totals, grossProfit, lostGoods: money(lostMinor), expenses: money(expensesMinor), income: money(incomeMinor), result: money(all.salesMinor - all.costMinor - lostMinor - expensesMinor + incomeMinor) },
      days: days.sort((a, b) => b._id.localeCompare(a._id)).map((day) => ({ date: day._id, ...view(day) })),
      items: items.slice(0, MOST_ITEMS).map((item) => ({ variantId: item._id, name: item.name, sku: item.sku, ...view(item) })),
      total: items.length, withoutCost: byItem.sold.filter(({ salesMinor, costMinor }) => salesMinor > 0 && costMinor === 0).length,
    };
  }

  private async lost(business: ReportBusiness, query: ReportQueryDto) {
    const { db } = business;
    const [found] = await db.model(StockMovement).aggregate<{ valueMinor: number }>([
      { $match: { ...storesOf(business, query), refType: 'adjustment', date: { $gte: query.from, $lte: query.to } } }, { $group: { _id: { refId: '$refId', variantId: '$variantId' }, valueMinor: { $sum: '$valueMinor' } } },
      { $lookup: { from: db.model(StockAdjustment).collection.name, localField: '_id.refId', foreignField: '_id', pipeline: [{ $project: { reason: 1 } }], as: 'adjustment' } },
      // Goods that came in for another reason were most likely bought or made. They are no profit.
      { $match: { 'adjustment.reason': { $nin: NOT_LOST }, $nor: [{ 'adjustment.reason': 'other', valueMinor: { $gt: 0 } }] } }, { $group: { _id: null, valueMinor: { $sum: '$valueMinor' } } },
    ]);
    return 0 - (found?.valueMinor ?? 0);
  }

  /** A reversed one counts on its day, and is taken off on the day it was reversed. */
  private async records(business: ReportBusiness, query: ReportQueryDto, type: RecordType) {
    const { db } = business;
    around(query);
    const days = { $gte: query.from, $lte: query.to };
    // Goods are in the cost when they are sold, and GST was never money of the shop.
    const where = { ...storesOf(business, query), type, categoryId: { $nin: await db.model(MoneyCategory).distinct('_id', { $or: [{ stock: true }, { tax: true }] }) } };
    const total = { $group: { _id: null, amountMinor: { $sum: '$amountMinor' } } };
    const [[added], [back]] = await Promise.all([
      db.model(MoneyRecord).aggregate<{ amountMinor: number }>([{ $match: { ...where, status: { $in: ['approved', 'reversed'] }, date: days } }, total]),
      db.model(MoneyRecord).aggregate<{ amountMinor: number }>([{ $match: { ...where, status: 'reversed', 'reversed.date': days } }, total]),
    ]);
    return (added?.amountMinor ?? 0) - (back?.amountMinor ?? 0);
  }
}

/** Bills minus returns. */
function merged<T extends Sums & { _id: string }>({ sold, back }: { sold: T[]; back: T[] }) {
  const all = new Map(sold.map((one) => [one._id, { ...one }]));
  for (const one of back) {
    const bought = all.get(one._id);
    all.set(one._id, { ...(bought ?? one), salesMinor: (bought?.salesMinor ?? 0) - one.salesMinor, costMinor: (bought?.costMinor ?? 0) - one.costMinor });
  }
  return [...all.values()];
}
