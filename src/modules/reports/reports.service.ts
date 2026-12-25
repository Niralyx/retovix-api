import { Injectable } from '@nestjs/common';
import type { PipelineStage } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { groupBy } from '../../common/utils/group-by';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { Branch, Settings } from '../../database/tenant.schemas';
import { inBranches, mayUseBranch, requireBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Payment, PAYMENT_METHODS, type PaymentMethod, Sale, SaleReturn } from '../sales/sales.schemas';
import { today } from '../stock/stock-items.service';
import type { ItemReportQueryDto, ItemReportView, ReportOptionsView, ReportQueryDto, SalesReportView, TaxReportView } from './reports.dto';

/** The owner console asks too, without being a member. */
export type ReportBusiness = Pick<CurrentBusinessInfo, 'db' | 'branchIds'> & { tenant: { _id: string } };

const DAY = 86_400_000;
const MOST_DAYS = 366;
const MOST_ITEMS = 500;

interface DaySum { _id: string; count: number; totalMinor: number; taxMinor: number; roundingMinor: number }
interface ItemSum { _id: string; name: string; sku: string; unit: string; quantityMilli: number; totalMinor: number }
interface TaxGroup { hsnCode: string; unit: string; taxName: string; rateBps: number; split: boolean }
interface TaxSum { _id: TaxGroup; quantityMilli: number; taxableMinor: number; taxMinor: number }

/** Bills count on the day they were made, returns on the day the goods came back. Cancelled bills do not count. */
@Injectable()
export class ReportsService {
  async options(business: ReportBusiness): Promise<ReportOptionsView> {
    const [branches, { timezone }] = await Promise.all([business.db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(), this.settings(business)]);
    return { stores: branches.filter(({ _id }) => mayUseBranch(business, _id)).map(({ _id, name }) => ({ id: _id, name })), today: today(timezone) };
  }

  async sales(business: ReportBusiness, query: ReportQueryDto): Promise<SalesReportView> {
    const { currency, timezone } = await this.settings(business);
    const money = moneyOf(currency);
    const [{ sold, back }, payments] = await Promise.all([
      this.byDay(business, query),
      this.byMethod(business, query, timezone),
    ]);
    const line = (bills: DaySum[], returns: DaySum[]) => {
      const [sales, returned] = [sum(bills, 'totalMinor'), sum(returns, 'totalMinor')];
      return { bills: sum(bills, 'count'), sales: money(sales), returns: money(returned), net: money(sales - returned), tax: money(sum(bills, 'taxMinor') - sum(returns, 'taxMinor')) };
    };
    const dates = [...new Set([...sold, ...back].map(({ _id }) => _id))].sort().reverse();
    return {
      totals: line(sold, back),
      days: dates.map((date) => ({ date, ...line(sold.filter(({ _id }) => _id === date), back.filter(({ _id }) => _id === date)) })),
      payments: PAYMENT_METHODS.flatMap((method) => {
        const found = payments.find(({ _id }) => _id === method);
        return found ? [{ method, received: money(found.receivedMinor), refunded: money(found.refundedMinor), net: money(found.receivedMinor - found.refundedMinor) }] : [];
      }),
    };
  }

  async items(business: ReportBusiness, query: ItemReportQueryDto): Promise<ItemReportView> {
    const money = moneyOf((await this.settings(business)).currency);
    const { sold, back } = await this.onBoth<ItemSum>(business, query, (moment) => [
      { $sort: { [moment]: 1 } }, { $unwind: '$lines' },
      { $group: { _id: '$lines.variantId', name: { $last: '$lines.name' }, sku: { $last: '$lines.sku' }, unit: { $last: '$lines.unit' }, quantityMilli: { $sum: '$lines.quantityMilli' }, totalMinor: { $sum: '$lines.totalMinor' } } },
    ]);
    const items = new Map(sold.map((one) => [one._id, one]));
    for (const { quantityMilli, totalMinor, ...item } of back) {
      const bought = items.get(item._id);
      items.set(item._id, { ...(bought ?? item), quantityMilli: (bought?.quantityMilli ?? 0) - quantityMilli, totalMinor: (bought?.totalMinor ?? 0) - totalMinor });
    }
    const [first, second] = query.sort === 'quantity' ? (['quantityMilli', 'totalMinor'] as const) : (['totalMinor', 'quantityMilli'] as const);
    const best = [...items.values()].sort((a, b) => b[first] - a[first] || b[second] - a[second] || a.name.localeCompare(b.name));
    return { total: best.length, items: best.slice(0, MOST_ITEMS).map(({ _id, name, sku, unit, quantityMilli, totalMinor }) => ({ variantId: _id, name, sku, unit, quantity: quantityMilli / 1000, amount: money(totalMinor) })) };
  }

  async tax(business: ReportBusiness, query: ReportQueryDto): Promise<TaxReportView> {
    const money = moneyOf((await this.settings(business)).currency);
    const [days, { sold, back }] = await Promise.all([
      this.byDay(business, query),
      this.onBoth<TaxSum>(business, query, () => [
        { $unwind: '$lines' },
        { $group: { _id: { hsnCode: '$lines.hsnCode', unit: '$lines.unit', taxName: '$lines.taxName', rateBps: '$lines.rateBps', split: '$taxSplit' }, quantityMilli: { $sum: '$lines.quantityMilli' }, taxableMinor: { $sum: '$lines.taxableMinor' }, taxMinor: { $sum: '$lines.taxMinor' } } },
      ]),
    ]);
    const groups = [...sold, ...back.map((one) => ({ _id: one._id, quantityMilli: 0 - one.quantityMilli, taxableMinor: 0 - one.taxableMinor, taxMinor: 0 - one.taxMinor }))];
    const view = (all: TaxSum[]) => {
      // CGST and SGST are always the same amount.
      const half = sum(all.filter(({ _id }) => _id.split), 'taxMinor') / 2;
      return { taxable: money(sum(all, 'taxableMinor')), cgst: money(half), sgst: money(half), tax: money(sum(all, 'taxMinor')) };
    };
    const nameOf = ({ _id: { split, rateBps, taxName } }: TaxSum) => (split || !rateBps ? '' : taxName);
    const sameRate = groupBy(groups, (one) => `${one._id.rateBps} ${nameOf(one)}`);
    const sameCode = groupBy(groups, ({ _id: { hsnCode, unit, rateBps } }) => JSON.stringify([hsnCode, unit, rateBps]));
    return {
      totals: view(groups), rounding: money(sum(days.sold, 'roundingMinor') - sum(days.back, 'roundingMinor')),
      rates: [...sameRate.values()].flatMap((all) => all.slice(0, 1).map((first) => ({ name: nameOf(first), ratePercent: first._id.rateBps / 100, ...view(all) }))).sort((a, b) => a.ratePercent - b.ratePercent || a.name.localeCompare(b.name)),
      hsn: [...sameCode.values()].flatMap((all) => all.slice(0, 1).map(({ _id: { hsnCode, unit, rateBps } }) => ({ hsnCode, unit, ratePercent: rateBps / 100, quantity: sum(all, 'quantityMilli') / 1000, ...view(all) })))
        .sort((a, b) => a.hsnCode.localeCompare(b.hsnCode) || a.ratePercent - b.ratePercent || a.unit.localeCompare(b.unit)),
    };
  }

  private byDay(business: ReportBusiness, query: ReportQueryDto) {
    return this.onBoth<DaySum>(business, query, () => [
      { $group: { _id: '$date', count: { $sum: 1 }, totalMinor: { $sum: '$totalMinor' }, taxMinor: { $sum: '$taxMinor' }, roundingMinor: { $sum: { $ifNull: ['$roundingMinor', 0] } } } },
    ]);
  }

  private async byMethod(business: ReportBusiness, query: ReportQueryDto, timezone: string) {
    return business.db.model(Payment).aggregate<{ _id: PaymentMethod; receivedMinor: number; refundedMinor: number }>([
      { $match: { ...stores(business, query), receivedAt: around(query), cancelled: { $ne: true } } },
      { $match: { $expr: { $let: { vars: { day: { $dateToString: { date: '$receivedAt', format: '%Y-%m-%d', timezone } } }, in: { $and: [{ $gte: ['$$day', query.from] }, { $lte: ['$$day', query.to] }] } } } } },
      { $group: { _id: '$method', receivedMinor: { $sum: { $max: ['$amountMinor', 0] } }, refundedMinor: { $sum: { $max: [{ $subtract: [0, '$amountMinor'] }, 0] } } } },
    ]);
  }

  /** The same question about the bills and about the returns. */
  private async onBoth<T>(business: ReportBusiness, query: ReportQueryDto, steps: (moment: string) => PipelineStage[]) {
    const where = { ...stores(business, query), date: { $gte: query.from, $lte: query.to } };
    const [sold, back] = await Promise.all([
      business.db.model(Sale).aggregate<T>([{ $match: { ...where, soldAt: around(query), cancelled: null } }, ...steps('soldAt')]),
      business.db.model(SaleReturn).aggregate<T>([{ $match: { ...where, returnedAt: around(query) } }, ...steps('returnedAt')]),
    ]);
    return { sold, back };
  }

  private settings({ tenant, db }: ReportBusiness) {
    return db.model(Settings).findById(tenant._id).orFail().lean();
  }
}

function stores(business: ReportBusiness, { branchId }: ReportQueryDto) {
  if (!branchId) return inBranches(business);
  requireBranch(business, branchId);
  return { branchId };
}

/** Moments that can belong to these days in any timezone. The day itself decides; this lets the indexes find them. */
function around({ from, to }: ReportQueryDto) {
  const [start, end] = [Date.parse(from), Date.parse(to)];
  if (end < start) throw AppError.onField('VALIDATION_FAILED', 'to', 'The last day is before the first one');
  if ((end - start) / DAY >= MOST_DAYS) throw AppError.onField('VALIDATION_FAILED', 'to', 'Choose at most one year');
  return { $gte: new Date(start - DAY), $lt: new Date(end + 2 * DAY) };
}

const moneyOf = (currency: string) => {
  const digits = currencyDigits(currency);
  return (minor: number) => fromMinor(minor, digits);
};

const sum = <K extends string>(all: Record<K, number>[], key: K) => all.reduce((total, one) => total + one[key], 0);
