import { Injectable } from '@nestjs/common';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { Settings } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { describeItems } from '../stock/stock-items.service';
import { Counter, StockBalance } from '../stock/stock.schemas';
import type { ItemLabelQueryDto, ItemLabelView } from './item-labels.dto';
import { Product, ProductVariant } from './items.schemas';
import { inOrder, ItemsService } from './items.service';

type Business = Pick<CurrentBusinessInfo, 'tenant' | 'db' | 'branchIds'>;
const MOST_PRODUCTS = 20;
const COUNTER = { _id: 'barcodes' };

/** What is printed on the labels of items. */
@Injectable()
export class ItemLabelsService {
  constructor(private readonly items: ItemsService) {}

  /** For choosing. A SKU or barcode finds only that variant. */
  async list(business: Business, { search, itemId }: ItemLabelQueryDto): Promise<ItemLabelView[]> {
    const { db } = business;
    const filter = { active: true, ...(itemId && { _id: itemId }), ...(search && await this.items.matching(db, search)) };
    const products = await db.model(Product).find(filter).collation({ locale: 'en', strength: 2 }).sort({ name: 1, _id: 1 }).limit(MOST_PRODUCTS).lean();
    const all = await db.model(ProductVariant).find({ productId: { $in: products.map(({ _id }) => _id) } }).lean();
    const text = search.toLowerCase();
    return this.describe(business, products.flatMap((product) => {
      const own = inOrder(all.filter(({ productId }) => productId === product._id), product.attributes);
      return product.name.toLowerCase().includes(text) ? own : own.filter(({ skuKey, barcodes }) => skuKey?.startsWith(text) || barcodes?.includes(search.toUpperCase()));
    }), products);
  }

  /** Gives a number of the shop itself to those without a barcode. Others stay as they are. */
  async makeBarcodes(business: Business, variantIds: string[]): Promise<ItemLabelView[]> {
    const { db } = business;
    await db.model(Counter).updateOne(COUNTER, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false });
    await db.transaction(async (session) => {
      const model = db.model(ProductVariant);
      const without = await model.find({ _id: { $in: variantIds }, barcodes: { $exists: false } }, { _id: 1 }, { session }).lean();
      for (const { _id } of without) {
        let ean: string;
        do {
          const { last } = await db.model(Counter).findOneAndUpdate(COUNTER, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
          ean = shopEan(last);
        } while (await model.exists({ barcodes: ean }).session(session));
        await model.updateOne({ _id, barcodes: { $exists: false } }, { $set: { ean, barcodes: [ean] } }, { session });
      }
    });
    const variants = await db.model(ProductVariant).find({ _id: { $in: variantIds } }).lean();
    return this.describe(business, variants, await db.model(Product).find({ _id: { $in: variants.map(({ productId }) => productId) } }).lean());
  }

  private async describe({ tenant, db, branchIds }: Business, variants: ProductVariant[], products: Product[]): Promise<ItemLabelView[]> {
    const [{ currency }, described, balances] = await Promise.all([
      db.model(Settings).findById(tenant._id).orFail().lean(), describeItems(db, variants, products),
      db.model(StockBalance).find({ variantId: { $in: variants.map(({ _id }) => _id) }, ...inBranches({ branchIds }) }, { variantId: 1, onHandMilli: 1 }).lean(),
    ]);
    const digits = currencyDigits(currency);
    const money = (minor: number | null | undefined) => (minor === null || minor === undefined ? null : fromMinor(minor, digits));
    const [variantOf, productOf] = [new Map(variants.map((one) => [one._id, one])), new Map(products.map((one) => [one._id, one]))];
    return described.flatMap(({ variantId, productId, name, sku, unit, decimals }) => {
      const [variant, product] = [variantOf.get(variantId), productOf.get(productId)];
      if (!variant || !product) return [];
      const onHand = balances.reduce((sum, one) => (one.variantId === variantId ? sum + one.onHandMilli : sum), 0) / 1000;
      return [{
        variantId, name, sku, barcode: variant.ean || variant.upc || variant.isbn, unit, decimals,
        price: product.forSale ? money(variant.sellingMinor ?? product.sellingMinor) : null, mrp: money(product.mrpMinor), onHand: product.tracked ? onHand : null,
      }];
    });
  }
}

/** Numbers that start with 200 are free for use inside a shop. The last digit checks the others. */
export function shopEan(number: number) {
  const digits = `200${String(number).padStart(9, '0')}`;
  const sum = [...digits].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}
