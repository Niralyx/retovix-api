import type { ItemLabelView } from '../src/modules/items/item-labels.dto';
import { startApp, type TestApp } from './app';
import { item, sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

async function shop() {
  const all = await sellingShop(t);
  const list = async (query = '') => (await all.call('get', `/item-labels${query}`).expect(200)).body.data as ItemLabelView[];
  const make = async (variantIds: string[]) => (await all.call('post', '/item-labels/barcodes', { variantIds }).expect(200)).body.data as ItemLabelView[];
  return { ...all, list, make };
}

it('finds items for labels by name, SKU and barcode', async () => {
  const { call, list } = await shop();
  await call('post', '/items', item('Shirt', {
    sku: '', sellingPrice: 399, mrp: 499, attributes: [{ name: 'Size', options: ['S', 'M'] }],
    variants: [{ options: ['S'], sku: 'SH-S', sellingPrice: null, costPrice: null }, { options: ['M'], sku: 'SH-M', sellingPrice: 420, costPrice: null }],
  })).expect(201);
  const off = (await call('post', '/items', item('Old soap')).expect(201)).body.data.id as string;
  await call('patch', `/items/${off}/status`, { active: false }).expect(200);

  expect((await list()).map(({ name }) => name)).toEqual(['Delivery', 'Rice', 'Shirt (S)', 'Shirt (M)', 'Soap']);
  expect(await list('?search=soap')).toMatchObject([{ name: 'Soap', sku: 'SOAP', barcode: '8901234567894', price: 45.5, mrp: null, onHand: 10, unit: 'Piece', decimals: 0 }]);
  expect((await list('?search=8901234567894')).map(({ name }) => name)).toEqual(['Soap']);
  expect(await list('?search=sh-m')).toMatchObject([{ name: 'Shirt (M)', sku: 'SH-M', barcode: '', price: 420, mrp: 499, onHand: 0 }]);
  expect(await list('?search=delivery')).toMatchObject([{ onHand: null }]);
  expect(await list('?search=nothing')).toEqual([]);
});

it('makes barcodes that the register can scan', async () => {
  const { id, call, itemIds, list, make, sessionId } = await shop();
  // The first number of the shop is already on another item.
  await call('post', '/items', item('Taken', { identifiers: { ean: '2000000000015', upc: '', isbn: '', mpn: '' } })).expect(201);
  const [rice] = await list(`?itemId=${itemIds[0]}`);
  const [soap] = await list(`?itemId=${itemIds[1]}`);
  if (!rice || !soap) throw new Error('Items are missing');
  const made = await make([rice.variantId, soap.variantId]);
  expect(made.find(({ name }) => name === 'Rice')?.barcode).toBe('2000000000022');
  expect(made.find(({ name }) => name === 'Soap')?.barcode).toBe('8901234567894');
  // Asking twice does not change it.
  expect(await make([rice.variantId])).toMatchObject([{ barcode: '2000000000022' }]);
  expect((await call('get', `/pos/scan?sessionId=${sessionId}&code=2000000000022`).expect(200)).body.data).toMatchObject({ name: 'Rice', price: 90 });
  // It belongs to the item now, like one that was typed.
  const saved = (await call('get', `/items/${itemIds[0]}`).expect(200)).body.data;
  expect(saved.identifiers.ean).toBe('2000000000022');
  await call('put', `/items/${itemIds[0]}`, { ...item('Rice', { unit: 'kg', sellingPrice: 95 }), identifiers: saved.identifiers }).expect(200);
  expect(await list('?search=2000000000022')).toMatchObject([{ name: 'Rice', price: 95 }]);

  await call('post', '/item-labels/barcodes', { variantIds: [] }).expect(400);
  await call('get', '/item-labels?itemId=wrong').expect(400);
  await t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: { role: 'cashier' } });
  await call('get', '/item-labels').expect(403);
});

it('gives two people different numbers at the same moment', async () => {
  const { itemIds, list, make } = await shop();
  const [[rice], [delivery]] = await Promise.all([list(`?itemId=${itemIds[0]}`), list(`?itemId=${itemIds[2]}`)]);
  const made = await Promise.all([make([rice?.variantId ?? '']), make([delivery?.variantId ?? ''])]);
  expect(new Set(made.flat().map(({ barcode }) => barcode)).size).toBe(2);
});
