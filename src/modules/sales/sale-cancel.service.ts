import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { Settings, Staff } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { expectedCash } from '../registers/register-sessions.service';
import { RegisterSession } from '../registers/registers.schemas';
import { today } from '../stock/stock-items.service';
import { postStock, prepareBalances } from '../stock/stock-ledger';
import { StockMovement } from '../stock/stock.schemas';
import { Payment, Sale } from './sales.schemas';
import { SalesService } from './sales.service';

/** Takes back a whole bill that was a mistake. Later than its day, or after a closing, only a return is right. */
@Injectable()
export class SaleCancelService {
  constructor(private readonly sales: SalesService) {}

  async cancel(business: CurrentBusinessInfo, userId: string, id: string, reason: string) {
    const { db, tenant } = business;
    const [sale, settings, person, counted] = await Promise.all([
      db.model(Sale).findOne({ _id: id, ...inBranches(business) }).lean(), db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Staff).findOne({ userId }).lean(),
      db.model(StockMovement).distinct('variantId', { refType: 'sale', refId: id }),
    ]);
    if (!sale) throw new AppError('NOT_FOUND');
    const { sessionId, branchId } = sale;
    const date = today(settings.timezone);
    const back = sale.lines.filter(({ variantId }) => counted.includes(variantId));
    if (back.length) await prepareBalances(db, branchId, back);
    await db.transaction(async (session) => {
      // Read again: a return or another cancellation may have been faster. Changing the bill makes them wait for each other.
      const current = await db.model(Sale).findById(id, null, { session }).orFail().lean();
      if (current.cancelled) return;
      if (current.lines.some(({ returnedMilli }) => returnedMilli > 0)) throw new AppError('SALE_HAS_RETURNS');
      const drawer = await db.model(RegisterSession).findById(sessionId, null, { session }).orFail().lean();
      if (drawer.status !== 'open' || current.date !== date) throw new AppError('SALE_CANCEL_TOO_LATE');
      const payments = await db.model(Payment).find({ saleId: id }, null, { session }).lean();
      const cashMinor = payments.reduce((sum, { method, amountMinor }) => (method === 'cash' ? sum + amountMinor : sum), 0);
      if (cashMinor > expectedCash(drawer)) throw new AppError('REGISTER_CASH_SHORT');
      await db.model(Sale).updateOne({ _id: id }, { $set: { cancelled: { at: new Date(), byId: userId, byName: person?.name ?? '', reason } } }, { session });
      await db.model(Payment).updateMany({ saleId: id }, { $set: { cancelled: true } }, { session });
      await db.model(RegisterSession).updateOne({ _id: sessionId }, { $inc: { salesCount: -1, cancelledCount: 1, cashSalesMinor: -cashMinor } }, { session });
      if (back.length) {
        await postStock(db, { branchId, date, type: 'reversal', refType: 'sale', refId: id }, back.map(({ variantId, productId, quantityMilli, costMinor }) => ({ variantId, productId, quantityMilli, valueMinor: costMinor })), session);
      }
    });
    return this.sales.view(business, id);
  }
}
