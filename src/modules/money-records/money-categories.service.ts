import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Counter } from '../stock/stock.schemas';
import type { MoneyCategoriesView, MoneyCategoryDto } from './money-records.dto';
import { MoneyCategory, MoneyRecord, type RecordType } from './money-records.schemas';

const FIRST: Record<RecordType, [name: string, description: string][]> = {
  expense: [
    ['Rent', 'Shop, godown and equipment'], ['Salaries', 'Wages, bonus and advances'], ['Electricity', ''], ['Water', ''], ['Phone and Internet', ''], ['Repairs and Maintenance', ''], ['Transport', 'Delivery, fuel and travel'],
    ['Packing Material', 'Bags, boxes and labels'], ['Cleaning', ''], ['Office Supplies', 'Paper, printing and small things'], ['Advertising', ''], ['Bank Charges', 'Also for UPI and card payments'], ['Licences and Fees', ''], ['Tea and Snacks', 'For the team'], ['Other', ''],
  ],
  income: [
    ['Commission', 'For recharges, tickets and agency work'], ['Rent Received', 'For a part of the shop or a shelf'], ['Interest', 'From the bank'], ['Supplier Incentives', 'Rewards and display money of brands'], ['Delivery Charges', 'Not on a bill'],
    ['Scrap Sales', 'Cartons, tins and old paper'], ['Old Equipment Sold', ''], ['Cashback and Rewards', 'Also for UPI and card payments'], ['Insurance Claim', ''], ['Other', ''],
  ],
};
const STOCK_PURCHASE = ['Stock Purchase', 'Goods that you buy to sell'] as const;
const GST_PAYMENT = ['GST Payment', 'GST of your bills that you pay to the government'] as const;
const sameName = { locale: 'en', strength: 2 } as const;
const nameTaken = () => AppError.onField('VALIDATION_FAILED', 'name', 'This name is already in the list');
const isTaken = (error: unknown) => (error as { code?: unknown }).code === 11000;
const orNameTaken = (error: unknown): never => { throw isTaken(error) ? nameTaken() : error; };

@Injectable()
export class MoneyCategoriesService {
  /** The usual ones are made on the first visit. The counter lets two first visits at the same moment wait for each other. */
  async all(db: TenantDatabase, type: RecordType) {
    const find = () => db.model(MoneyCategory).find({ type }).collation(sameName).sort({ name: 1 }).lean();
    const found = await find();
    if (found.length) {
      if (type === 'income' || found.some(({ tax }) => tax)) return found;
      // Shops that began before there was one.
      await db.model(MoneyCategory).updateOne({ type, name: GST_PAYMENT[0] }, { $set: { tax: true, active: true }, $setOnInsert: { _id: newId(), description: GST_PAYMENT[1], stock: false } }, { upsert: true, collation: sameName })
        .catch((error: unknown) => { if (!isTaken(error)) throw error; });
      return find();
    }
    const counter = { _id: `money_categories:${type}` };
    await db.model(Counter).updateOne(counter, { $setOnInsert: { last: 0 } }, { upsert: true, setDefaultsOnInsert: false });
    await db.transaction(async (session) => {
      const { last } = await db.model(Counter).findOneAndUpdate(counter, { $inc: { last: 1 } }, { session, returnDocument: 'after' }).orFail();
      if (last > 1) return;
      const usual = FIRST[type].map(([name, description]) => ({ name, description, stock: false, tax: false }));
      const fixed = type === 'expense' ? [{ name: STOCK_PURCHASE[0], description: STOCK_PURCHASE[1], stock: true, tax: false }, { name: GST_PAYMENT[0], description: GST_PAYMENT[1], stock: false, tax: true }] : [];
      await db.model(MoneyCategory).insertMany([...usual, ...fixed].map((one) => ({ _id: newId(), type, active: true, ...one })), { session });
    });
    return find();
  }

  async list(db: TenantDatabase, type: RecordType): Promise<MoneyCategoriesView> {
    const [categories, used] = await Promise.all([this.all(db, type), db.model(MoneyRecord).aggregate<{ _id: string; records: number }>([{ $match: { type } }, { $group: { _id: '$categoryId', records: { $sum: 1 } } }])]);
    return { categories: categories.map(({ _id, name, description, active, stock, tax = false }) => ({ id: _id, name, description, active, stock, tax, records: used.find((one) => one._id === _id)?.records ?? 0 })) };
  }

  async create(db: TenantDatabase, type: RecordType, input: MoneyCategoryDto) {
    await this.checkName(db, type, input.name, '');
    await db.model(MoneyCategory).create([{ _id: newId(), type, ...input }]).catch(orNameTaken);
    return this.list(db, type);
  }

  /** Records keep the id, so all of them show the new name. */
  async update(db: TenantDatabase, type: RecordType, id: string, input: MoneyCategoryDto) {
    await this.own(db, type, id);
    await this.checkName(db, type, input.name, id);
    await db.model(MoneyCategory).updateOne({ _id: id }, { $set: { ...input } }).catch(orNameTaken);
    return this.list(db, type);
  }

  async remove(db: TenantDatabase, type: RecordType, id: string) {
    await this.own(db, type, id);
    if (await db.model(MoneyRecord).exists({ categoryId: id })) throw new AppError('MONEY_CATEGORY_IN_USE');
    await db.model(MoneyCategory).deleteOne({ _id: id });
    return this.list(db, type);
  }

  private async own(db: TenantDatabase, type: RecordType, id: string) {
    const category = await db.model(MoneyCategory).findOne({ _id: id, type }).lean();
    if (!category) throw new AppError('NOT_FOUND');
    if (category.stock || category.tax) throw new AppError('MONEY_CATEGORY_FIXED');
  }

  private async checkName(db: TenantDatabase, type: RecordType, name: string, id: string) {
    if (await db.model(MoneyCategory).findOne({ type, name, _id: { $ne: id } }).collation(sameName).lean()) throw nameTaken();
  }
}
