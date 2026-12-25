import { Injectable } from '@nestjs/common';
import type { Model } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Unit } from '../../database/tenant.schemas';
import { ITEM_LISTS, type ItemList, type ItemOptionsView } from './items.dto';
import { Brand, Category, Manufacturer, Product } from './items.schemas';

const LISTS = {
  categories: { type: Category, field: 'categoryId' },
  brands: { type: Brand, field: 'brandId' },
  manufacturers: { type: Manufacturer, field: 'manufacturerId' },
} as const satisfies Record<ItemList, { type: new () => Category; field: keyof Product }>;

const byName = { key: 1 } as const;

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
    if (await this.model(db, known).exists({ key: name.toLowerCase() })) throw AppError.onField('VALIDATION_FAILED', 'name', 'This name is already in the list');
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

  private model(db: TenantDatabase, list: ItemList) {
    return db.model(LISTS[list].type) as Model<Category>;
  }
}

function knownList(list: string) {
  const known = ITEM_LISTS.find((name) => name === list);
  if (!known) throw new AppError('NOT_FOUND');
  return known;
}
