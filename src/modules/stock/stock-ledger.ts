import type { ClientSession } from 'mongoose';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { StockBalance, StockMovement } from './stock.schemas';

export interface StockChange {
  variantId: string;
  productId: string;
  /** Less than 0 takes out. */
  quantityMilli: number;
  /** Cost of what comes in, or of what a reversal takes out again. Without it, stock leaves at the average cost. */
  valueMinor?: number;
}
type Posting = Pick<StockMovement, 'branchId' | 'type' | 'date' | 'refType' | 'refId'>;

/** There is less than what should be taken out. */
export class NotEnoughStock extends Error {
  constructor(readonly variantId: string, readonly onHandMilli: number) {
    super('Not enough stock');
  }
}

/** a × b ÷ c, rounded. Exact also where the product is too large for a number. Nothing may be less than 0. */
export const mulDiv = (a: number, b: number, c: number) => Number((BigInt(a) * BigInt(b) * 2n + BigInt(c)) / (BigInt(c) * 2n));

/** Balances that are missing, before the transaction: two people may add the first stock of an item at the same moment. */
export async function prepareBalances(db: TenantDatabase, branchId: string, variants: Pick<StockChange, 'variantId' | 'productId'>[]) {
  await db.model(StockBalance).bulkWrite(variants.map(({ variantId, productId }) => ({
    updateOne: { filter: { branchId, variantId }, update: { $setOnInsert: { _id: newId(), productId, onHandMilli: 0, valueMinor: 0, openingId: '', lastMovementId: '' } }, upsert: true },
  })), { ordered: false });
}

/**
 * The only place that changes stock: writes the movements and the balances together, each item once.
 * Call prepareBalances() first. When someone else changes the same balance, the transaction runs again.
 */
export async function postStock(db: TenantDatabase, posting: Posting, changes: StockChange[], session: ClientSession) {
  const { branchId, type, refType } = posting;
  const found = await db.model(StockBalance).find({ branchId, variantId: { $in: changes.map(({ variantId }) => variantId) } }, null, { session }).lean();
  const balances = new Map(found.map((balance) => [balance.variantId, balance]));
  const movements = changes.map(({ variantId, productId, quantityMilli, valueMinor }) => {
    const balance = balances.get(variantId);
    if (!balance) throw new Error('prepareBalances was not called');
    const afterMilli = balance.onHandMilli + quantityMilli;
    if (afterMilli < 0) throw new NotEnoughStock(variantId, balance.onHandMilli);
    return { ...posting, _id: newId(), variantId, productId, quantityMilli, valueMinor: valueOf(balance, quantityMilli, valueMinor), afterMilli };
  });
  await db.model(StockMovement).insertMany(movements, { session });
  await db.model(StockBalance).bulkWrite(movements.map(({ _id, variantId, valueMinor, quantityMilli }) => ({
    updateOne: {
      filter: { branchId, variantId },
      update: {
        $inc: { onHandMilli: quantityMilli, valueMinor },
        $set: { lastMovementId: _id, ...(refType === 'import' && { openingId: type === 'opening' ? _id : '' }) },
      },
    },
  })), { session });
  return movements;
}

function valueOf({ onHandMilli, valueMinor: value }: StockBalance, quantityMilli: number, given?: number) {
  if (quantityMilli > 0) return given ?? 0;
  // Nothing left has no value, also not a rounding rest.
  if (onHandMilli + quantityMilli === 0) return 0 - value;
  return 0 - (given !== undefined && given < value ? given : mulDiv(value, -quantityMilli, onHandMilli));
}

/** The variants that have a history. They must stay, or the history would point to nothing. */
export async function variantsWithHistory(db: TenantDatabase, variantIds: string[], session?: ClientSession) {
  return new Set(await db.model(StockMovement).distinct('variantId', { variantId: { $in: variantIds } }).session(session ?? null));
}
