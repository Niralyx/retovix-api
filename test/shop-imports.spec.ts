import { randomUUID } from 'node:crypto';
import { type Import } from '../src/modules/imports/imports.schemas';
import { ImportJobService } from '../src/modules/imports/import-job.service';
import { ItemImagesService } from '../src/modules/items/item-images.service';
import { CONTINUE } from '../src/modules/jobs/job-runner';
import { startApp, type TestApp } from './app';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());
afterEach(() => jest.restoreAllMocks());

type Values = Record<string, string | number | boolean>;
const FIELDS = [
  'name', 'sku', 'kind', 'unit', 'category', 'brand', 'taxRateId', 'hsnCode', 'sellingPrice', 'mrp', 'costPrice', 'ean', 'active', 'returnable', 'weight',
  'attribute1', 'option1', 'attribute2', 'option2',
].map((key) => ({ key, label: key === 'hsnCode' ? 'HSN Code' : key }));
const rice: Values = { name: 'Rice', sku: 'RICE', unit: 'kg', sellingPrice: 60 };

async function shop() {
  const { id, call, form, db } = await openShop(t);
  const send = (rows: unknown, changes: Record<string, unknown> = {}, key: string = randomUUID()) => form('/imports').set('Idempotency-Key', key)
    .field('details', JSON.stringify({ module: 'items', fileName: 'items.csv', duplicates: 'skip', decimal: '.', fields: FIELDS, createNames: [], leftOut: 0, ...changes }))
    .attach('records', Buffer.from(JSON.stringify(rows)), 'records.json');
  const lines = (rows: Values[]) => rows.map((values, i) => ({ row: i + 2, values }));
  const see = async (importId: string) => (await call('get', `/imports/${importId}`).expect(200)).body.data;
  /** Sends the rows, runs the job and answers with the result. */
  const run = async (rows: Values[], changes: Record<string, unknown> = {}) => {
    const { body } = await send(lines(rows), changes).expect(202);
    await t.emails();
    return see(body.data.id as string);
  };
  const check = (data: object, module = 'items') => form('/imports/check').field('module', module).attach('data', Buffer.from(JSON.stringify(data)), 'data.json');
  const items = async () => {
    const page = (await call('get', '/items?status=all').expect(200)).body.data.items as { id: string; name: string }[];
    return Promise.all(page.map(async (one) => (await call('get', `/items/${one.id}`)).body.data));
  };
  return { id, call, db, send, lines, see, run, check, items };
}

it('imports items in the background and finishes the setup step', async () => {
  const { call, send, lines, see, items } = await shop();
  const { body } = await send(lines([
    { ...rice, category: 'Food', brand: 'Good Harvest', costPrice: 50, ean: '12345678', active: 'inactive', weight: 1 },
    { name: 'Repair', kind: 'service', sellingPrice: 200 },
    { ...rice, name: 'Bad', sku: 'BAD', hsnCode: '12' }, { ...rice, name: 'Dear', sku: 'DEAR', mrp: 10 }, { ...rice, name: 'Tea', sku: 'TEA' }, { ...rice, name: 'Oil', sku: 'tea' },
  ]), { createNames: ['category'], leftOut: 2 }).expect(202);
  expect(body.data).toMatchObject({ status: 'queued', total: 6, processed: 0, createdBy: 'Asha K', canUndo: false, problems: [] });
  await t.emails();
  const done = await see(body.data.id);
  expect(done).toMatchObject({ status: 'done', processed: 6, added: 3, updated: 0, skipped: 1, failed: 2, leftOut: 2, canUndo: true, undone: null, fields: FIELDS });
  expect(done.problems).toEqual([
    { row: 4, kind: 'failed', message: 'HSN Code: Enter 4, 6 or 8 digits', values: { ...rice, name: 'Bad', sku: 'BAD', hsnCode: '12' } },
    { row: 5, kind: 'failed', message: 'sellingPrice: The selling price cannot be higher than the MRP', values: { ...rice, name: 'Dear', sku: 'DEAR', mrp: 10 } },
    { row: 7, kind: 'skipped', message: 'tea is already in Retovix', values: { ...rice, name: 'Oil', sku: 'tea' } },
  ]);
  const [repair, saved] = await items();
  // The brand was not allowed to be created.
  expect(saved).toMatchObject({ name: 'Rice', active: false, category: 'Food', brand: null, unit: 'kg', sellingPrice: 60, costPrice: 50, forPurchase: true, tracked: true, identifiers: { ean: '12345678' }, size: { weight: 1 } });
  expect(repair).toMatchObject({ kind: 'service', tracked: false, forPurchase: false, active: true });
  expect((await call('get', '/onboarding')).body.data.completedSteps).toEqual([3]);
  expect((await call('get', '/imports?module=items').expect(200)).body.data).toMatchObject({ total: 1, items: [{ id: done.id, fileName: 'items.csv', added: 3 }] });
});

it('overwrites only the columns of the file', async () => {
  const { run, items } = await shop();
  await run([{ ...rice, category: 'Food', costPrice: 50, ean: '12345678', returnable: false }], { createNames: ['category'] });
  const [before] = await items();
  const result = await run([{ name: 'Rice 1 kg', sku: 'Rice', unit: 'kg', sellingPrice: 65 }], { duplicates: 'overwrite' });
  expect(result).toMatchObject({ added: 0, updated: 1, canUndo: false });
  expect(await items()).toEqual([{ ...before, name: 'Rice 1 kg', sku: 'Rice', sellingPrice: 65 }]);
});

const shirt = (size: string, changes: Values = {}): Values => ({ name: 'Shirt', sku: `S-${size}`, unit: 'piece', sellingPrice: 399, attribute1: 'Colour', option1: 'Red', attribute2: 'Size', option2: size, ...changes });

it('makes one item from the rows of its variants', async () => {
  const { run, items } = await shop();
  // Another item stands between them, and the second row costs more.
  expect(await run([shirt('S', { ean: '12345678', category: 'Clothing' }), rice, shirt('M', { name: 'SHIRT', sellingPrice: 450, option1: 'red' })], { createNames: ['category'] })).toMatchObject({ added: 3, failed: 0 });
  const [, item] = await items();
  expect(item).toMatchObject({
    name: 'Shirt', category: 'Clothing', sellingPrice: 399, attributes: [{ name: 'Colour', options: ['Red'] }, { name: 'Size', options: ['S', 'M'] }],
    variants: [{ options: ['Red', 'S'], sku: 'S-S', sellingPrice: null, identifiers: { ean: '12345678' } }, { options: ['Red', 'M'], sku: 'S-M', sellingPrice: 450 }],
  });

  // Later a new size: it joins the item, which stays the same otherwise.
  const later = await run([shirt('S', { sellingPrice: 1 }), shirt('L', { category: 'Other' })]);
  expect(later).toMatchObject({ added: 1, skipped: 1 });
  const [, bigger] = await items();
  expect(bigger).toMatchObject({ id: item.id, category: 'Clothing', sellingPrice: 399, attributes: [{}, { options: ['S', 'M', 'L'] }] });
  expect(bigger.variants.slice(0, 2)).toEqual(item.variants);

  // One wrong row does not stop the others of the same item.
  const wrong = await run([shirt('S', { sellingPrice: 420 }), shirt('XL', { sku: 'S-M' }), shirt('M', { sku: 'NEW' }), shirt('XS', { attribute2: 'Fit' })], { duplicates: 'overwrite' });
  expect(wrong).toMatchObject({ updated: 1, failed: 3 });
  expect(wrong.problems.map((p: { message: string }) => p.message)).toEqual(['In Retovix, S-M is the variant Red / M', 'The variant Red / M exists already with the SKU S-M', 'The attributes of Shirt are Colour, Size']);
  expect((await items())[1].variants[0]).toMatchObject({ sku: 'S-S', sellingPrice: 420, identifiers: { ean: '12345678' } });

  const different = await run([shirt('S', { name: 'Coat', sku: 'C-S', mrp: 500 }), shirt('M', { name: 'Coat', sku: 'C-M', mrp: 600 }), { ...rice, sku: 'S-S' }], { duplicates: 'overwrite' });
  expect(different.problems.map((p: { message: string }) => p.message)).toEqual([
    'mrp: Row 3 is not the same as row 2, which is a variant of the same item', 'mrp: Row 3 is not the same as row 2, which is a variant of the same item',
    'This SKU is a variant of Shirt. Fill in its attributes and options too.',
  ]);

  // Undo takes back only the size that this import added.
  const { call } = await shop();
  await call('post', `/imports/${later.id}/undo`).expect(404);
});

it('keeps the barcodes of variants when the item is saved in the form', async () => {
  const { run, items, call } = await shop();
  await run([shirt('S', { ean: '12345678' })]);
  const [{ id, ...item }] = await items();
  delete item.active;
  const variants = item.variants.map(({ options, sku, sellingPrice, costPrice }: Values) => ({ options, sku, sellingPrice, costPrice }));
  await call('put', `/items/${id}`, { ...item, name: 'Blue Shirt', variants }).expect(200);
  expect((await items())[0]).toMatchObject({ name: 'Blue Shirt', variants: [{ identifiers: { ean: '12345678' } }] });
});

it('undoes what an import added, once and only for some days', async () => {
  const { run, items, call, db } = await shop();
  const first = await run([rice, shirt('S')]);
  const second = await run([{ name: 'Oil', unit: 'l', sellingPrice: 9 }, shirt('S'), shirt('M')]);
  const undone = (await call('post', `/imports/${second.id}/undo`).expect(200)).body.data;
  expect(undone).toMatchObject({ canUndo: false, undone: { removed: 2, kept: 0 } });
  expect((await items()).map(({ name, variants }) => [name, variants.length])).toEqual([['Rice', 0], ['Shirt', 1]]);
  expect((await items())[1].attributes[1].options).toEqual(['S']);
  // Again: nothing more happens.
  expect((await call('post', `/imports/${second.id}/undo`).expect(200)).body.data.undone).toEqual(undone.undone);

  const imports = (await db()).collection<Import>('imports');
  await imports.updateOne({ _id: first.id }, { $set: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) } });
  expect((await call('post', `/imports/${first.id}/undo`).expect(409)).body.code).toBe('IMPORT_UNDO_NOT_POSSIBLE');
  await imports.updateOne({ _id: first.id }, { $set: { createdAt: new Date() } });
  await call('post', `/imports/${first.id}/undo`).expect(200);
  expect(await items()).toEqual([]);
});

it('makes one import when the same request arrives twice', async () => {
  const { send, lines, call, db } = await shop();
  const key = randomUUID();
  const both = await Promise.all([send(lines([rice]), {}, key), send(lines([rice]), {}, key)]);
  const again = await send(lines([rice]), {}, key).expect(202);
  expect(new Set([...both, again].map(({ body }) => body.data.id)).size).toBe(1);
  await t.emails();
  expect((await call('get', '/imports?module=items')).body.data).toMatchObject({ total: 1, items: [{ added: 1, total: 1 }] });
  expect(await (await db()).collection('import_rows').countDocuments()).toBe(1);
  expect((await send(lines([rice]), {}, 'x').expect(400)).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
});

it('goes on after a crash and lets other jobs run in between', async () => {
  const { id, send, lines, see, items } = await shop();
  const rows = Array.from({ length: 12 }, (_, i): Values => ({ name: `Item ${10 + i}`, unit: 'kg', sellingPrice: 1 }));
  const importId = (await send(lines(rows)).expect(202)).body.data.id as string;
  const job = t.app.get(ImportJobService);
  // The database is gone while one of the first five is saved: nothing of that item may stay.
  const attach = jest.spyOn(t.app.get(ItemImagesService), 'attach');
  const gone = Object.assign(new Error('gone'), { name: 'MongoNetworkError' });
  attach.mockRejectedValueOnce(gone).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(gone);
  await expect(job.work({ tenantId: id, importId })).rejects.toThrow('gone');
  expect(await see(importId)).toMatchObject({ status: 'running' });
  expect((await items()).length).toBe(4);
  attach.mockRestore();
  // No time left: five records, then it is the turn of others.
  expect(await job.work({ tenantId: id, importId }, -1)).toBe(CONTINUE);
  expect(await see(importId)).toMatchObject({ status: 'running', processed: 9 });
  await t.emails();
  expect(await see(importId)).toMatchObject({ status: 'done', processed: 12, added: 12, failed: 0 });
  expect((await items()).map(({ name }) => name)).toEqual(rows.map(({ name }) => name));
});

it('says before an import what exists already', async () => {
  const { run, check } = await shop();
  await run([{ ...rice, category: 'Food' }], { createNames: ['category'] });
  const { body } = await check({ keys: ['rice', 'new'], names: { category: ['FOOD', 'Toys'], brand: ['Amul'] } }).expect(200);
  expect(body.data).toEqual({ existing: ['rice'], newNames: { category: ['Toys'], brand: ['Amul'] } });
  expect((await check({ keys: [] , names: {} }, 'cars').expect(400)).body.errors[0].field).toBe('module');
  await check({ keys: [1], names: {} }).expect(400);
});

it('refuses what is not a list of rows', async () => {
  const { send, lines, call } = await shop();
  const field = async (rows: unknown, changes = {}) => (await send(rows, changes).expect(400)).body.errors[0].field;
  expect(await field([])).toBe('records');
  expect(await field([{ row: 2, values: rice }, { row: 2, values: rice }])).toBe('records');
  expect(await field([{ row: 2, values: { name: { $gt: '' } } }])).toBe('records');
  expect(await field(Array.from({ length: 20_001 }, (_, i) => ({ row: i, values: {} })))).toBe('records');
  expect(await field(lines([rice]), { module: 'cars' })).toBe('module');
  expect(await field(lines([rice]), { fields: [{ key: '$set', label: 'x' }] })).toBe('fields.0.key');
  expect((await call('get', '/imports?module=items')).body.data.total).toBe(0);
});

it('gives the default tax to items without one, and creates a new name once', async () => {
  const { call, run, items } = await shop();
  const { rates } = (await call('get', '/tax-rates')).body.data;
  await call('put', '/gst-settings', { registered: true, registrationType: 'regular', gstin: '33ABCDE1234F1Z5', legalName: '', tradeName: '', registeredOn: null }).expect(200);
  await call('put', '/tax-rates/default', { taxRateId: rates[0].id, pricesIncludeTax: true }).expect(200);
  const rows = Array.from({ length: 10 }, (_, i): Values => ({ ...rice, name: `Item ${10 + i}`, sku: `I-${i}`, category: 'New', ...(i === 0 && { taxRateId: 'none' }), ...(i === 1 && { taxRateId: 'gone' }) }));
  const result = await run(rows, { createNames: ['category'] });
  expect(result).toMatchObject({ added: 9, failed: 1, problems: [{ message: 'taxRateId: Select an active tax' }] });
  expect((await items()).map(({ taxRateId }) => taxRateId)).toEqual([null, ...Array.from({ length: 8 }, () => rates[0].id)]);
  expect((await call('get', '/item-options')).body.data.categories).toHaveLength(1);
});
