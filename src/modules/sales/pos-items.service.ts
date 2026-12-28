import { Injectable } from '@nestjs/common';
import type { QueryFilter } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { onDays } from '../../common/http/days';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings, Unit } from '../../database/tenant.schemas';
import { ItemImagesService } from '../items/item-images.service';
import { Category, Product, ProductVariant } from '../items/items.schemas';
import { inOrder, ItemsService } from '../items/items.service';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { dayOf } from '../stock/stock-items.service';
import { StockBalance } from '../stock/stock.schemas';
import { discountLimit, limitView, SaleQuotesService, taxState, variantName } from './sale-quotes.service';
import { Sale } from './sales.schemas';
import type { PosItemPageView, PosItemsQueryDto, PosItemView, PosScanQueryDto, PosView } from './sales.dto';

const PAGE = 24;
/** For items without a reorder point. */
const LOW_MILLI = 5000;
const POPULAR_DAYS = 30;
const onSale = { active: true, forSale: true } as const;

/** The bills of a store on the last full days. */
function recentSales(branchId: string, timezone: string) {
  const day = (ago: number) => dayOf(new Date(Date.now() - ago * 86_400_000), timezone);
  return { branchId, cancelled: null, ...onDays({ from: day(POPULAR_DAYS), to: day(1) }, 'soldAt') };
}

/** What the billing screen shows: the items for sale, and one item by its barcode. */
@Injectable()
export class PosItemsService {
  constructor(private readonly items: ItemsService, private readonly images: ItemImagesService, private readonly quotes: SaleQuotesService) {}

  async start(business: CurrentBusinessInfo, sessionId: string): Promise<PosView> {
    const { tenant, db } = business;
    const [{ _id, registerName, branchName, branchId }, settings, used] = await Promise.all([this.quotes.session(business, sessionId), db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Product).distinct('categoryId', onSale)]);
    const [all, sold] = await Promise.all([db.model(Category).find().sort({ createdAt: 1, _id: 1 }).lean(), db.model(Sale).exists(recentSales(branchId, settings.timezone))]);
    const categories = all.map(({ _id: id, name, key }, color) => ({ id, name, key, color })).filter(({ id }) => used.includes(id)).sort((a, b) => a.key.localeCompare(b.key));
    return { sessionId: _id, register: registerName, branch: branchName, categories: categories.map(({ id, name, color }) => ({ id, name, color })), popular: Boolean(sold), tax: taxState(settings), discountLimit: limitView(discountLimit(business, settings)) };
  }

  async list(business: CurrentBusinessInfo, { sessionId, search, categoryId, popular, page }: PosItemsQueryDto): Promise<PosItemPageView> {
    const { db } = business;
    const { branchId } = await this.quotes.session(business, sessionId);
    const { total, products } = popular ? await this.popular(business, branchId, page) : await this.byName(db, branchId, { ...onSale, ...(categoryId && { categoryId }), ...(search && await this.items.matching(db, search)) }, page);
    const variants = await db.model(ProductVariant).find({ productId: { $in: products.map(({ _id }) => _id) } }).lean();
    const all = products.flatMap((product) => inOrder(variants.filter(({ productId }) => productId === product._id), product.attributes));
    return { items: await this.describe(business, branchId, all, products), total, page, pageSize: PAGE };
  }

  /** By name. What is sold out in this store comes last, also over several pages. */
  private async byName(db: TenantDatabase, branchId: string, filter: QueryFilter<Product>, page: number) {
    const products = db.model(Product);
    const stocked = await this.stocked(db, branchId);
    const there = { $and: [filter, { $or: [{ tracked: false }, { _id: { $in: stocked } }] }] };
    const gone = { $and: [filter, { tracked: true, _id: { $nin: stocked } }] };
    const some = (part: QueryFilter<Product>, skip: number, limit: number) => products.find(part).collation({ locale: 'en', strength: 2 }).sort({ name: 1, _id: 1 }).skip(skip).limit(limit).lean();
    const [first, last] = await Promise.all([products.countDocuments(there), products.countDocuments(gone)]);
    const skip = (page - 1) * PAGE;
    const found = skip < first ? await some(there, skip, PAGE) : [];
    const rest = PAGE - found.length;
    return { total: first + last, products: rest > 0 ? [...found, ...await some(gone, Math.max(0, skip - first), rest)] : found };
  }

  /** On the most bills of the last days. Today does not count: the items keep their places while the shop is open. */
  private async popular({ tenant, db }: CurrentBusinessInfo, branchId: string, page: number) {
    const { timezone } = await db.model(Settings).findById(tenant._id).orFail().lean();
    const [best, stocked] = await Promise.all([
      db.model(Sale).aggregate<{ _id: string }>([
        { $match: recentSales(branchId, timezone) }, { $project: { 'lines.productId': 1 } }, { $unwind: '$lines' }, { $group: { _id: '$lines.productId', bills: { $sum: 1 } } }, { $sort: { bills: -1, _id: 1 } }, { $limit: 4 * PAGE },
      ]), this.stocked(db, branchId),
    ]);
    const products = await db.model(Product).find({ ...onSale, _id: { $in: best.map(({ _id }) => _id) } }).lean();
    const place = new Map(best.map(({ _id }, i) => [_id, i]));
    const isGone = ({ tracked, _id }: Product) => tracked && !stocked.includes(_id);
    const most = products.sort((a, b) => (place.get(a._id) ?? 0) - (place.get(b._id) ?? 0)).slice(0, PAGE);
    return { total: most.length, products: page > 1 ? [] : [...most.filter((one) => !isGone(one)), ...most.filter(isGone)] };
  }

  private stocked(db: TenantDatabase, branchId: string) {
    return db.model(StockBalance).distinct('productId', { branchId, onHandMilli: { $gt: 0 } });
  }

  async scan(business: CurrentBusinessInfo, { sessionId, code }: PosScanQueryDto): Promise<PosItemView> {
    const { db } = business;
    const { branchId } = await this.quotes.session(business, sessionId);
    const variant = code ? await this.byCode(db, code) : null;
    const product = variant && await db.model(Product).findOne({ _id: variant.productId, ...onSale }).lean();
    const [item] = variant && product ? await this.describe(business, branchId, [variant], [product]) : [];
    if (!item) throw new AppError('ITEM_CODE_UNKNOWN');
    return item;
  }

  /** Some scanners read a UPC as an EAN with a 0 in front, others drop that 0. */
  private async byCode(db: TenantDatabase, code: string) {
    const text = code.toUpperCase();
    const codes = [text, ...(/^0\d{12}$/.test(text) ? [text.slice(1)] : /^\d{12}$/.test(text) ? [`0${text}`] : [])];
    const variants = db.model(ProductVariant);
    return await variants.findOne({ barcodes: { $in: codes } }).lean() ?? await variants.findOne({ skuKey: code.toLowerCase() }).lean();
  }

  private async describe({ tenant, db }: CurrentBusinessInfo, branchId: string, variants: ProductVariant[], products: Product[]): Promise<PosItemView[]> {
    const [{ currency }, units, balances, thumbnails] = await Promise.all([
      db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Unit).find().lean(), db.model(StockBalance).find({ branchId, variantId: { $in: variants.map(({ _id }) => _id) } }).lean(),
      this.images.thumbnails(db, products.map(({ _id }) => _id)),
    ]);
    const digits = currencyDigits(currency);
    return variants.flatMap((variant) => {
      const product = products.find(({ _id }) => _id === variant.productId);
      if (!product) return [];
      const unit = units.find(({ code }) => code === product.unitCode);
      const price = variant.sellingMinor ?? product.sellingMinor;
      const onHandMilli = balances.find(({ variantId }) => variantId === variant._id)?.onHandMilli ?? 0;
      return [{
        variantId: variant._id, name: variantName(product, variant), sku: variant.sku, unit: unit?.name ?? '', decimals: unit?.decimals ?? 3, price: price === null ? null : fromMinor(price, digits),
        onHand: product.tracked ? onHandMilli / 1000 : null, thumbnail: thumbnails.get(product._id) ?? null,
        productId: product._id, productName: product.name, option: variant.options.join(' / '), categoryId: product.categoryId, low: product.tracked && onHandMilli <= (product.reorderMilli ?? LOW_MILLI),
      }];
    });
  }
}
