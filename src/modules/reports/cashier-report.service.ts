import { Injectable } from '@nestjs/common';
import { Settings, Staff } from '../../database/tenant.schemas';
import { RegisterSession } from '../registers/registers.schemas';
import { Sale } from '../sales/sales.schemas';
import { around, moneyOf, onBoth, onLocalDays, type ReportBusiness, storesOf, sum } from './report-query';
import type { ReportQueryDto } from './reports.dto';
import type { CashierReportView } from './shop-reports.dto';

interface PersonSum { _id: string; name: string; count: number; totalMinor: number; discountMinor: number }
interface ClosingSum { _id: string; register: string; store: string; closings: number; overMinor: number; shortMinor: number }

/** Who billed how much, and whether the cash was right. */
@Injectable()
export class CashierReportService {
  async cashiers(business: ReportBusiness, query: ReportQueryDto): Promise<CashierReportView> {
    const { db, tenant } = business;
    // Before the first query: an error between them would leave one behind that nobody waits for.
    const [where, moments] = [storesOf(business, query), around(query)];
    const { currency, timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    const person = { $group: { _id: '$cashierId', name: { $last: '$cashierName' }, count: { $sum: 1 }, totalMinor: { $sum: '$totalMinor' }, discountMinor: { $sum: '$discountMinor' } } };
    const difference = { $subtract: ['$countedMinor', '$expectedMinor'] };
    const [{ sold, back }, cancelled, closings, staff] = await Promise.all([
      onBoth<PersonSum>(business, query, () => [person]),
      db.model(Sale).aggregate<PersonSum>([{ $match: { ...where, soldAt: moments, date: { $gte: query.from, $lte: query.to }, cancelled: { $ne: null } } }, person]),
      db.model(RegisterSession).aggregate<ClosingSum>([
        { $match: { ...where, status: 'closed', closedAt: moments } }, onLocalDays('closedAt', query, timezone), { $sort: { closedAt: 1 } },
        { $group: { _id: '$registerId', register: { $last: '$registerName' }, store: { $last: '$branchName' }, closings: { $sum: 1 }, overMinor: { $sum: { $max: [difference, 0] } }, shortMinor: { $sum: { $max: [{ $subtract: [0, difference] }, 0] } } } },
      ]),
      db.model(Staff).find({}, { userId: 1, name: 1 }).lean(),
    ]);
    const money = moneyOf(currency);
    const names = new Map(staff.map(({ userId, name }) => [userId, name]));
    const line = (bills: PersonSum[], returns: PersonSum[], mistakes: PersonSum[]) => {
      const [sales, returned] = [sum(bills, 'totalMinor'), sum(returns, 'totalMinor')];
      return {
        bills: sum(bills, 'count'), sales: money(sales), returns: money(returned), net: money(sales - returned), discounts: money(sum(bills, 'discountMinor')),
        cancelledBills: sum(mistakes, 'count'), cancelledAmount: money(sum(mistakes, 'totalMinor')),
      };
    };
    const everyone = [...sold, ...back, ...cancelled];
    const of = (id: string, all: PersonSum[]) => all.filter(({ _id }) => _id === id);
    return {
      totals: line(sold, back, cancelled),
      cashiers: [...new Set(everyone.map(({ _id }) => _id))]
        // Someone who left keeps the name from the bill.
        .map((id) => ({ id, name: names.get(id) ?? everyone.find(({ _id }) => _id === id)?.name ?? '', ...line(of(id, sold), of(id, back), of(id, cancelled)) }))
        .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name)),
      registers: closings.map(({ _id, register, store, closings: count, overMinor, shortMinor }) => ({ registerId: _id, register, store, closings: count, over: money(overMinor), short: money(shortMinor) }))
        .sort((a, b) => a.store.localeCompare(b.store) || a.register.localeCompare(b.register)),
    };
  }
}
