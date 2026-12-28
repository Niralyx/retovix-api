import { Injectable } from '@nestjs/common';
import { onDays } from '../../common/http/days';
import { AppError } from '../../common/errors/app-error';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, Settings, Unit } from '../../database/tenant.schemas';
import { Import } from '../imports/imports.schemas';
import { Product, ProductVariant } from '../items/items.schemas';
import { inOrder } from '../items/items.service';
import { type BranchLimit, mayUseBranch, requireBranch } from '../organization/access/branch-access';
import type { OpenBusiness } from '../organization/onboarding/setup-progress';
import { Sale, SaleReturn } from '../sales/sales.schemas';
import { dayOf, today } from './stock-items.service';
import type { StockHistoryQueryDto, StockHistoryView, StockMoveView } from './stock.dto';
import { StockAdjustment, StockBalance, StockMovement } from './stock.schemas';

const PAGE = 25;

/** Why the stock of one item is what it is: every movement, with who made it. */
@Injectable()
export class StockHistoryService {
  async view(business: OpenBusiness & BranchLimit, productId: string, query: StockHistoryQueryDto): Promise<StockHistoryView> {
    const { db, tenant } = business;
    const { branchId, variantId, page } = query;
    if (branchId) requireBranch(business, branchId);
    const [product, variants, branches, units, settings] = await Promise.all([
      db.model(Product).findById(productId).lean(), db.model(ProductVariant).find({ productId }).lean(), db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(), db.model(Unit).find().lean(), db.model(Settings).findById(tenant._id).orFail().lean(),
    ]);
    if (!product) throw new AppError('NOT_FOUND');
    const own = inOrder(variants, product.attributes);
    if (variantId && !own.some(({ _id }) => _id === variantId)) throw AppError.onField('VALIDATION_FAILED', 'variantId', 'Select a variant');
    const stores = branches.filter(({ _id }) => mayUseBranch(business, _id));
    const chosen = { variantId: { $in: variantId ? [variantId] : own.map(({ _id }) => _id) }, branchId: { $in: branchId ? [branchId] : stores.map(({ _id }) => _id) } };
    const filter = { ...chosen, ...onDays(query) };
    const movements = db.model(StockMovement);
    const [total, found, balances] = await Promise.all([movements.countDocuments(filter), movements.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(), db.model(StockBalance).find(chosen).lean()]);
    const causes = await this.causes(db, found);
    const nameOf = ({ options }: ProductVariant) => options.join(' / ');
    return {
      total, page, pageSize: PAGE, today: today(settings.timezone),
      name: product.name, unit: units.find(({ code }) => code === product.unitCode)?.name ?? '', onHand: balances.reduce((sum, { onHandMilli }) => sum + onHandMilli, 0) / 1000,
      stores: stores.map(({ _id, name }) => ({ id: _id, name })), variants: own.length > 1 ? own.map((variant) => ({ id: variant._id, name: nameOf(variant) })) : [],
      items: found.map((movement) => {
        const variant = own.find(({ _id }) => _id === movement.variantId);
        return {
          id: movement._id, at: movement.createdAt.toISOString(), forDate: movement.date === dayOf(movement.createdAt, settings.timezone) ? null : movement.date, store: branches.find(({ _id }) => _id === movement.branchId)?.name ?? '', variant: variant ? nameOf(variant) : '',
          change: movement.quantityMilli / 1000, after: movement.afterMilli / 1000, ...causes(movement),
        };
      }),
    };
  }

  /** The bill, return, adjustment or import behind each movement. */
  private async causes(db: TenantDatabase, found: StockMovement[]) {
    const idsOf = (type: StockMovement['refType']) => ({ _id: { $in: [...new Set(found.filter(({ refType }) => refType === type).map(({ refId }) => refId))] } });
    const [sales, returns, adjustments, imports] = await Promise.all([
      db.model(Sale).find(idsOf('sale'), { number: 1, cashierName: 1, cancelled: 1 }).lean(), db.model(SaleReturn).find(idsOf('return'), { number: 1, cashierName: 1, reason: 1 }).lean(),
      db.model(StockAdjustment).find(idsOf('adjustment'), { number: 1, createdByName: 1, reason: 1, reversed: 1 }).lean(), db.model(Import).find(idsOf('import'), { fileName: 1, createdByName: 1 }).lean(),
    ]);
    return ({ type, refType, refId }: StockMovement): Pick<StockMoveView, 'source' | 'undone' | 'refId' | 'number' | 'by' | 'reason'> => {
      const undone = type === 'reversal';
      const same = { source: refType, undone, refId };
      const is = ({ _id }: { _id: string }) => _id === refId;
      if (refType === 'sale') {
        const sale = sales.find(is);
        return { ...same, number: sale?.number ?? '', by: (undone ? sale?.cancelled?.byName : sale?.cashierName) ?? '', reason: undone ? (sale?.cancelled?.reason ?? '') : '' };
      }
      if (refType === 'return') {
        const back = returns.find(is);
        return { ...same, number: back?.number ?? '', by: back?.cashierName ?? '', reason: back?.reason ?? '' };
      }
      if (refType === 'adjustment') {
        const adjustment = adjustments.find(is);
        return { ...same, number: adjustment?.number ?? '', by: (undone ? adjustment?.reversed?.byName : adjustment?.createdByName) ?? '', reason: adjustment?.reason ?? '' };
      }
      // Who undid an import is not saved.
      const file = imports.find(is);
      return { ...same, number: file?.fileName ?? '', by: undone ? '' : (file?.createdByName ?? ''), reason: '' };
    };
  }
}
