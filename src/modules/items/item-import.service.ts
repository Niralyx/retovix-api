import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { checkDto } from '../../common/http/validation';
import { groupBy } from '../../common/utils/group-by';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings } from '../../database/tenant.schemas';
import { type Finish, ImportHandlers, type ImportHandler, type ImportLine, type ImportOptions, type ImportValues, type LineResult } from '../imports/import-handlers';
import type { OpenBusiness } from '../organization/onboarding/setup-progress';
import { variantsWithHistory } from '../stock/stock-ledger';
import { ItemImagesService } from './item-images.service';
import { ItemListsService } from './item-lists.service';
import { ItemDto, type ItemList, type ItemVariantDto, type ItemView } from './items.dto';
import { Product, ProductVariant } from './items.schemas';
import { ItemsService, optionsKey } from './items.service';

/** Import fields that hold a name of one of the lists. */
const LIST_OF: Record<string, ItemList> = { category: 'categories', brand: 'brands', manufacturer: 'manufacturers' };
const ATTRIBUTES = [1, 2, 3];
const CODES = ['ean', 'upc', 'isbn', 'mpn'] as const;
/** What is looked at row by row. All other fields belong to the item. */
const OF_VARIANT = new Set<string>(['sku', 'sellingPrice', 'costPrice', ...CODES, ...ATTRIBUTES.flatMap((n) => [`attribute${n}`, `option${n}`])]);

type ItemInput = Omit<ItemDto, 'variants'> & { variants: ItemVariantDto[] };
interface Shared {
  /** Null for a business without GST or without a default tax. */
  defaultTax: string | null;
  /** Lower case names by import field. */
  known: Record<string, Set<string>>;
}

/** Rows of an import as items. An item is found again by its SKU. */
@Injectable()
export class ItemImport implements ImportHandler, OnModuleInit {
  readonly module = 'items';
  readonly permission = 'item.manage';
  readonly setupStep = 'items';

  constructor(
    private readonly handlers: ImportHandlers, private readonly items: ItemsService, private readonly lists: ItemListsService, private readonly images: ItemImagesService,
  ) {}

  onModuleInit() {
    this.handlers.register(this);
  }

  async check(db: TenantDatabase, keys: string[], names: Record<string, string[]>) {
    const [variants, known] = await Promise.all([db.model(ProductVariant).find({ skuKey: { $in: keys.map((key) => key.toLowerCase()) } }, { skuKey: 1 }).lean(), this.knownNames(db)]);
    return {
      existing: variants.flatMap(({ skuKey }) => skuKey ?? []),
      newNames: Object.fromEntries(Object.entries(names).flatMap(([field, list]) => {
        const missing = list.filter((name) => known[field] && !known[field].has(name.toLowerCase()));
        return missing.length ? [[field, missing]] : [];
      })),
    };
  }

  /** Rows with attributes and the same name are the variants of one item. */
  groupOf(values: ImportValues) {
    return hasVariants(values) ? String(values.name).toLowerCase() : undefined;
  }

  async open(business: OpenBusiness, options: ImportOptions) {
    const settings = await business.db.model(Settings).findById(business.tenant._id).orFail();
    const defaultTax = (settings.taxNumber && settings.tax?.enabled && settings.tax.taxRateId) || null;
    const shared: Shared = { defaultTax, known: await this.knownNames(business.db) };
    return (lines: ImportLine[], finish: Finish) => this.save(business, options, shared, lines, finish);
  }

  async undo(db: TenantDatabase, addedIds: string[], session: ClientSession) {
    const kept = await variantsWithHistory(db, addedIds, session);
    const recordIds = addedIds.filter((id) => !kept.has(id));
    const variants = db.model(ProductVariant);
    const added = await variants.find({ _id: { $in: recordIds } }, { productId: 1 }, { session }).lean();
    const productIds = [...new Set(added.map(({ productId }) => productId))];
    await variants.deleteMany({ _id: { $in: recordIds } }, { session });
    const left = groupBy(await variants.find({ productId: { $in: productIds } }, { productId: 1, options: 1 }, { session }).lean(), ({ productId }) => productId);
    const empty = productIds.filter((id) => !left.has(id));
    await db.model(Product).deleteMany({ _id: { $in: empty } }, { session });
    await this.images.remove(db, empty, session);
    // An item that had variants before keeps those, without the options that only the removed ones used.
    for (const [id, own] of left) {
      const { attributes } = await db.model(Product).findById(id, null, { session }).orFail().lean();
      const used = attributes.map(({ name, options }, i) => ({ name, options: options.filter((option) => own.some((variant) => variant.options[i] === option)) }));
      await db.model(Product).updateOne({ _id: id }, { $set: { attributes: used } }, { session });
    }
    return [...kept];
  }

  private async save(business: OpenBusiness, { duplicates, createNames }: ImportOptions, shared: Shared, lines: ImportLine[], finish: Finish) {
    const { db } = business;
    const skuOf = ({ values }: ImportLine) => String(values.sku ?? '').toLowerCase();
    const found = await db.model(ProductVariant).find({ skuKey: { $in: lines.map(skuOf).filter(Boolean) } }).lean();
    const before = new Map(found.map((variant) => [variant.skuKey ?? '', variant]));
    const results: LineResult[] = [];
    const open = lines.filter((line) => {
      if (duplicates !== 'skip' || !before.has(skuOf(line))) return true;
      results.push({ row: line.row, result: 'skipped', message: `${String(line.values.sku)} is already in Retovix` });
      return false;
    });
    if (!open.length) return finish(results);

    const [productId, another] = [...new Set(found.map((variant) => variant.productId))];
    if (another) throw problem('These variants belong to different items in Retovix');
    const old = productId ? await this.items.find(db, productId) : null;
    const current = productId ? await this.items.view(business, productId) : null;
    const withVariants = lines.some(({ values }) => hasVariants(values));
    if (current && withVariants !== current.attributes.length > 0) {
      throw problem(withVariants ? `In Retovix, ${current.name} has no variants` : `This SKU is a variant of ${current.name}. Fill in its attributes and options too.`);
    }

    const values = this.ofItem(open);
    for (const field of Object.keys(LIST_OF)) {
      if (values[field] !== undefined && !createNames.includes(field) && !shared.known[field]?.has(String(values[field]).toLowerCase())) delete values[field];
    }
    let item = current ? toInput(current) : newItem(values, shared.defaultTax);
    // Skipping leaves the item as it is, also when it gets a new variant.
    const changes = !current || duplicates === 'overwrite';
    if (changes) item = fill(item, values, !withVariants);
    const placed = withVariants ? placeVariants(item, open, (line) => before.get(skuOf(line)), results) : open.map((line) => ({ line, options: [] as string[] }));
    if (!placed.length) return finish(results);

    const checked = await checkDto(ItemDto, item);
    await this.items.save(business, productId ?? newId(), checked, old, {
      active: changes && values.active !== undefined ? values.active === 'active' : undefined,
      alongside: (saved, session) => finish([
        ...results,
        ...placed.map(({ line, options }): LineResult => {
          if (before.has(skuOf(line))) return { row: line.row, result: 'updated' };
          const id = saved.find((variant) => optionsKey(variant.options) === optionsKey(options))?.id;
          return { row: line.row, result: 'added', ...(id && { recordId: id }) };
        }),
      ], session),
    });
  }

  /** The fields that all variants share. Filled in once is enough, but never differently. */
  private ofItem(lines: ImportLine[]) {
    const item: ImportValues = {};
    const from: Record<string, number> = {};
    for (const { row, values } of lines) {
      for (const [key, value] of Object.entries(values)) {
        if (item[key] === undefined) {
          item[key] = value;
          from[key] = row;
        } else if (!OF_VARIANT.has(key) && String(item[key]).toLowerCase() !== String(value).toLowerCase()) {
          throw AppError.onField('VALIDATION_FAILED', key, `Row ${row} is not the same as row ${from[key]}, which is a variant of the same item`);
        }
      }
    }
    return item;
  }

  private async knownNames(db: TenantDatabase) {
    const options = await this.lists.options(db);
    return Object.fromEntries(Object.entries(LIST_OF).map(([field, list]) => [field, new Set(options[list].map(({ name }) => name.toLowerCase()))]));
  }
}

const hasVariants = (values: ImportValues) => ATTRIBUTES.some((n) => values[`attribute${n}`] !== undefined);
const problem = (message: string) => AppError.onField('VALIDATION_FAILED', 'variants', message);

/** The same defaults as the New Item form. */
function newItem(values: ImportValues, defaultTax: string | null): ItemInput {
  return {
    name: '', kind: 'goods', category: null, brand: null, manufacturer: null, unit: null, description: '', images: { front: null, rear: null, others: [] },
    attributes: [], variants: [], sku: '', identifiers: { ean: '', upc: '', isbn: '', mpn: '' },
    forSale: true, sellingPrice: null, mrp: null, salesAccount: 'Sales', salesDescription: '', taxRateId: values.forSale === false ? null : defaultTax, hsnCode: '',
    forPurchase: false, costPrice: null, purchaseAccount: 'Cost of Goods Sold', purchaseDescription: '',
    tracked: values.kind !== 'service', inventoryAccount: 'Inventory Asset', valuation: 'average', reorderPoint: null, returnable: true,
    size: { length: null, width: null, height: null, unit: 'cm', weight: null, weightUnit: 'kg' },
  };
}

function toInput(view: ItemView): ItemInput {
  const item: Partial<ItemView> = { ...view };
  delete item.id;
  delete item.active;
  const variants = view.variants.map(({ options, sku, sellingPrice, costPrice, identifiers }) => ({ options, sku, sellingPrice, costPrice, ...(identifiers && { identifiers }) }));
  return { ...(item as ItemInput), variants };
}

const PLAIN = [
  'name', 'kind', 'category', 'brand', 'manufacturer', 'unit', 'description', 'returnable', 'forSale', 'mrp', 'salesAccount', 'salesDescription', 'hsnCode',
  'forPurchase', 'purchaseAccount', 'purchaseDescription', 'tracked', 'inventoryAccount', 'valuation', 'reorderPoint',
];
const SIZE: Record<string, string> = { length: 'length', width: 'width', height: 'height', dimensionUnit: 'unit', weight: 'weight', weightUnit: 'weightUnit' };

/** Changes only the fields that the file has. The values are checked afterwards, with the rules of the form. */
function fill(item: ItemInput, values: ImportValues, single: boolean): ItemInput {
  const pick = (keys: Record<string, string>) => Object.fromEntries(Object.entries(keys).flatMap(([from, to]) => (values[from] === undefined ? [] : [[to, values[from]]])));
  const same = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, key]));
  const { sellingPrice, costPrice, taxRateId } = values;
  // The price of the item: for variants only when it has none, because each of them can have its own.
  const price = (given: unknown, old: number | null) => (given === undefined || (!single && old !== null) ? old : (given as number));
  return {
    ...item,
    // A price says that the item is sold or bought.
    ...(sellingPrice !== undefined && { forSale: true }), ...(costPrice !== undefined && { forPurchase: true }),
    ...pick(same(PLAIN)),
    sellingPrice: price(sellingPrice, item.sellingPrice), costPrice: price(costPrice, item.costPrice),
    ...(taxRateId !== undefined && { taxRateId: taxRateId === 'none' ? null : String(taxRateId) }),
    ...(single && { ...pick({ sku: 'sku' }), identifiers: { ...item.identifiers, ...pick(same(CODES)) } }),
    size: { ...item.size, ...pick(SIZE) },
  };
}

interface Placed {
  line: ImportLine;
  options: string[];
}

/** Puts the rows into the variants of the item, with new options where needed. Rows that do not fit are written to the results. */
function placeVariants(item: ItemInput, lines: ImportLine[], beforeOf: (line: ImportLine) => ProductVariant | undefined, results: LineResult[]): Placed[] {
  const pairs = ({ values }: ImportLine) => ATTRIBUTES.flatMap((n) => {
    const [name, option] = [values[`attribute${n}`], values[`option${n}`]];
    return name === undefined && option === undefined ? [] : [{ name: String(name ?? ''), option: String(option ?? '') }];
  });
  const lower = (text: string) => text.toLowerCase();
  if (!item.attributes.length) item.attributes = pairs(lines[0] as ImportLine).map(({ name }) => ({ name, options: [] }));
  const names = item.attributes.map(({ name }) => name);

  return lines.flatMap((line): Placed[] => {
    const fail = (message: string) => {
      results.push({ row: line.row, result: 'failed', message });
      return [];
    };
    const given = pairs(line);
    if (given.some(({ name, option }) => !name || !option)) return fail('An attribute needs both a name, such as Size, and an option, such as Small');
    if (given.length !== names.length || names.some((name) => !given.some((pair) => lower(pair.name) === lower(name)))) return fail(`The attributes of ${item.name} are ${names.join(', ')}`);
    const options = item.attributes.map(({ name, options: known }) => {
      const option = given.find((pair) => lower(pair.name) === lower(name))?.option ?? '';
      return known.find((other) => lower(other) === lower(option)) ?? option;
    });

    const { sku, sellingPrice, costPrice } = line.values;
    const old = beforeOf(line);
    if (old && optionsKey(old.options) !== optionsKey(options)) return fail(`In Retovix, ${String(sku)} is the variant ${old.options.join(' / ')}`);
    let variant = item.variants.find((other) => optionsKey(other.options) === optionsKey(options));
    if (variant && !old) return fail(`The variant ${options.join(' / ')} exists already${variant.sku ? ` with the SKU ${variant.sku}` : ''}`);
    if (!variant) {
      item.attributes = item.attributes.map(({ name, options: known }, i) => ({ name, options: [...new Set([...known, options[i] ?? ''])] }));
      variant = { options, sku: String(sku ?? ''), sellingPrice: null, costPrice: null, identifiers: { ean: '', upc: '', isbn: '', mpn: '' } };
      item.variants.push(variant);
    }
    // Empty means: the price of the item.
    if (sellingPrice !== undefined) variant.sellingPrice = sellingPrice === item.sellingPrice ? null : (sellingPrice as number);
    if (costPrice !== undefined) variant.costPrice = costPrice === item.costPrice ? null : (costPrice as number);
    for (const code of CODES) if (variant.identifiers && line.values[code] !== undefined) variant.identifiers[code] = String(line.values[code]);
    return [{ line, options }];
  });
}
