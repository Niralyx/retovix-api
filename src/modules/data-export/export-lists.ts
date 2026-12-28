import type { Address } from '../../database/address.schema';
import type { BaseRecord } from '../../database/base.schema';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, Settings, Staff, TaxRate, Unit } from '../../database/tenant.schemas';
import { MoneyAccount } from '../accounts/accounts.schemas';
import { Customer } from '../customers/customers.schemas';
import { Brand, Category, Manufacturer, Product, ProductVariant } from '../items/items.schemas';
import { MoneyCategory, MoneyRecord, type RecordType } from '../money-records/money-records.schemas';
import { MoneyTransfer } from '../money-transfers/money-transfers.schemas';
import { RegisterSession } from '../registers/registers.schemas';
import { Payment, Sale, type SaleCustomer, type SaleLine, SaleReturn } from '../sales/sales.schemas';
import { StockAdjustment, StockBalance, StockMovement } from '../stock/stock.schemas';

export type Cell = string | number | null;
export interface ExportContext {
  db: TenantDatabase;
  /** Of a stored amount. */
  money: (minor: number | null) => number | null;
  /** 2026-04-01 14:30:00, in the timezone of the business */
  time: (at: Date | null) => string;
}
export interface ExportList {
  id: string;
  name: string;
  columns: string[];
  type: new () => BaseRecord;
  /** Leaves out the others of a collection that has more than one list. */
  filter: { type?: RecordType };
  rows: (records: never[], context: ExportContext) => Cell[][] | Promise<Cell[][]>;
}
const list = <T extends BaseRecord>(id: string, name: string, type: new () => T, columns: string[], rows: (records: T[], context: ExportContext) => Cell[][] | Promise<Cell[][]>, filter: ExportList['filter'] = {}): ExportList => ({ id, name, type, columns, rows, filter });

const quantity = (milli: number | null) => (milli === null ? null : milli / 1000);
const yes = (value: boolean) => (value ? 'Yes' : 'No');
const place = ({ street, line2, city, state, postalCode, country }: Address): Cell[] => [street, line2, city, state, postalCode, country];
const buyer = (customer: SaleCustomer | null): Cell[] => [customer?.name ?? '', customer?.phone ?? '', customer?.taxNumber ?? '', customer?.address ?? ''];

/** Finds the records that others refer to. An empty text for one that is gone. */
async function lookup<T extends BaseRecord>(db: TenantDatabase, type: new () => T, ids: (string | undefined)[]) {
  const found = await db.model(type).find({ _id: { $in: [...new Set(ids.filter(Boolean))] } }).lean<T[]>();
  return new Map(found.map((one) => [one._id, one]));
}
async function variantsOf(db: TenantDatabase, records: { variantId: string; productId: string }[]) {
  const [variants, products] = await Promise.all([lookup(db, ProductVariant, records.map(({ variantId }) => variantId)), lookup(db, Product, records.map(({ productId }) => productId))]);
  return ({ variantId, productId }: { variantId: string; productId: string }) => {
    const variant = variants.get(variantId);
    return { item: [products.get(productId)?.name ?? '', variant?.options.join(' / ') ?? '', variant?.sku ?? ''], unitCode: products.get(productId)?.unitCode ?? '' };
  };
}

const LINE = ['Item', 'SKU', 'HSN code', 'Quantity', 'Unit', 'Price', 'Discount', 'Taxable amount', 'Tax', 'Tax rate %', 'Tax amount', 'Total', 'Cost'];
const line = ({ name, sku, hsnCode, quantityMilli, unit, priceMinor, discountMinor, taxableMinor, taxName, rateBps, taxMinor, totalMinor, costMinor }: Omit<SaleLine, 'returnedMilli'>, money: ExportContext['money']): Cell[] =>
  [name, sku, hsnCode, quantity(quantityMilli), unit, money(priceMinor), money(discountMinor), money(taxableMinor), taxName, rateBps / 100, money(taxMinor), money(totalMinor), money(costMinor)];
const BUYER = ['Customer', 'Customer phone', 'Customer GSTIN / tax number', 'Customer address'];
const PLACE = ['Address line 1', 'Address line 2', 'City', 'State', 'Postal code', 'Country'];

const categoryList = (type: RecordType, name: string) => list(`${type}-categories`, name, MoneyCategory, ['Name', 'Description', 'Active'], (all) => all.map(({ name: one, description, active }) => [one, description, yes(active)]), { type });
const recordList = (type: RecordType, name: string, account: string) => list(type === 'expense' ? 'expenses' : type, name, MoneyRecord, ['Number', 'Date', 'Name', 'Category', 'Description', 'Amount', 'Store', account, 'Register', 'Status', 'Added by', 'Approved by', 'Reversed', 'Reason'], async (all, { db, money, time }) => {
  const [categories, stores, accounts] = await Promise.all([lookup(db, MoneyCategory, all.map((one) => one.categoryId)), lookup(db, Branch, all.map((one) => one.branchId)), lookup(db, MoneyAccount, all.map((one) => one.accountId))]);
  return all.map((one) => [
    one.number, one.date, one.name, categories.get(one.categoryId)?.name ?? '', one.note, money(one.amountMinor), stores.get(one.branchId)?.name ?? '', accounts.get(one.accountId)?.name ?? '', one.registerName, one.status,
    one.createdByName, one.approvedByName, time(one.reversed?.at ?? null), one.reversed?.reason ?? '',
  ]);
}, { type });

/** Everything a shop has entered, as the sheets of one file. Without pictures, passwords and internal ids. */
export const EXPORT_LISTS: ExportList[] = [
  list('business', 'Business', Settings, ['Name', 'Legal name', 'Email', 'Phone', 'Website', ...PLACE, 'GSTIN / tax number', 'Currency', 'Timezone'], (all) =>
    all.map(({ businessName, legalName, email, phone, website, address, taxNumber, currency, timezone }) => [businessName, legalName, email, phone, website, ...place(address), taxNumber, currency, timezone])),
  list('stores', 'Stores', Branch, ['Name', 'Code', 'Open', 'Phone', ...PLACE, 'GSTIN / tax number', 'Opens', 'Closes', 'Open days'], (all) =>
    all.map(({ name, code, active, phone, address, taxNumber, openTime, closeTime, workingDays }) => [name, code, yes(active), phone, ...place(address), taxNumber, openTime, closeTime, workingDays.join(', ')])),
  list('staff', 'Staff', Staff, ['Name', 'Active'], (all) => all.map(({ name, active }) => [name, yes(active)])),
  list('items', 'Items', Product, ['Item', 'Variant', 'SKU', 'EAN', 'UPC', 'ISBN', 'MPN', 'Kind', 'Active', 'Category', 'Brand', 'Manufacturer', 'Unit', 'Selling price', 'MRP', 'Cost price', 'Tax', 'HSN code', 'Stock counted', 'Reorder point', 'Description'],
    async (all, { db, money }) => {
      const [variants, categories, brands, manufacturers, taxes, units] = await Promise.all([
        db.model(ProductVariant).find({ productId: { $in: all.map(({ _id }) => _id) } }).lean(), lookup(db, Category, all.map((one) => one.categoryId)), lookup(db, Brand, all.map((one) => one.brandId)),
        lookup(db, Manufacturer, all.map((one) => one.manufacturerId)), lookup(db, TaxRate, all.map((one) => one.taxRateId)), db.model(Unit).find().lean(),
      ]);
      const own = new Map<string, ProductVariant[]>();
      for (const variant of variants) own.set(variant.productId, [...(own.get(variant.productId) ?? []), variant]);
      return all.flatMap((one) => (own.get(one._id) ?? []).map((variant) => [
        one.name, variant.options.join(' / '), variant.sku, variant.ean, variant.upc, variant.isbn, variant.mpn, one.kind, yes(one.active), categories.get(one.categoryId)?.name ?? '', brands.get(one.brandId)?.name ?? '',
        manufacturers.get(one.manufacturerId)?.name ?? '', units.find(({ code }) => code === one.unitCode)?.name ?? '', money(variant.sellingMinor ?? one.sellingMinor), money(one.mrpMinor), money(variant.costMinor ?? one.costMinor),
        taxes.get(one.taxRateId)?.name ?? '', one.hsnCode, yes(one.tracked), quantity(one.reorderMilli), one.description,
      ]));
    }),
  list('stock', 'Stock', StockBalance, ['Store', 'Item', 'Variant', 'SKU', 'Unit', 'In stock', 'Value at cost'], async (all, { db, money }) => {
    const [stores, about, units] = await Promise.all([lookup(db, Branch, all.map(({ branchId }) => branchId)), variantsOf(db, all), db.model(Unit).find().lean()]);
    return all.map((one) => {
      const { item, unitCode } = about(one);
      return [stores.get(one.branchId)?.name ?? '', ...item, units.find(({ code }) => code === unitCode)?.name ?? '', quantity(one.onHandMilli), money(one.valueMinor)];
    });
  }),
  list('stock-history', 'Stock history', StockMovement, ['Date', 'Store', 'Item', 'Variant', 'SKU', 'Kind', 'Document', 'Reason', 'Note', 'Change', 'In stock after', 'Value at cost'], async (all, { db, money }) => {
    const refs = (type: StockMovement['refType']) => all.filter(({ refType }) => refType === type).map(({ refId }) => refId);
    const [stores, about, adjustments, sales, returns] = await Promise.all([
      lookup(db, Branch, all.map(({ branchId }) => branchId)), variantsOf(db, all), lookup(db, StockAdjustment, refs('adjustment')), lookup(db, Sale, refs('sale')), lookup(db, SaleReturn, refs('return')),
    ]);
    return all.map((one) => {
      const adjustment = adjustments.get(one.refId);
      const document = one.refType === 'import' ? 'Import' : (adjustment ?? sales.get(one.refId) ?? returns.get(one.refId))?.number ?? '';
      return [one.date, stores.get(one.branchId)?.name ?? '', ...about(one).item, one.type, document, adjustment?.reason ?? '', adjustment?.note ?? '', quantity(one.quantityMilli), quantity(one.afterMilli), money(one.valueMinor)];
    });
  }),
  list('customers', 'Customers', Customer, ['Name', 'Phone', 'GSTIN / tax number', 'Address', 'Added'], (all, { time }) => all.map(({ name, phone, taxNumber, address, createdAt }) => [name, phone, taxNumber, address, time(createdAt)])),
  list('bills', 'Bills', Sale, ['Number', 'Date', 'Time', 'Kind', 'Store', 'Register', 'Cashier', ...BUYER, 'Seller GSTIN / tax number', 'Prices include tax', 'Amount', 'Discount', 'Tax', 'Round off', 'Total', 'Paid back', 'Cancelled', 'Reason'], (all, { money, time }) =>
    all.map((one) => [
      one.number, one.date, time(one.soldAt), one.title, one.branchName, one.registerName, one.cashierName, ...buyer(one.customer), one.seller.taxNumber, yes(one.taxInclusive),
      money(one.amountMinor), money(one.discountMinor), money(one.taxMinor), money(one.roundingMinor), money(one.totalMinor), money(one.refundedMinor), time(one.cancelled?.at ?? null), one.cancelled?.reason ?? '',
    ])),
  list('bill-items', 'Bill items', Sale, ['Bill', 'Date', ...LINE], (all, { money }) => all.flatMap(({ number, date, lines }) => lines.map((one) => [number, date, ...line(one, money)]))),
  list('returns', 'Returns', SaleReturn, ['Number', 'Bill', 'Date', 'Time', 'Store', 'Register', 'Cashier', ...BUYER, 'Reason', 'Amount', 'Discount', 'Tax', 'Round off', 'Total'], (all, { money, time }) =>
    all.map((one) => [
      one.number, one.saleNumber, one.date, time(one.returnedAt), one.branchName, one.registerName, one.cashierName, ...buyer(one.customer), one.reason,
      money(one.amountMinor), money(one.discountMinor), money(one.taxMinor), money(one.roundingMinor), money(one.totalMinor),
    ])),
  list('return-items', 'Returned items', SaleReturn, ['Return', 'Bill', 'Date', ...LINE, 'Back in stock'], (all, { money }) =>
    all.flatMap(({ number, saleNumber, date, lines }) => lines.map((one) => [number, saleNumber, date, ...line(one, money), one.restocked === null ? '' : yes(one.restocked)]))),
  list('payments', 'Payments', Payment, ['Time', 'Bill', 'Return', 'Method', 'Amount', 'Reference', 'Given back, bill cancelled'], async (all, { db, money, time }) => {
    const [sales, returns] = await Promise.all([lookup(db, Sale, all.map(({ saleId }) => saleId)), lookup(db, SaleReturn, all.map(({ returnId }) => returnId))]);
    return all.map((one) => [time(one.receivedAt), sales.get(one.saleId)?.number ?? '', returns.get(one.returnId ?? '')?.number ?? '', one.method, money(one.amountMinor), one.reference, yes(one.cancelled)]);
  }),
  list('closings', 'Register closings', RegisterSession, ['Register', 'Store', 'Opened', 'Opened by', 'Closed', 'Closed by', 'Opening cash', 'Cash sales', 'Cash paid back', 'Cash in', 'Cash out', 'Expected', 'Counted', 'Note'], (all, { money, time }) =>
    all.map((one) => {
      const moved = (type: 'in' | 'out') => money(one.moves.reduce((sum, move) => (move.type === type ? sum + move.amountMinor : sum), 0));
      return [
        one.registerName, one.branchName, time(one.openedAt), one.openedByName, time(one.closedAt), one.closedByName, money(one.openingMinor), money(one.cashSalesMinor), money(one.cashRefundsMinor),
        moved('in'), moved('out'), money(one.expectedMinor), money(one.countedMinor), one.note,
      ];
    })),
  categoryList('expense', 'Expense categories'),
  recordList('expense', 'Expenses', 'Paid from'),
  categoryList('income', 'Income categories'),
  recordList('income', 'Income', 'Received in'),
  list('transfers', 'Money transfers', MoneyTransfer, ['Number', 'Date', 'From', 'To', 'Amount', 'Register', 'Description', 'Added by', 'Reversed', 'Reason'], async (all, { db, money, time }) => {
    const accounts = await lookup(db, MoneyAccount, all.flatMap(({ fromId, toId }) => [fromId ?? undefined, toId ?? undefined]));
    const nameOf = (id: string | null) => (id ? accounts.get(id)?.name ?? '' : 'Owner');
    return all.map((one) => [one.number, one.date, nameOf(one.fromId), nameOf(one.toId), money(one.amountMinor), one.registerName, one.note, one.createdByName, time(one.reversed?.at ?? null), one.reversed?.reason ?? '']);
  }),
  list('accounts', 'Accounts', MoneyAccount, ['Name', 'Kind', 'Last 4 digits', 'Start date', 'Start balance', 'In use'], (all, { money }) =>
    all.map(({ name, kind, last4, openedOn, openingMinor, active }) => [name, kind, last4, openedOn, money(openingMinor), yes(active)])),
];
