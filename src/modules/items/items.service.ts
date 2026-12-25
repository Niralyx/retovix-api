import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings, TaxRate, Unit } from '../../database/tenant.schemas';
import { type BranchLimit, inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Tenant } from '../organization/access/organization.schemas';
import { saveStep } from '../organization/onboarding/setup-progress';
import { variantsWithHistory } from '../stock/stock-ledger';
import { StockBalance } from '../stock/stock.schemas';
import { ItemImagesService } from './item-images.service';
import { ItemListsService } from './item-lists.service';
import { type ItemDto, type ItemPageView, type ItemQueryDto, type ItemView, MAX_IMAGES } from './items.dto';
import { Product, ProductVariant } from './items.schemas';

/** The step of the first setup that the first item finishes. */
const SETUP_STEP = 'items';
type Business = Pick<CurrentBusinessInfo, 'tenant' | 'db'>;
type VariantInput = Pick<ProductVariant, 'options' | 'sku' | 'ean' | 'upc' | 'isbn' | 'mpn' | 'sellingMinor' | 'costMinor'>;

interface SaveOptions {
  /** Without it an item stays as it is, and a new one is active. */
  active?: boolean | undefined;
  /** Runs in the same transaction, with the saved variants. */
  alongside?: (variants: { id: string; options: string[] }[], session: ClientSession) => Promise<void>;
}

/** Items of a shop, in its own database. */
@Injectable()
export class ItemsService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    private readonly lists: ItemListsService,
    private readonly images: ItemImagesService,
  ) {}

  async list({ tenant, db, branchIds }: Business & BranchLimit, { search, status, page, pageSize }: ItemQueryDto): Promise<ItemPageView> {
    const low = status === 'low' ? await this.lowVariants(db, { branchIds }) : null;
    const filter = { ...(status !== 'all' && { active: status !== 'inactive' }), ...(search && await this.matching(db, search)), ...(low && { $and: [{ _id: { $in: [...low.keys()] } }] }) };
    const [total, products, digits] = await Promise.all([
      db.model(Product).countDocuments(filter),
      db.model(Product).find(filter).collation({ locale: 'en', strength: 2 }).sort({ name: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      this.digits({ tenant, db }),
    ]);
    const ids = products.map(({ _id }) => _id);
    const [variants, categories, units, thumbnails, stock, lowOnes] = await Promise.all([
      db.model(ProductVariant).find({ productId: { $in: ids } }, { productId: 1, sku: 1, sellingMinor: 1, costMinor: 1 }).lean(),
      this.lists.names(db, 'categories', products.map(({ categoryId }) => categoryId)), db.model(Unit).find().lean(), this.images.thumbnails(db, ids),
      db.model(StockBalance).find({ productId: { $in: ids }, ...inBranches({ branchIds }) }, { productId: 1, onHandMilli: 1 }).lean(), low ?? this.lowVariants(db, { branchIds }, ids),
    ]);
    const items = products.map(({ _id, name, kind, active, tracked, categoryId, unitCode, attributes, sellingMinor, costMinor, reorderMilli }) => {
      const own = variants.filter(({ productId }) => productId === _id);
      const lowest = (all: (number | null)[]) => {
        const prices = all.filter((minor) => minor !== null);
        return prices.length ? fromMinor(Math.min(...prices), digits) : null;
      };
      return {
        id: _id, name, kind, active, category: categories.get(categoryId) ?? '', unit: units.find(({ code }) => code === unitCode)?.name ?? '',
        sku: attributes.length ? '' : (own[0]?.sku ?? ''), variantsCount: attributes.length ? own.length : 0,
        sellingPrice: lowest(own.map((variant) => variant.sellingMinor ?? sellingMinor)), costPrice: lowest(own.map((variant) => variant.costMinor ?? costMinor)),
        onHand: tracked ? stock.reduce((sum, { productId, onHandMilli }) => (productId === _id ? sum + onHandMilli : sum), 0) / 1000 : null,
        reorderPoint: reorderMilli === null ? null : reorderMilli / 1000, lowVariants: lowOnes.get(_id) ?? 0,
        thumbnail: thumbnails.get(_id) ?? null,
      };
    });
    return { items, total, page, pageSize };
  }

  async view(business: Business, id: string): Promise<ItemView> {
    const { db } = business;
    const product = await this.find(db, id);
    const [variants, digits, images, category, brand, manufacturer] = await Promise.all([
      db.model(ProductVariant).find({ productId: id }).lean(), this.digits(business), this.images.of(db, id),
      this.lists.names(db, 'categories', [product.categoryId]), this.lists.names(db, 'brands', [product.brandId]), this.lists.names(db, 'manufacturers', [product.manufacturerId]),
    ]);
    const money = (minor: number | null) => (minor === null ? null : fromMinor(minor, digits));
    const attributes = product.attributes.map(({ name, options }) => ({ name, options: [...options] }));
    const [single] = variants;
    const { name, kind, active, description, forSale, salesAccount, salesDescription, hsnCode, forPurchase, purchaseAccount, purchaseDescription, tracked, inventoryAccount, valuation, returnable } = product;
    const { length, width, height, unit, weight, weightUnit } = product.size;
    return {
      id, name, kind, active, description, images, attributes,
      category: category.get(product.categoryId) ?? null, brand: brand.get(product.brandId) ?? null, manufacturer: manufacturer.get(product.manufacturerId) ?? null, unit: product.unitCode || null,
      variants: attributes.length ? inOrder(variants, attributes).map((v) => ({ id: v._id, options: v.options, sku: v.sku, sellingPrice: money(v.sellingMinor), costPrice: money(v.costMinor), identifiers: { ean: v.ean, upc: v.upc, isbn: v.isbn, mpn: v.mpn } })) : [],
      sku: attributes.length ? '' : (single?.sku ?? ''),
      identifiers: attributes.length || !single ? { ean: '', upc: '', isbn: '', mpn: '' } : { ean: single.ean, upc: single.upc, isbn: single.isbn, mpn: single.mpn },
      forSale, sellingPrice: money(product.sellingMinor), mrp: money(product.mrpMinor), salesAccount, salesDescription, taxRateId: product.taxRateId || null, hsnCode,
      forPurchase, costPrice: money(product.costMinor), purchaseAccount, purchaseDescription,
      tracked, inventoryAccount, valuation, reorderPoint: product.reorderMilli === null ? null : product.reorderMilli / 1000, returnable,
      size: { length, width, height, unit, weight, weightUnit },
    };
  }

  async create(business: Business, input: ItemDto) {
    const id = newId();
    await this.save(business, id, input, null);
    await saveStep(this.tenants, business, SETUP_STEP);
    return this.view(business, id);
  }

  async update(business: Business, id: string, input: ItemDto) {
    await this.save(business, id, input, await this.find(business.db, id));
    return this.view(business, id);
  }

  async setActive(business: Business, id: string, active: boolean) {
    const { matchedCount } = await business.db.model(Product).updateOne({ _id: id }, { $set: { active } });
    if (!matchedCount) throw new AppError('NOT_FOUND');
    return this.view(business, id);
  }

  /** Refused once stock was counted. A sold service may go: its bills keep a copy. */
  async remove({ db }: Business, id: string) {
    await this.find(db, id);
    await db.transaction(async (session) => {
      const variantIds = await db.model(ProductVariant).distinct('_id', { productId: id }).session(session);
      if ((await variantsWithHistory(db, variantIds, session)).size) throw new AppError('ITEM_HAS_STOCK');
      await db.model(Product).deleteOne({ _id: id }, { session });
      await db.model(ProductVariant).deleteMany({ productId: id }, { session });
      await this.images.remove(db, [id], session);
    });
    return null;
  }

  /** Checks and saves a new item, or an `old` one. Throws an AppError with the fields that are wrong. */
  async save(business: Business, id: string, input: ItemDto, old: Product | null, { active, alongside }: SaveOptions = {}) {
    const { db } = business;
    const digits = await this.digits(business);
    const goods = input.kind === 'goods';
    const { forSale, forPurchase } = input;
    const tracked = goods && input.tracked;
    const attributes = goods ? input.attributes : [];
    const errors = [...rules(input, attributes), ...(await this.taxProblem(db, input, old)), ...prices(input, digits)];
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    const minor = (amount: number | null, used: boolean) => (used && amount !== null ? toMinor(amount, digits) : null);
    const saved = old ? await db.model(ProductVariant).find({ productId: id }).lean() : [];
    const numbers = (options: string[], given: ItemDto['identifiers'] | undefined) => {
      const { ean = '', upc = '', isbn = '', mpn = '' } = given ?? saved.find((variant) => optionsKey(variant.options) === optionsKey(options)) ?? {};
      return { ean, upc, isbn: isbn.toUpperCase(), mpn };
    };
    const variants: VariantInput[] = attributes.length
      ? input.variants.map(({ options, sku, sellingPrice, costPrice, identifiers }) => ({ options, sku, ...numbers(options, identifiers), sellingMinor: minor(sellingPrice, forSale), costMinor: minor(costPrice, forPurchase) }))
      : [{ options: [], sku: input.sku, ...numbers([], input.identifiers), sellingMinor: null, costMinor: null }];
    const repeated = repeatedText(variants.flatMap(codes));
    if (repeated) throw AppError.onField('VALIDATION_FAILED', 'variants', `Two variants have the barcode ${repeated}`);
    await this.requireFreeCodes(db, id, variants);
    if (saved.length) await this.keepCounted(db, saved, variants, goods, tracked);

    const [categoryId, brandId, manufacturerId, unitCode] = await Promise.all([
      this.lists.idOf(db, 'categories', input.category), this.lists.idOf(db, 'brands', goods ? input.brand : null), this.lists.idOf(db, 'manufacturers', goods ? input.manufacturer : null),
      this.lists.unitCode(db, input.unit),
    ]);
    const product = {
      name: input.name, kind: input.kind, description: input.description, categoryId, brandId, manufacturerId, unitCode, attributes,
      forSale, sellingMinor: minor(input.sellingPrice, forSale), mrpMinor: minor(input.mrp, forSale), salesAccount: input.salesAccount, salesDescription: input.salesDescription,
      taxRateId: input.taxRateId ?? '', hsnCode: input.hsnCode,
      forPurchase, costMinor: minor(input.costPrice, forPurchase), purchaseAccount: input.purchaseAccount, purchaseDescription: input.purchaseDescription,
      tracked, inventoryAccount: tracked ? input.inventoryAccount : '', valuation: input.valuation,
      reorderMilli: tracked && input.reorderPoint !== null ? Math.round(input.reorderPoint * 1000) : null, returnable: input.returnable, size: input.size,
      ...(active !== undefined && { active }),
    };
    try {
      await db.transaction(async (session) => {
        await db.model(Product).updateOne({ _id: id }, { $set: product }, { upsert: !old, session });
        const model = db.model(ProductVariant);
        // A variant keeps its id as long as its options stay: stock and sales will refer to it.
        const before = await model.find({ productId: id }, { options: 1, createdAt: 1 }, { session }).lean();
        await model.deleteMany({ productId: id }, { session });
        const inserted = await model.insertMany(variants.map((variant) => {
          const same = before.find(({ options }) => optionsKey(options) === optionsKey(variant.options));
          const barcodes = codes(variant);
          return {
            _id: same?._id ?? newId(), ...(same && { createdAt: same.createdAt }), productId: id, ...variant,
            ...(variant.sku && { skuKey: variant.sku.toLowerCase() }), ...(barcodes.length && { barcodes }),
          };
        }), { session });
        await this.images.attach(db, id, input.images, session);
        await alongside?.(inserted.map(({ _id, options }) => ({ id: _id, options })), session);
      });
    } catch (error) {
      // Someone saved the same code a moment ago: say which one.
      if ((error as { code?: unknown }).code === 11000) await this.requireFreeCodes(db, id, variants);
      throw error;
    }
  }

  /** What has a stock history stays countable. */
  private async keepCounted(db: TenantDatabase, saved: ProductVariant[], variants: VariantInput[], goods: boolean, tracked: boolean) {
    const counted = await variantsWithHistory(db, saved.map(({ _id }) => _id));
    if (!counted.size) return;
    if (!goods) throw AppError.onField('VALIDATION_FAILED', 'kind', 'This item has a stock history, so it cannot become a service');
    if (!tracked) throw AppError.onField('VALIDATION_FAILED', 'tracked', 'This item has a stock history, so its stock must stay tracked');
    const gone = saved.find(({ _id, options }) => counted.has(_id) && !variants.some((variant) => optionsKey(variant.options) === optionsKey(options)));
    if (gone) throw AppError.onField('VALIDATION_FAILED', 'variants', gone.options.length ? `${gone.options.join(' / ')} has a stock history, so it must stay` : 'This item has a stock history, so it cannot get variants. Add a new item for them.');
  }

  private async requireFreeCodes(db: TenantDatabase, id: string, variants: VariantInput[]) {
    const single = variants.length === 1 && !variants[0]?.options.length;
    const skus = variants.flatMap(({ sku }) => (sku ? [sku.toLowerCase()] : []));
    const barcodes = variants.flatMap(codes);
    const taken = await db.model(ProductVariant).find({ productId: { $ne: id }, $or: [{ skuKey: { $in: skus } }, { barcodes: { $in: barcodes } }] }).limit(20).lean();
    if (!taken.length) return;
    const errors: FieldError[] = [];
    const sku = taken.find(({ skuKey }) => skuKey && skus.includes(skuKey))?.sku;
    if (sku) errors.push({ field: single ? 'sku' : 'variants', message: `Another item has the SKU ${sku}` });
    const used = (code: string) => taken.some((other) => other.barcodes?.includes(code));
    if (single) {
      for (const type of ['ean', 'upc', 'isbn'] as const) if (used(variants[0]?.[type] ?? '')) errors.push({ field: `identifiers.${type}`, message: 'Another item has this barcode' });
    } else {
      const barcode = barcodes.find(used);
      if (barcode) errors.push({ field: 'variants', message: `Another item has the barcode ${barcode}` });
    }
    throw new AppError('VALIDATION_FAILED', { errors });
  }

  private async taxProblem(db: TenantDatabase, { taxRateId }: ItemDto, old: Product | null): Promise<FieldError[]> {
    if (!taxRateId || taxRateId === old?.taxRateId) return [];
    return (await db.model(TaxRate).exists({ _id: taxRateId, active: { $ne: false } })) ? [] : [{ field: 'taxRateId', message: 'Select an active tax' }];
  }

  /** Items by name, SKU or barcode. */
  /** Active items with variants at or below the reorder point, and how many. A variant without any stock record has 0. */
  private async lowVariants(db: TenantDatabase, limit: BranchLimit, ids?: string[]) {
    const products = await db.model(Product).find({ ...(ids && { _id: { $in: ids } }), active: true, tracked: true, reorderMilli: { $ne: null } }, { reorderMilli: 1 }).lean();
    const points = new Map(products.map(({ _id, reorderMilli }) => [_id, reorderMilli ?? 0]));
    const wanted = { productId: { $in: [...points.keys()] } };
    const [variants, stock] = await Promise.all([
      db.model(ProductVariant).find(wanted, { productId: 1 }).lean(),
      db.model(StockBalance).aggregate<{ _id: string; onHand: number }>([{ $match: { ...wanted, ...inBranches(limit) } }, { $group: { _id: '$variantId', onHand: { $sum: '$onHandMilli' } } }]),
    ]);
    const onHand = new Map(stock.map((one) => [one._id, one.onHand]));
    const low = new Map<string, number>();
    for (const { _id, productId } of variants) if ((onHand.get(_id) ?? 0) <= (points.get(productId) ?? 0)) low.set(productId, (low.get(productId) ?? 0) + 1);
    return low;
  }

  async matching(db: TenantDatabase, search: string) {
    const text = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const variants = await db.model(ProductVariant).find({ $or: [{ skuKey: new RegExp(`^${text.toLowerCase()}`) }, { barcodes: search.toUpperCase() }] }, { productId: 1 }).limit(500).lean();
    return { $or: [{ name: new RegExp(text, 'i') }, { _id: { $in: variants.map(({ productId }) => productId) } }] };
  }

  async find(db: TenantDatabase, id: string) {
    const product = await db.model(Product).findById(id).lean();
    if (!product) throw new AppError('NOT_FOUND');
    return product;
  }

  private async digits({ tenant, db }: Business) {
    return currencyDigits((await db.model(Settings).findById(tenant._id).orFail()).currency);
  }
}

/** In the order of the options: S, M, L. */
export function inOrder<T extends Pick<ProductVariant, 'options'>>(variants: T[], attributes: Product['attributes']) {
  const place = ({ options }: T) => options.reduce((sum, option, i) => sum * 1000 + (attributes[i]?.options.indexOf(option) ?? 0), 0);
  return [...variants].sort((a, b) => place(a) - place(b));
}
const codes = ({ ean, upc, isbn }: VariantInput) => [...new Set([ean, upc, isbn].filter(Boolean))];
const repeatedText = (texts: string[]) => texts.find((text, i) => texts.indexOf(text) !== i);
export const optionsKey = (options: string[]) => JSON.stringify(options.map((option) => option.toLowerCase()));

/** Rules between the fields. */
function rules({ kind, unit, forSale, forPurchase, sellingPrice, mrp, costPrice, variants, images }: ItemDto, attributes: ItemDto['attributes']): FieldError[] {
  const errors: FieldError[] = [];
  const problem = (field: string, message: string) => void errors.push({ field, message });
  if (kind === 'goods' && !unit) problem('unit', 'Select a unit');
  if (!forSale && !forPurchase) problem('forSale', 'Choose sales or purchase information, or both');
  if (forSale && sellingPrice === null) problem('sellingPrice', 'Enter the selling price');
  if (forSale && sellingPrice !== null && mrp !== null && sellingPrice > mrp) problem('sellingPrice', 'The selling price cannot be higher than the MRP');
  if (forPurchase && costPrice === null) problem('costPrice', 'Enter the cost price');
  const pictures = [images.front, images.rear, ...images.others].filter((image) => image !== null);
  if (pictures.length > MAX_IMAGES || new Set(pictures).size < pictures.length) problem('images', `Add up to ${MAX_IMAGES} different pictures`);
  if (!attributes.length) return errors;

  if (new Set(attributes.map(({ name }) => name.toLowerCase())).size < attributes.length) problem('attributes', 'Two attributes have the same name');
  if (!variants.length) problem('variants', 'Add at least one variant');
  if (variants.some(({ options }) => options.length !== attributes.length || options.some((option, i) => !attributes[i]?.options.includes(option)))) problem('variants', 'The variants do not match the attributes');
  if (new Set(variants.map(({ options }) => optionsKey(options))).size < variants.length) problem('variants', 'Two variants are the same');
  const skus = variants.map(({ sku }) => sku.toLowerCase()).filter(Boolean);
  const repeated = repeatedText(skus);
  if (repeated) problem('variants', `Two variants have the SKU ${variants.find(({ sku }) => sku.toLowerCase() === repeated)?.sku ?? ''}`);
  if (forSale && mrp !== null && variants.some((variant) => variant.sellingPrice !== null && variant.sellingPrice > mrp)) problem('variants', 'The selling price of a variant cannot be higher than the MRP');
  return errors;
}

function prices({ sellingPrice, mrp, costPrice, variants }: ItemDto, digits: number): FieldError[] {
  const message = digits ? `Use at most ${digits} digits after the point` : 'Use a whole number';
  const wrong = (amount: number | null) => amount !== null && !fitsCurrency(amount, digits);
  return [
    ...Object.entries({ sellingPrice, mrp, costPrice }).flatMap(([field, amount]) => (wrong(amount) ? [{ field, message }] : [])),
    ...(variants.some((variant) => wrong(variant.sellingPrice) || wrong(variant.costPrice)) ? [{ field: 'variants', message }] : []),
  ];
}
