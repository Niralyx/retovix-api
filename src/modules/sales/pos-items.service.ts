import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings, Unit } from '../../database/tenant.schemas';
import { ItemImagesService } from '../items/item-images.service';
import { Category, Product, ProductVariant } from '../items/items.schemas';
import { inOrder, ItemsService } from '../items/items.service';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { StockBalance } from '../stock/stock.schemas';
import { discountLimit, limitView, SaleQuotesService, taxState, variantName } from './sale-quotes.service';
import type { PosItemPageView, PosItemsQueryDto, PosItemView, PosScanQueryDto, PosView } from './sales.dto';

const PAGE = 24;
const onSale = { active: true, forSale: true } as const;

/** What the billing screen shows: the items for sale, and one item by its barcode. */
@Injectable()
export class PosItemsService {
  constructor(private readonly items: ItemsService, private readonly images: ItemImagesService, private readonly quotes: SaleQuotesService) {}

  async start(business: CurrentBusinessInfo, sessionId: string): Promise<PosView> {
    const { tenant, db } = business;
    const [{ _id, registerName, branchName }, settings, used] = await Promise.all([this.quotes.session(business, sessionId), db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Product).distinct('categoryId', onSale)]);
    const categories = await db.model(Category).find({ _id: { $in: used } }).sort({ key: 1 }).lean();
    return { sessionId: _id, register: registerName, branch: branchName, categories: categories.map((category) => ({ id: category._id, name: category.name })), tax: taxState(settings), discountLimit: limitView(discountLimit(business, settings)) };
  }

  async list(business: CurrentBusinessInfo, { sessionId, search, categoryId, page }: PosItemsQueryDto): Promise<PosItemPageView> {
    const { db } = business;
    const { branchId } = await this.quotes.session(business, sessionId);
    const filter = { ...onSale, ...(categoryId && { categoryId }), ...(search && await this.items.matching(db, search)) };
    const [total, products] = await Promise.all([
      db.model(Product).countDocuments(filter), db.model(Product).find(filter).collation({ locale: 'en', strength: 2 }).sort({ name: 1, _id: 1 }).skip((page - 1) * PAGE).limit(PAGE).lean(),
    ]);
    const variants = await db.model(ProductVariant).find({ productId: { $in: products.map(({ _id }) => _id) } }).lean();
    const all = products.flatMap((product) => inOrder(variants.filter(({ productId }) => productId === product._id), product.attributes));
    return { items: await this.describe(business, branchId, all, products), total, page, pageSize: PAGE };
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
      return [{
        variantId: variant._id, name: variantName(product, variant), sku: variant.sku, unit: unit?.name ?? '', decimals: unit?.decimals ?? 3, price: price === null ? null : fromMinor(price, digits),
        onHand: product.tracked ? (balances.find(({ variantId }) => variantId === variant._id)?.onHandMilli ?? 0) / 1000 : null, thumbnail: thumbnails.get(product._id) ?? null,
      }];
    });
  }
}
