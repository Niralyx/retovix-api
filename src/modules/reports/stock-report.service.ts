import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { groupBy } from '../../common/utils/group-by';
import { Branch, Settings } from '../../database/tenant.schemas';
import { Category, Product, ProductVariant } from '../items/items.schemas';
import { describeItems, today } from '../stock/stock-items.service';
import { mulDiv } from '../stock/stock-ledger';
import { StockBalance, StockMovement } from '../stock/stock.schemas';
import { moneyOf, type ReportBusiness, storesOf, sum } from './report-query';
import type { StockReportQueryDto, StockReportView } from './shop-reports.dto';

const MOST_ITEMS = 500;

interface Held { branchId: string; variantId: string; productId: string; quantityMilli: number; valueMinor: number }

/** What the goods in stock cost the shop. */
@Injectable()
export class StockReportService {
  async stock(business: ReportBusiness, query: StockReportQueryDto): Promise<StockReportView> {
    const { db, tenant } = business;
    const { currency, timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    const now = today(timezone);
    if (query.date > now) throw AppError.onField('VALIDATION_FAILED', 'date', 'This day has not come yet');
    const held = await (query.date === now ? this.now(business, query) : this.before(business, query));
    const [variants, products, categories, branches] = await Promise.all([
      db.model(ProductVariant).find({ _id: { $in: [...new Set(held.map(({ variantId }) => variantId))] } }).lean(), db.model(Product).find({ _id: { $in: [...new Set(held.map(({ productId }) => productId))] } }).lean(),
      db.model(Category).find().lean(), db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(),
    ]);
    const money = moneyOf(currency);
    const described = new Map((await describeItems(db, variants, products)).map((item) => [item.variantId, item]));
    const categoryOf = new Map(products.map(({ _id, categoryId }) => [_id, categoryId ?? '']));
    const part = (name: string, all: Held[]) => ({ name, items: new Set(all.map(({ variantId }) => variantId)).size, value: money(sum(all, 'valueMinor')) });
    const byStore = groupBy(held, ({ branchId }) => branchId);
    const items = [...groupBy(held, ({ variantId }) => variantId)].map(([variantId, all]) => ({ variantId, quantityMilli: sum(all, 'quantityMilli'), valueMinor: sum(all, 'valueMinor') })).sort((a, b) => b.valueMinor - a.valueMinor || a.variantId.localeCompare(b.variantId));
    return {
      value: money(sum(held, 'valueMinor')),
      stores: branches.flatMap(({ _id, name }) => { const all = byStore.get(_id); return all ? [part(name, all)] : []; }),
      categories: [...groupBy(held, ({ productId }) => categoryOf.get(productId) ?? '')].map(([id, all]) => part(categories.find(({ _id }) => _id === id)?.name ?? '', all)).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)),
      items: items.slice(0, MOST_ITEMS).map(({ variantId, quantityMilli, valueMinor }) => {
        const { name = '', sku = '', unit = '' } = described.get(variantId) ?? {};
        return { variantId, name, sku, unit, quantity: quantityMilli / 1000, unitCost: money(mulDiv(valueMinor, 1000, quantityMilli)), value: money(valueMinor) };
      }),
      total: items.length, withoutCost: items.filter(({ valueMinor }) => valueMinor === 0).length,
    };
  }

  private async now(business: ReportBusiness, query: StockReportQueryDto): Promise<Held[]> {
    const found = await business.db.model(StockBalance).find({ ...storesOf(business, query), onHandMilli: { $gt: 0 } }).lean();
    return found.map(({ branchId, variantId, productId, onHandMilli, valueMinor }) => ({ branchId, variantId, productId, quantityMilli: onHandMilli, valueMinor }));
  }

  /** Everything that came in and went out until then. */
  private before(business: ReportBusiness, query: StockReportQueryDto) {
    return business.db.model(StockMovement).aggregate<Held>([
      { $match: { ...storesOf(business, query), date: { $lte: query.date } } },
      { $group: { _id: { branchId: '$branchId', variantId: '$variantId' }, productId: { $first: '$productId' }, quantityMilli: { $sum: '$quantityMilli' }, valueMinor: { $sum: '$valueMinor' } } },
      // Less than 0: it was sold before its stock was entered for an earlier day.
      { $match: { quantityMilli: { $gt: 0 } } }, { $project: { _id: 0, branchId: '$_id.branchId', variantId: '$_id.variantId', productId: 1, quantityMilli: 1, valueMinor: { $max: ['$valueMinor', 0] } } },
    ]);
  }
}
