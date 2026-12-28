import { Injectable } from '@nestjs/common';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, Settings, Unit } from '../../database/tenant.schemas';
import { Product, ProductVariant } from '../items/items.schemas';
import { inOrder, ItemsService } from '../items/items.service';
import { type BranchLimit, mayUseBranch, requireBranch } from '../organization/access/branch-access';
import type { OpenBusiness } from '../organization/onboarding/setup-progress';
import { mulDiv } from './stock-ledger';
import type { StockOptionsView, StockPageView, StockQueryDto } from './stock.dto';
import { StockBalance } from './stock.schemas';

const PAGE = 20;
const NO_CASE = { locale: 'en', strength: 2 } as const;

/** Something that is counted: a variant with what it needs from its item. */
export interface StockItem {
  variantId: string;
  productId: string;
  name: string;
  sku: string;
  unit: string;
  decimals: number;
  costMinor: number | null;
}

/** Which items have stock, and how much. */
@Injectable()
export class StockItemsService {
  constructor(private readonly items: ItemsService) {}

  async options(business: OpenBusiness & BranchLimit): Promise<StockOptionsView> {
    const [branches, { timezone }] = await Promise.all([business.db.model(Branch).find({ active: { $ne: false } }).sort({ createdAt: 1, _id: 1 }).lean(), this.settings(business)]);
    return { branches: branches.filter(({ _id }) => mayUseBranch(business, _id)).map(({ _id, name }) => ({ id: _id, name })), today: today(timezone) };
  }

  /** For choosing an item. A search for one SKU or barcode finds only that variant. */
  async list(business: OpenBusiness & BranchLimit, { branchId, search, page }: StockQueryDto): Promise<StockPageView> {
    requireBranch(business, branchId);
    const { db } = business;
    const filter = { active: true, tracked: true, ...(search && await this.items.matching(db, search)) };
    const [total, products, { currency }] = await Promise.all([
      db.model(Product).countDocuments(filter),
      db.model(Product).find(filter).collation(NO_CASE).sort({ name: 1, _id: 1 }).skip((page - 1) * PAGE).limit(PAGE).lean(),
      this.settings(business),
    ]);
    const all = await db.model(ProductVariant).find({ productId: { $in: products.map(({ _id }) => _id) } }).lean();
    const text = search.toLowerCase();
    const wanted = products.flatMap((product) => {
      const own = inOrder(all.filter(({ productId }) => productId === product._id), product.attributes);
      const exact = own.filter(({ skuKey, barcodes }) => skuKey?.startsWith(text) || barcodes?.includes(search.toUpperCase()));
      return text && !product.name.toLowerCase().includes(text) ? exact : own;
    });
    const [items, balances] = await Promise.all([describeItems(db, wanted, products), db.model(StockBalance).find({ branchId, variantId: { $in: wanted.map(({ _id }) => _id) } }).lean()]);
    const digits = currencyDigits(currency);
    return {
      total, page, pageSize: PAGE,
      items: items.map(({ variantId, name, sku, unit, decimals, costMinor }) => {
        const { onHandMilli = 0, valueMinor = 0 } = balances.find((balance) => balance.variantId === variantId) ?? {};
        const cost = onHandMilli > 0 ? mulDiv(valueMinor, 1000, onHandMilli) : costMinor;
        return { variantId, name, sku, unit, decimals, onHand: onHandMilli / 1000, unitCost: cost === null ? null : fromMinor(cost, digits) };
      }),
    };
  }

  /** The ones that are counted. Services and items without stock tracking are missing in the answer. */
  async find(db: TenantDatabase, variantIds: string[]) {
    const variants = await db.model(ProductVariant).find({ _id: { $in: variantIds } }).lean();
    const products = await db.model(Product).find({ _id: { $in: variants.map(({ productId }) => productId) }, tracked: true }).lean();
    return new Map((await describeItems(db, variants, products)).map((item) => [item.variantId, item]));
  }

  async settings({ tenant, db }: OpenBusiness) {
    return db.model(Settings).findById(tenant._id).orFail().lean();
  }
}

/** Names and units of variants, in the same order. */
export async function describeItems(db: TenantDatabase, variants: ProductVariant[], products: Product[]): Promise<StockItem[]> {
  const units = new Map((await db.model(Unit).find().lean()).map((unit) => [unit.code, unit]));
  const byId = new Map(products.map((product) => [product._id, product]));
  return variants.flatMap(({ _id, productId, options, sku, costMinor }) => {
    const product = byId.get(productId);
    if (!product) return [];
    const unit = units.get(product.unitCode ?? '');
    return [{
      variantId: _id, productId, name: options.length ? `${product.name} (${options.join(' / ')})` : product.name, sku,
      unit: unit?.name ?? '', decimals: unit?.decimals ?? 3, costMinor: costMinor ?? product.costMinor,
    }];
  });
}

/** The business day, YYYY-MM-DD. */
export const today = (timezone: string) => dayOf(new Date(), timezone);
export const dayOf = (moment: Date, timezone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(moment);

/** What is wrong with a quantity of this item, if something is. */
export function quantityProblem(quantity: number, { decimals, unit }: Pick<StockItem, 'decimals' | 'unit'>) {
  if (Number(quantity.toFixed(decimals)) === quantity) return undefined;
  return decimals ? `Use at most ${decimals} digits after the point` : `Use a whole number${unit ? ` for the unit ${unit}` : ''}`;
}
