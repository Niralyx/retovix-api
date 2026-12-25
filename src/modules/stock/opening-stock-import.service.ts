import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { groupBy } from '../../common/utils/group-by';
import { currencyDigits, fitsCurrency, toMinor } from '../../common/utils/money';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch } from '../../database/tenant.schemas';
import { type Finish, ImportHandlers, type ImportHandler, type ImportLine, type ImportOptions } from '../imports/import-handlers';
import { ProductVariant } from '../items/items.schemas';
import { firstBranch, type OpenBusiness } from '../organization/onboarding/setup-progress';
import { quantityProblem, StockItemsService, today } from './stock-items.service';
import { mulDiv, postStock, prepareBalances } from './stock-ledger';
import { MAX_QUANTITY } from './stock.dto';
import { StockBalance, StockMovement } from './stock.schemas';

interface Shared {
  digits: number;
  date: string;
  firstBranchId: string;
  branchIds: Set<string>;
}

/** An item in a store counts as existing once it has stock there, or had an opening stock. */
const hasStock = (balance: StockBalance | null | undefined) => Boolean(balance && (balance.onHandMilli || balance.openingId));

/** Rows of an import as opening stock: the item by its SKU, in a store or else in the first one. */
@Injectable()
export class OpeningStockImport implements ImportHandler, OnModuleInit {
  readonly module = 'opening_stock';
  readonly permission = 'stock.manage';
  readonly allBranches = true;
  readonly setupStep = 'stock';

  constructor(private readonly handlers: ImportHandlers, private readonly items: StockItemsService) {}

  onModuleInit() {
    this.handlers.register(this);
  }

  /** A key is the SKU, or "store ID/SKU" when the file names the store. */
  async check(db: TenantDatabase, keys: string[]) {
    const { _id: first } = await firstBranch(db);
    const wanted = keys.map((key) => {
      const [, branchId = first, sku = ''] = /^(?:([0-9a-f-]{36})\/)?(.*)$/s.exec(key.toLowerCase()) ?? [];
      return { key, branchId, sku };
    });
    const variants = new Map((await db.model(ProductVariant).find({ skuKey: { $in: wanted.map(({ sku }) => sku) } }, { skuKey: 1 }).lean()).map(({ _id, skuKey }) => [skuKey, _id]));
    const balances = await db.model(StockBalance).find({ variantId: { $in: [...variants.values()] } }).lean();
    const known = new Set(balances.filter(hasStock).map(({ branchId, variantId }) => `${branchId}/${variantId}`));
    return { existing: wanted.flatMap(({ key, branchId, sku }) => (known.has(`${branchId}/${variants.get(sku)}`) ? [key] : [])), newNames: {} };
  }

  async open(business: OpenBusiness, options: ImportOptions) {
    const { db } = business;
    const [{ currency, timezone, inventoryStartDate }, first, branches] = await Promise.all([this.items.settings(business), firstBranch(db), db.model(Branch).find({ active: { $ne: false } }, { _id: 1 }).lean()]);
    const day = today(timezone);
    const shared: Shared = {
      digits: currencyDigits(currency), date: inventoryStartDate < day ? inventoryStartDate : day, firstBranchId: first._id, branchIds: new Set(branches.map(({ _id }) => _id)),
    };
    return async (lines: ImportLine[], finish: Finish) => {
      for (const line of lines) await this.save(db, options, shared, line, finish);
    };
  }

  /** Only while nothing else happened to the stock. A counted or sold item keeps its history. */
  async undo(db: TenantDatabase, recordIds: string[], session: ClientSession) {
    const movements = await db.model(StockMovement).find({ _id: { $in: recordIds } }, null, { session }).lean();
    const untouched = new Set((await db.model(StockBalance).find({ lastMovementId: { $in: recordIds } }, { lastMovementId: 1 }, { session }).lean()).map(({ lastMovementId }) => lastMovementId));
    const open = movements.filter(({ _id }) => untouched.has(_id));
    for (const [, same] of groupBy(open, ({ branchId, date, refId }) => `${branchId} ${date} ${refId}`)) {
      const { branchId, date, refId } = same[0] as StockMovement;
      await postStock(db, { branchId, date, refId, type: 'reversal', refType: 'import' }, same.map(opposite), session);
    }
    return recordIds.filter((id) => !untouched.has(id));
  }

  private async save(db: TenantDatabase, { duplicates, importId }: ImportOptions, { digits, date, firstBranchId, branchIds }: Shared, { row, values }: ImportLine, finish: Finish) {
    const problem = (field: string, message: string) => AppError.onField('VALIDATION_FAILED', field, message);
    const { sku, quantity, unitCost } = values;
    const branchId = String(values.branch ?? firstBranchId);
    if (!branchIds.has(branchId)) throw problem('branch', 'This store does not exist');
    const variant = await db.model(ProductVariant).findOne({ skuKey: String(sku ?? '').toLowerCase() }, { _id: 1 }).lean();
    if (!variant) throw problem('sku', `No item has the SKU ${String(sku ?? '')}`);
    const item = (await this.items.find(db, [variant._id])).get(variant._id);
    if (!item) throw problem('sku', 'Stock is not tracked for this item');
    if (typeof quantity !== 'number' || !(quantity >= 0 && quantity <= MAX_QUANTITY)) throw problem('quantity', 'Enter the quantity');
    const wrong = quantityProblem(quantity, item);
    if (wrong) throw problem('quantity', wrong);
    if (!quantity) return finish([{ row, result: 'skipped', message: 'The quantity is 0' }]);
    if (unitCost !== undefined && (typeof unitCost !== 'number' || !(unitCost >= 0 && unitCost <= 1e9) || !fitsCurrency(unitCost, digits))) throw problem('unitCost', 'Enter a valid cost price');
    const costMinor = unitCost === undefined ? item.costMinor : toMinor(unitCost, digits);
    if (costMinor === null) throw problem('unitCost', 'Fill it in, because the item has no cost price');

    const { variantId, productId } = item;
    const quantityMilli = Math.round(quantity * 1000);
    await prepareBalances(db, branchId, [item]);
    await db.transaction(async (session) => {
      const balance = await db.model(StockBalance).findOne({ branchId, variantId }, null, { session }).orFail().lean();
      const exists = hasStock(balance);
      if (exists && duplicates === 'skip') return finish([{ row, result: 'skipped', message: `${String(sku)} has stock already` }], session);
      const posting = { branchId, date, refType: 'import', refId: importId } as const;
      if (exists) {
        if (balance.lastMovementId !== balance.openingId) throw problem('sku', 'This stock has changed since. Correct it under Adjustments.');
        const old = await db.model(StockMovement).findById(balance.openingId, null, { session }).orFail().lean();
        await postStock(db, { ...posting, type: 'reversal' }, [opposite(old)], session);
      }
      const [added] = await postStock(db, { ...posting, type: 'opening' }, [{ variantId, productId, quantityMilli, valueMinor: mulDiv(quantityMilli, costMinor, 1000) }], session);
      return finish([exists ? { row, result: 'updated' } : { row, result: 'added', ...(added && { recordId: added._id }) }], session);
    });
  }
}

const opposite = ({ variantId, productId, quantityMilli, valueMinor }: StockMovement) => ({ variantId, productId, quantityMilli: -quantityMilli, valueMinor: Math.abs(valueMinor) });
