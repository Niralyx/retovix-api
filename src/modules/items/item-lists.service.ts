import { Injectable } from '@nestjs/common';
import type { Model } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Unit } from '../../database/tenant.schemas';
import { Sale } from '../sales/sales.schemas';
import { StockBalance } from '../stock/stock.schemas';
import { ITEM_LISTS, type ItemList, type ItemOptionsView, type ItemSetupView, type UnitDto } from './items.dto';
import { Brand, Category, Manufacturer, Product } from './items.schemas';

const LISTS = {
  categories: { type: Category, field: 'categoryId' },
  brands: { type: Brand, field: 'brandId' },
  manufacturers: { type: Manufacturer, field: 'manufacturerId' },
} as const satisfies Record<ItemList, { type: new () => Category; field: keyof Product }>;

const byName = { key: 1 } as const;
const NAME_TAKEN = 'This name is already in the list';
/** A quantity such as 1.5. */
const IN_PARTS = { $not: { $mod: [1000, 0] as [number, number] } };

/** The names that items refer to: categories, brands, manufacturers and units. */
@Injectable()
export class ItemListsService {
  async options(db: TenantDatabase): Promise<ItemOptionsView> {
    const names = async (list: ItemList) => (await this.model(db, list).find().sort(byName).lean()).map(({ _id, name }) => ({ id: _id, name }));
    const [categories, brands, manufacturers, units] = await Promise.all([names('categories'), names('brands'), names('manufacturers'), db.model(Unit).find().sort({ createdAt: 1, _id: 1 }).lean()]);
    return { categories, brands, manufacturers, units: units.map(({ code, name }) => ({ code, name })) };
  }

  async add(db: TenantDatabase, list: string, name: string) {
    const known = knownList(list);
    if (await this.model(db, known).exists({ key: name.toLowerCase() })) throw AppError.onField('VALIDATION_FAILED', 'name', NAME_TAKEN);
    await this.idOf(db, known, name);
    return this.options(db);
  }

  async remove(db: TenantDatabase, list: string, id: string) {
    const known = knownList(list);
    if (await db.model(Product).exists({ [LISTS[known].field]: id })) throw new AppError('NAME_IN_USE');
    const { deletedCount } = await this.model(db, known).deleteOne({ _id: id });
    if (!deletedCount) throw new AppError('NOT_FOUND');
    return this.options(db);
  }

  /** All lists, with the number of items that use each name. */
  async setup(db: TenantDatabase): Promise<ItemSetupView> {
    const usedBy = async (field: keyof Product) =>
      new Map((await db.model(Product).aggregate<{ _id: string; items: number }>([{ $group: { _id: `$${field}`, items: { $sum: 1 } } }])).map(({ _id, items }) => [_id, items]));
    const names = async (list: ItemList) => {
      const [records, used] = await Promise.all([this.model(db, list).find().sort(byName).lean(), usedBy(LISTS[list].field)]);
      return records.map(({ _id, name }) => ({ id: _id, name, items: used.get(_id) ?? 0 }));
    };
    const [categories, brands, manufacturers, units, unitsUsed] = await Promise.all([
      names('categories'), names('brands'), names('manufacturers'), db.model(Unit).find().sort({ createdAt: 1, _id: 1 }).lean(), usedBy('unitCode'),
    ]);
    return { categories, brands, manufacturers, units: units.map(({ _id, code, name, decimals }) => ({ id: _id, name, decimals, items: unitsUsed.get(code) ?? 0 })) };
  }

  /** Items keep the id, so all of them show the new name. */
  async rename(db: TenantDatabase, list: string, id: string, name: string) {
    const records = this.model(db, knownList(list));
    const key = name.toLowerCase();
    if (await records.exists({ key, _id: { $ne: id } })) throw nameTaken();
    const { matchedCount } = await records.updateOne({ _id: id }, { $set: { name, key } }).catch(orNameTaken);
    if (!matchedCount) throw new AppError('NOT_FOUND');
    return this.setup(db);
  }

  async addUnit(db: TenantDatabase, { name, decimals }: UnitDto) {
    await this.requireFreeUnit(db, name);
    await db.model(Unit).create([{ _id: newId(), code: name.toLowerCase(), name, decimals }]).catch(orNameTaken);
    return this.setup(db);
  }

  /** Its code stays: items refer to it. Bills keep the name they were made with. */
  async changeUnit(db: TenantDatabase, id: string, { name, decimals }: UnitDto) {
    const unit = await db.model(Unit).findById(id).lean();
    if (!unit) throw new AppError('NOT_FOUND');
    await this.requireFreeUnit(db, name, id);
    if (decimals < unit.decimals && (await this.isUsedInParts(db, unit.code))) {
      throw AppError.onField('VALIDATION_FAILED', 'decimals', 'Some stock or bills have parts of this unit, such as 1.5, so it must keep allowing them');
    }
    await db.model(Unit).updateOne({ _id: id }, { $set: { name, decimals } });
    return this.setup(db);
  }

  async removeUnit(db: TenantDatabase, id: string) {
    const unit = await db.model(Unit).findById(id).lean();
    if (!unit) throw new AppError('NOT_FOUND');
    if (await db.model(Product).exists({ unitCode: unit.code })) throw new AppError('NAME_IN_USE');
    await db.model(Unit).deleteOne({ _id: id });
    return this.setup(db);
  }

  /** The id of a name, which is added when it is new. Empty for no name. */
  async idOf(db: TenantDatabase, list: ItemList, name: string | null) {
    if (!name) return '';
    const { _id } = await this.model(db, list).findOneAndUpdate(
      { key: name.toLowerCase() }, { $setOnInsert: { _id: newId(), name } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false },
    ).orFail();
    return _id;
  }

  async unitCode(db: TenantDatabase, unit: string | null) {
    if (!unit) return '';
    const wanted = unit.toLowerCase();
    const known = (await db.model(Unit).find().lean()).find(({ code, name }) => code.toLowerCase() === wanted || name.toLowerCase() === wanted);
    if (known) return known.code;
    // Parts of an own unit, such as 1.5 metres, are allowed: nothing is known about it.
    await db.model(Unit).updateOne({ code: wanted }, { $setOnInsert: { _id: newId(), name: unit, decimals: 3 } }, { upsert: true, setDefaultsOnInsert: false });
    return wanted;
  }

  /** Name by id, for the given items only. */
  async names(db: TenantDatabase, list: ItemList, ids: string[]) {
    return new Map((await this.model(db, list).find({ _id: { $in: ids } }).lean()).map(({ _id, name }) => [_id, name]));
  }

  /** Items find a unit by its code or its name, so neither may belong to another unit. */
  private async requireFreeUnit(db: TenantDatabase, name: string, id = '') {
    const wanted = name.toLowerCase();
    const others = await db.model(Unit).find({ _id: { $ne: id } }).lean();
    if (others.some((unit) => unit.code.toLowerCase() === wanted || unit.name.toLowerCase() === wanted)) throw nameTaken();
  }

  /** With whole numbers only, 2.5 in stock could never be sold, and 2.5 sold could never be returned. */
  private async isUsedInParts(db: TenantDatabase, unitCode: string) {
    const products = { $in: await db.model(Product).distinct('_id', { unitCode }) };
    const [stock, sale] = await Promise.all([
      db.model(StockBalance).exists({ productId: products, onHandMilli: IN_PARTS }),
      db.model(Sale).exists({ lines: { $elemMatch: { productId: products, quantityMilli: IN_PARTS } } }),
    ]);
    return Boolean(stock ?? sale);
  }

  private model(db: TenantDatabase, list: ItemList) {
    return db.model(LISTS[list].type) as Model<Category>;
  }
}

const nameTaken = () => AppError.onField('VALIDATION_FAILED', 'name', NAME_TAKEN);
/** Someone else saved the same name in the same moment. */
function orNameTaken(error: unknown): never {
  throw (error as { code?: unknown }).code === 11000 ? nameTaken() : error;
}

function knownList(list: string) {
  const known = ITEM_LISTS.find((name) => name === list);
  if (!known) throw new AppError('NOT_FOUND');
  return known;
}
