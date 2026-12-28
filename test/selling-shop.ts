import { randomUUID } from 'node:crypto';
import type { TestApp } from './app';
import { openShop } from './shop';

export const item = (name: string, changes: Record<string, unknown> = {}) => ({
  name, kind: 'goods', category: null, brand: null, manufacturer: null, unit: 'piece', description: '', images: { front: null, rear: null, others: [] }, attributes: [], variants: [],
  sku: name.toUpperCase(), identifiers: { ean: '', upc: '', isbn: '', mpn: '' }, forSale: true, sellingPrice: 45.5, mrp: null, salesAccount: 'Sales', salesDescription: '', taxRateId: null, hsnCode: '',
  forPurchase: true, costPrice: 30, purchaseAccount: 'Cost of Goods Sold', purchaseDescription: '', tracked: true, inventoryAccount: 'Inventory Asset', valuation: 'fifo', reorderPoint: null, returnable: true,
  size: { length: null, width: null, height: null, unit: 'cm', weight: null, weightUnit: 'kg' }, ...changes,
});
const service = (name: string, sellingPrice: number) => item(name, { kind: 'service', unit: null, tracked: false, sellingPrice, costPrice: null, forPurchase: false });
interface Item { variantId: string; name: string; sku: string; onHand: number | null }

/** Rice (90/kg, 5%), Soap (45.50, 18%) and a service, 10 of each in stock, with an open register that has 500. Totals are exact, unless `rounding` is asked for. */
export async function sellingShop(t: TestApp, { gst = true, soap = 10, rounding = false } = {}) {
  const { id, token, call, form, db } = await openShop(t);
  if (!rounding) await call('put', '/billing-settings', { roundTotal: false }).expect(200);
  if (gst) await call('put', '/gst-settings', { registered: true, registrationType: 'regular', gstin: '33AABCS1429B1ZS', legalName: 'Siva Foods', tradeName: 'Siva Mart', registeredOn: null }).expect(200);
  const { rates } = (await call('get', '/tax-rates').expect(200)).body.data as { rates: { id: string; ratePercent: number }[] };
  const rate = (percent: number) => rates.find(({ ratePercent }) => ratePercent === percent)?.id;
  const rice = item('Rice', { unit: 'kg', sellingPrice: 90, taxRateId: rate(5), hsnCode: '1006', category: 'Food' });
  const itemIds: string[] = [];
  for (const one of [rice, item('Soap', { taxRateId: rate(18), identifiers: { ean: '8901234567894', upc: '', isbn: '', mpn: '' } }), service('Delivery', 20)]) itemIds.push((await call('post', '/items', one).expect(201)).body.data.id);
  const { branches, today } = (await call('get', '/stock/options')).body.data;
  const register = (await call('post', '/registers', { name: 'Counter 1', code: 'C1', branchId: branches[0].id, active: true }).expect(201)).body.data.registers[0].id as string;
  const sessionId = (await call('post', `/registers/${register}/open`, { openingCash: 500 }).expect(201)).body.data.id as string;
  const items = async (query = '') => (await call('get', `/pos/items?sessionId=${sessionId}${query}`).expect(200)).body.data.items as Item[];
  const all = await items();
  const line = (sku: string, quantity: number, discount: object | null = null) => ({ variantId: all.find((one) => one.sku === sku)?.variantId ?? '', quantity, discount });
  await call('post', '/stock/adjustments', { branchId: branches[0].id, date: today, reason: 'opening', reference: '', note: '', lines: [{ ...line('RICE', 10), unitCost: 60 }, { ...line('SOAP', soap), unitCost: 30 }].map(({ variantId, quantity, unitCost }) => ({ variantId, quantity, unitCost })) }).set('Idempotency-Key', randomUUID()).expect(201);
  const quote = (lines: object[], discount: object | null = null) => call('post', '/pos/quote', { sessionId, lines, discount });
  const pay = (lines: object[], payments: object[], expectedTotal: number, { discount = null as object | null, key = String(randomUUID()), customerId = null as string | null } = {}) =>
    call('post', '/pos/checkout', { sessionId, lines, discount, customerId, payments: payments.map((one) => ({ reference: '', ...one })), expectedTotal }).set('Idempotency-Key', key);
  const onHand = async (sku: string) => (await items()).find((one) => one.sku === sku)?.onHand;
  return { id, token, call, form, db, items, itemIds, line, quote, pay, onHand, sessionId, register, today };
}
