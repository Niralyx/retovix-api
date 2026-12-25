import { randomUUID } from 'node:crypto';
import { TenantDatabases } from '../src/database/tenant-databases.service';
import { TENANT_SCHEMA_VERSION } from '../src/database/tenant.schemas';
import { startApp, type TestApp } from './app';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const PNG = Buffer.from('89504e470d0a1a0a00000001', 'hex');
const none = { ean: '', upc: '', isbn: '', mpn: '' };
const item = (changes: Record<string, unknown> = {}) => ({
  name: 'Basmati Rice', kind: 'goods', category: 'Groceries', brand: null, manufacturer: null, unit: 'piece', description: '',
  images: { front: null, rear: null, others: [] }, attributes: [], variants: [], sku: '', identifiers: none,
  forSale: true, sellingPrice: 120.5, mrp: 130, salesAccount: 'Sales', salesDescription: '', taxRateId: null, hsnCode: '',
  forPurchase: true, costPrice: 95, purchaseAccount: 'Cost of Goods Sold', purchaseDescription: '',
  tracked: true, inventoryAccount: 'Inventory Asset', valuation: 'fifo', reorderPoint: 2.5, returnable: true,
  size: { length: null, width: null, height: null, unit: 'cm', weight: 1, weightUnit: 'kg' }, ...changes,
});
const shirt = (changes: Record<string, unknown> = {}) => item({
  name: 'T-Shirt', category: 'clothing', mrp: null, attributes: [{ name: 'Colour', options: ['Red'] }, { name: 'Size', options: ['S', 'M'] }],
  variants: [{ options: ['Red', 'M'], sku: 'TS-M', sellingPrice: 150, costPrice: null }, { options: ['Red', 'S'], sku: 'TS-S', sellingPrice: null, costPrice: 80 }], ...changes,
});

async function shop(currency = 'INR') {
  const { id, call, form, db } = await openShop(t, { currency });
  const upload = (image: Buffer, thumbnail?: Buffer) => {
    const sent = form('/item-images').attach('image', image, 'a.png');
    return thumbnail ? sent.attach('thumbnail', thumbnail, 'b.png') : sent;
  };
  const fields = async (data: object) => ((await call('post', '/items', data).expect(400)).body.errors as { field: string }[]).map(({ field }) => field);
  return { id, call, upload, db, fields };
}

it('saves an item, finishes step 3 and stores money and quantity as whole numbers', async () => {
  const { call, db } = await shop();
  const { body } = await call('post', '/items', item({ sku: 'RICE-1', identifiers: { ...none, ean: '12345678' }, brand: 'Good Harvest' })).expect(201);
  expect(body.data).toEqual({ ...item({ sku: 'RICE-1', identifiers: { ...none, ean: '12345678' }, brand: 'Good Harvest' }), id: expect.any(String), active: true });
  expect((await call('get', '/onboarding')).body.data.completedSteps).toEqual([3]);
  expect(await (await db()).collection('products').findOne()).toMatchObject({ sellingMinor: 12050, mrpMinor: 13000, costMinor: 9500, reorderMilli: 2500 });
  const options = (await call('get', '/item-options').expect(200)).body.data;
  expect(options).toMatchObject({ categories: [{ name: 'Groceries' }], brands: [{ name: 'Good Harvest' }], manufacturers: [] });
  expect(options.units).toContainEqual({ code: 'kg', name: 'Kilogram' });
});

it('keeps SKUs and barcodes unique, without upper and lower case', async () => {
  const { call, fields } = await shop();
  await call('post', '/items', item({ sku: 'RICE-1', identifiers: { ...none, ean: '12345678' } })).expect(201);
  // Without a code there is nothing to compare.
  await call('post', '/items', item({ name: 'No code' })).expect(201);
  await call('post', '/items', item({ name: 'No code either' })).expect(201);
  expect(await fields(item({ sku: 'rice-1' }))).toEqual(['sku']);
  expect(await fields(item({ identifiers: { ...none, ean: '12345678' } }))).toEqual(['identifiers.ean']);
  expect(await fields(shirt({ variants: [{ options: ['Red', 'S'], sku: 'Rice-1', sellingPrice: null, costPrice: null }] }))).toEqual(['variants']);
  const both = await Promise.all([1, 2].map(() => call('post', '/items', item({ sku: 'SAME' }))));
  expect(both.map(({ status }) => status).sort()).toEqual([201, 400]);
  expect((await call('get', '/items')).body.data.total).toBe(4);
});

it('saves variants, and they keep their id when the item changes', async () => {
  const { call } = await shop();
  const { data } = (await call('post', '/items', shirt()).expect(201)).body;
  // In the order of the attributes.
  expect(data.variants).toMatchObject([{ id: expect.any(String), options: ['Red', 'S'], sku: 'TS-S', sellingPrice: null, costPrice: 80 }, { id: expect.any(String), options: ['Red', 'M'], sku: 'TS-M', sellingPrice: 150, costPrice: null }]);
  expect((await call('get', '/items')).body.data.items[0]).toMatchObject({ name: 'T-Shirt', sku: '', variantsCount: 2, sellingPrice: 120.5, costPrice: 80, unit: 'Piece', category: 'clothing' });
  // The two SKUs change places, and there is a new size.
  const next = shirt({
    attributes: [{ name: 'Colour', options: ['Red'] }, { name: 'Size', options: ['S', 'M', 'L'] }],
    variants: [['S', 'TS-M'], ['M', 'TS-S'], ['L', '']].map(([size, sku]) => ({ options: ['Red', size], sku, sellingPrice: null, costPrice: null })),
  });
  const changed = (await call('put', `/items/${data.id}`, next).expect(200)).body.data;
  expect(changed.variants.map((v: { id: string; sku: string }) => [v.id, v.sku])).toEqual([[data.variants[0].id, 'TS-M'], [data.variants[1].id, 'TS-S'], [expect.any(String), '']]);
});

it('checks the rules between the fields', async () => {
  const { call, fields } = await shop();
  expect(await fields(item({ unit: null }))).toEqual(['unit']);
  expect(await fields(item({ sellingPrice: null, costPrice: null }))).toEqual(['sellingPrice', 'costPrice']);
  expect(await fields(item({ sellingPrice: 131 }))).toEqual(['sellingPrice']);
  expect(await fields(item({ sellingPrice: 1.005 }))).toEqual(['sellingPrice']);
  expect(await fields(item({ forSale: false, forPurchase: false }))).toEqual(['forSale']);
  expect(await fields(item({ taxRateId: randomUUID() }))).toEqual(['taxRateId']);
  expect(await fields(item({ name: ' ', hsnCode: '12', identifiers: { ...none, ean: '1' } }))).toEqual(['name', 'identifiers.ean', 'hsnCode']);
  expect(await fields(shirt({ variants: [] }))).toEqual(['variants']);
  const twice = { options: ['Red', 'S'], sku: '', sellingPrice: null, costPrice: null };
  expect(await fields(shirt({ variants: [twice, twice] }))).toEqual(['variants']);
  expect(await fields(shirt({ variants: [{ ...twice, options: ['Blue', 'S'] }] }))).toEqual(['variants']);
  expect((await call('get', '/items')).body.data.total).toBe(0);
  // A service has no stock, brand or variants, and may have no unit.
  const service = (await call('post', '/items', shirt({ kind: 'service', unit: null, brand: 'X', sku: 'REPAIR' })).expect(201)).body.data;
  expect(service).toMatchObject({ kind: 'service', brand: null, unit: null, tracked: false, reorderPoint: null, attributes: [], variants: [], sku: 'REPAIR' });
});

it('uses the digits of the currency', async () => {
  const { call, fields, db } = await shop('JPY');
  expect(await fields(item())).toEqual(['sellingPrice']);
  await call('post', '/items', item({ sellingPrice: 120 })).expect(201);
  expect(await (await db()).collection('products').findOne()).toMatchObject({ sellingMinor: 120 });
});

it('finds, sorts, pages, deactivates and deletes items', async () => {
  const { call } = await shop();
  for (const [name, sku] of [['tea', 'T-1'], ['Apple (red)', 'A-1'], ['Milk', 'M-1']]) await call('post', '/items', item({ name, sku })).expect(201);
  const names = async (query = '') => (await call('get', `/items${query}`).expect(200)).body.data.items.map((one: { name: string }) => one.name);
  expect(await names()).toEqual(['Apple (red)', 'Milk', 'tea']);
  expect(await names('?pageSize=2&page=2')).toEqual(['tea']);
  expect(await names('?search=(RED')).toEqual(['Apple (red)']);
  expect(await names('?search=m-')).toEqual(['Milk']);
  const milk = (await call('get', '/items?search=milk')).body.data.items[0].id as string;
  await call('patch', `/items/${milk}/status`, { active: false }).expect(200);
  expect(await names()).toEqual(['Apple (red)', 'tea']);
  expect(await names('?status=inactive')).toEqual(['Milk']);
  await call('get', '/items?page=0').expect(400);
  await call('delete', `/items/${milk}`).expect(200);
  await call('get', `/items/${milk}`).expect(404);
  // Its SKU is free again.
  await call('post', '/items', item({ sku: 'M-1' })).expect(201);
});

it('manages the lists and does not delete a name that is used', async () => {
  const { call } = await shop();
  await call('post', '/item-lists/brands', { name: ' Amul ' }).expect(201);
  await call('post', '/item-lists/brands', { name: 'AMUL' }).expect(400);
  await call('post', '/item-lists/settings', { name: 'x' }).expect(404);
  const saved = (await call('post', '/items', item({ brand: 'amul', unit: 'Metre' })).expect(201)).body.data;
  expect(saved).toMatchObject({ brand: 'Amul', unit: 'metre' });
  const { brands, units } = (await call('get', '/item-options')).body.data;
  expect(brands).toHaveLength(1);
  expect(units.at(-1)).toEqual({ code: 'metre', name: 'Metre' });
  expect((await call('delete', `/item-lists/brands/${brands[0].id}`).expect(409)).body.code).toBe('NAME_IN_USE');
  await call('delete', `/items/${saved.id}`).expect(200);
  expect((await call('delete', `/item-lists/brands/${brands[0].id}`).expect(200)).body.data.brands).toEqual([]);
});

it('renames a name for all its items and counts them', async () => {
  const { call } = await shop();
  const saved = (await call('post', '/items', item()).expect(201)).body.data;
  await call('post', '/item-lists/categories', { name: 'Snacks' }).expect(201);
  const { categories } = (await call('get', '/item-setup').expect(200)).body.data;
  expect(categories).toEqual([{ id: expect.any(String), name: 'Groceries', items: 1 }, { id: expect.any(String), name: 'Snacks', items: 0 }]);
  const path = `/item-lists/categories/${categories[0].id}`;
  expect((await call('put', path, { name: 'SNACKS' }).expect(400)).body.errors[0].field).toBe('name');
  await call('put', path, { name: '  ' }).expect(400);
  await call('put', `/item-lists/categories/${randomUUID()}`, { name: 'Other' }).expect(404);
  // Only the letters differ: still the same name.
  await call('put', path, { name: 'GROCERIES' }).expect(200);
  expect((await call('put', path, { name: 'Staples' }).expect(200)).body.data.categories[1]).toMatchObject({ name: 'Staples', items: 1 });
  expect((await call('get', `/items/${saved.id}`)).body.data.category).toBe('Staples');
});

it('adds, changes and deletes units, and keeps parts that exist', async () => {
  const { call, db } = await shop();
  const units = async () => (await call('get', '/item-setup')).body.data.units as { id: string; name: string; decimals: number; items: number }[];
  const one = async (name: string) => (await units()).find((unit) => unit.name === name)!;
  await call('post', '/units', { name: 'Dozen', decimals: 0 }).expect(201);
  // By name, and by the short code of a unit.
  for (const name of ['dozen', 'KG', 'Kilogram']) expect((await call('post', '/units', { name, decimals: 0 }).expect(400)).body.errors[0].field).toBe('name');
  expect((await call('post', '/units', { name: 'Metre', decimals: 2 }).expect(400)).body.errors[0].field).toBe('decimals');
  const dozen = await one('Dozen');
  expect(dozen).toMatchObject({ decimals: 0, items: 0 });
  const saved = (await call('post', '/items', item({ unit: 'dozen' })).expect(201)).body.data;
  await call('put', `/units/${dozen.id}`, { name: 'Dozens', decimals: 3 }).expect(200);
  expect(await one('Dozens')).toMatchObject({ id: dozen.id, decimals: 3, items: 1 });
  expect((await call('get', '/items')).body.data.items[0].unit).toBe('Dozens');
  expect((await call('delete', `/units/${dozen.id}`).expect(409)).body.code).toBe('NAME_IN_USE');

  const stock = (await db()).collection('stock_balances');
  await stock.insertOne({ _id: randomUUID() as never, branchId: randomUUID(), variantId: randomUUID(), productId: saved.id, onHandMilli: 2500 });
  const whole = { name: 'Dozens', decimals: 0 };
  expect((await call('put', `/units/${dozen.id}`, whole).expect(400)).body.errors[0].field).toBe('decimals');
  await stock.updateOne({ productId: saved.id }, { $set: { onHandMilli: 2000 } });
  const sales = (await db()).collection('sales');
  await sales.insertOne({ _id: randomUUID() as never, lines: [{ productId: saved.id, quantityMilli: 1500 }] });
  await call('put', `/units/${dozen.id}`, whole).expect(400);
  await sales.deleteMany({});
  await call('put', `/units/${dozen.id}`, whole).expect(200);

  await stock.deleteMany({});
  await call('delete', `/items/${saved.id}`).expect(200);
  await call('delete', `/units/${dozen.id}`).expect(200);
  await call('delete', `/units/${dozen.id}`).expect(404);
  expect(await one('Dozens')).toBeUndefined();
});

it('gives uploaded pictures to one item only', async () => {
  const { call, upload, fields, db } = await shop();
  expect((await upload(Buffer.from('<svg/>')).expect(400)).body.errors[0].field).toBe('image');
  const front = (await upload(PNG, PNG).expect(201)).body.data.id as string;
  const other = (await upload(PNG).expect(201)).body.data.id as string;
  const images = { front, rear: null, others: [other] };
  const saved = (await call('post', '/items', item({ images })).expect(201)).body.data;
  expect(saved.images).toEqual(images);
  expect((await call('get', '/items')).body.data.items[0].thumbnail).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
  expect((await call('get', `/item-images/${other}`).expect(200)).body.data.url).toMatch(/^data:image\/png/);
  expect(await fields(item({ images }))).toEqual(['images']);
  // Nothing of the refused item stays.
  expect((await call('get', '/items')).body.data.total).toBe(1);
  expect(await (await db()).collection('product_variants').countDocuments()).toBe(1);
  await call('put', `/items/${saved.id}`, item({ images: { front: other, rear: null, others: [] } })).expect(200);
  await call('get', `/item-images/${front}`).expect(404);
  await call('delete', `/items/${saved.id}`).expect(200);
  await call('get', `/item-images/${other}`).expect(404);
});

it('one shop does not see the items of another', async () => {
  const [a, b] = [await shop(), await shop()];
  const { id } = (await a.call('post', '/items', item({ sku: 'X' })).expect(201)).body.data;
  await b.call('get', `/items/${id}`).expect(404);
  await b.call('put', `/items/${id}`, item()).expect(404);
  await b.call('delete', `/items/${id}`).expect(404);
  await b.call('post', '/items', item({ sku: 'X' })).expect(201);
});

it('adds the new collections and indexes to an older shop database', async () => {
  const { call, db } = await shop();
  const old = await db();
  for (const name of ['products', 'product_variants', 'categories']) await old.dropCollection(name);
  await old.collection('tenant_meta').updateOne({}, { $set: { schemaVersion: 1 } });
  t.app.get(TenantDatabases)['checked'].clear();
  await call('post', '/items', item({ sku: 'A' })).expect(201);
  expect((await old.collection('product_variants').indexes()).map(({ name }) => name)).toContain('skuKey_1');
  expect(await old.collection('tenant_meta').findOne()).toMatchObject({ schemaVersion: TENANT_SCHEMA_VERSION });
});
