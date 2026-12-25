import { randomUUID } from 'node:crypto';
import { mulDiv } from '../src/modules/stock/stock-ledger';
import { startApp, type TestApp } from './app';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

type Values = Record<string, string | number>;
interface Row { variantId: string; name: string; sku: string; onHand: number; unitCost: number | null }
const COLUMNS = ['sku', 'quantity', 'unitCost', 'branch'].map((key) => ({ key, label: { sku: 'SKU', quantity: 'Quantity', unitCost: 'Cost Price', branch: 'Store' }[key] ?? key }));
const item = (name: string, changes: Record<string, unknown> = {}) => ({
  name, kind: 'goods', category: null, brand: null, manufacturer: null, unit: 'piece', description: '', images: { front: null, rear: null, others: [] }, attributes: [], variants: [],
  sku: name.toUpperCase(), identifiers: { ean: '', upc: '', isbn: '', mpn: '' }, forSale: true, sellingPrice: 90, mrp: null, salesAccount: 'Sales', salesDescription: '', taxRateId: null, hsnCode: '',
  forPurchase: true, costPrice: 50, purchaseAccount: 'Cost of Goods Sold', purchaseDescription: '', tracked: true, inventoryAccount: 'Inventory Asset', valuation: 'fifo', reorderPoint: null, returnable: true,
  size: { length: null, width: null, height: null, unit: 'cm', weight: null, weightUnit: 'kg' }, ...changes,
});
const shirt = item('Shirt', {
  sku: '', attributes: [{ name: 'Size', options: ['S', 'M'] }],
  variants: [{ options: ['S'], sku: 'SH-S', sellingPrice: null, costPrice: 40 }, { options: ['M'], sku: 'SH-M', sellingPrice: null, costPrice: null }],
});

async function shop(items: object[] = [item('Rice', { unit: 'kg' }), item('Soap')]) {
  const { call, form, db } = await openShop(t);
  const ids: string[] = [];
  for (const one of items) ids.push((await call('post', '/items', one).expect(201)).body.data.id);
  const { branches, today } = (await call('get', '/stock/options').expect(200)).body.data as { branches: { id: string; name: string }[]; today: string };
  const branchId = branches[0]?.id ?? '';
  const stock = async (search = '') => (await call('get', `/stock?branchId=${branchId}&search=${search}`).expect(200)).body.data.items as Row[];
  const rows = await stock();
  const variant = (sku: string) => rows.find((row) => row.sku === sku)?.variantId ?? '';
  const line = (sku: string, quantity: number, unitCost: number | null = null) => ({ variantId: variant(sku), quantity, unitCost });
  const adjust = (lines: object[], changes: object = {}, key: string = randomUUID()) => call('post', '/stock/adjustments', { branchId, date: today, reason: 'count', reference: '', note: '', lines, ...changes }).set('Idempotency-Key', key);
  const run = async (values: Values[], changes: object = {}) => {
    const { body } = await form('/imports').set('Idempotency-Key', randomUUID())
      .field('details', JSON.stringify({ module: 'opening_stock', fileName: 'stock.csv', duplicates: 'skip', decimal: '.', fields: COLUMNS, createNames: [], leftOut: 0, ...changes }))
      .attach('records', Buffer.from(JSON.stringify(values.map((one, i) => ({ row: i + 2, values: one })))), 'records.json').expect(202);
    await t.emails();
    return (await call('get', `/imports/${body.data.id}`).expect(200)).body.data;
  };
  /** The balances must always be the sum of the movements. */
  const audit = async () => {
    const shopDb = await db();
    const sums = await shopDb.collection('stock_movements').aggregate([{ $group: { _id: '$variantId', onHandMilli: { $sum: '$quantityMilli' }, valueMinor: { $sum: '$valueMinor' } } }]).toArray();
    for (const { _id, onHandMilli, valueMinor } of sums) expect(await shopDb.collection('stock_balances').findOne({ variantId: _id as unknown })).toMatchObject({ onHandMilli, valueMinor });
    return sums.length;
  };
  return { call, form, ids, branchId, today, stock, line, adjust, run, audit };
}
const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));

it('adds and takes out stock at its average cost, and finishes the setup step', async () => {
  const { call, stock, line, adjust, audit, ids } = await shop();
  expect(await stock()).toMatchObject([{ name: 'Rice', sku: 'RICE', unit: 'Kilogram', decimals: 3, onHand: 0, unitCost: 50 }, { name: 'Soap', decimals: 0 }]);
  const { body } = await adjust([line('RICE', 10.5, 40), line('SOAP', 3, 10)], { reason: 'opening', reference: 'R-1' }).expect(201);
  expect(body.data).toMatchObject({
    number: 'ADJ-00001', reason: 'opening', reference: 'R-1', itemsCount: 2, value: 450, createdBy: 'Asha K', reversed: false, reversal: null,
    lines: [{ name: 'Rice', sku: 'RICE', unit: 'Kilogram', before: 0, change: 10.5, after: 10.5, value: 420 }, { name: 'Soap', after: 3, value: 30 }],
  });
  expect((await call('get', '/onboarding')).body.data.completedSteps).toEqual([3, 4]);

  await adjust([line('RICE', 10.5, 60)]).expect(201);
  expect(await stock('rice')).toMatchObject([{ onHand: 21, unitCost: 50 }]);
  // A cost for what goes out is not used.
  expect((await adjust([line('RICE', -1, 999), line('SOAP', -1)], { reason: 'damaged' }).expect(201)).body.data).toMatchObject({ number: 'ADJ-00003', value: -60, lines: [{ before: 21, after: 20, value: -50 }, { value: -10 }] });
  expect((await call('get', '/items')).body.data.items).toMatchObject([{ id: ids[0], onHand: 20 }, { onHand: 2 }]);
  expect((await call('get', '/stock/adjustments').expect(200)).body.data).toMatchObject({ total: 3, items: [{ number: 'ADJ-00003', itemsCount: 2 }, { number: 'ADJ-00002' }, { number: 'ADJ-00001' }] });
  expect((await call('get', '/stock/adjustments?search=r-1').expect(200)).body.data).toMatchObject({ total: 1, items: [{ number: 'ADJ-00001' }] });
  expect(await audit()).toBe(2);
});

it('adds what was made or received, and lists items at or below their reorder point', async () => {
  const { call, line, adjust, ids } = await shop([item('Bread', { reorderPoint: 5 }), item('Rice', { unit: 'kg' }), { ...shirt, reorderPoint: 2 }]);
  const low = async (query = '') => (await call('get', `/items?status=low${query}`).expect(200)).body.data.items.map((one: { name: string; lowVariants: number }) => [one.name, one.lowVariants]);
  // Nothing was ever in stock. Rice has no reorder point.
  expect(await low()).toEqual([['Bread', 1], ['Shirt', 2]]);
  await adjust([line('BREAD', 6, 20), line('SH-S', 10, 40)], { reason: 'made' }).expect(201);
  expect(await low()).toEqual([['Shirt', 1]]);
  await adjust([line('SH-M', 3, 40)], { reason: 'received', reference: 'B-9' }).expect(201);
  expect(await low()).toEqual([]);
  // At the reorder point, not only below it.
  await adjust([line('BREAD', -1)], { reason: 'damaged' }).expect(201);
  expect(await low()).toEqual([['Bread', 1]]);
  expect(await low('&search=shirt')).toEqual([]);
  expect((await call('get', '/items?search=bread').expect(200)).body.data.items[0]).toMatchObject({ onHand: 5, reorderPoint: 5, lowVariants: 1 });
  for (const reason of ['made', 'received']) expect(wrong((await adjust([line('BREAD', -1)], { reason }).expect(400)).body)).toEqual({ 'lines.0.quantity': 'This reason can only add stock' });
  await call('patch', `/items/${ids[0]}/status`, { active: false }).expect(200);
  expect(await low()).toEqual([]);
});

it('names what is wrong and saves nothing', async () => {
  const { call, stock, line, adjust, today } = await shop();
  await adjust([line('SOAP', 2, 10)]).expect(201);
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const cases: [object[], object, Record<string, string>][] = [
    [[line('RICE', 5, 1), line('SOAP', -3)], {}, { 'lines.1.quantity': 'Only 2 in stock' }],
    [[line('RICE', -1)], {}, { 'lines.0.quantity': 'There is no stock to take out' }],
    [[line('SOAP', 1.5, 1), line('RICE', 1)], {}, { 'lines.0.quantity': 'Use a whole number for the unit Piece', 'lines.1.unitCost': 'Enter the cost price' }],
    [[line('SOAP', 0), line('SOAP', 1, 1)], {}, { 'lines.0.quantity': 'Enter the quantity', 'lines.1.variantId': 'This item is already in the list' }],
    [[line('SOAP', 1, 1.005)], { reason: 'lost' }, { 'lines.0.quantity': 'This reason can only take out stock', 'lines.0.unitCost': 'Use at most 2 digits after the point' }],
    [[line('SOAP', -1)], { reason: 'opening', date: tomorrow }, { 'lines.0.quantity': 'This reason can only add stock', date: 'The date cannot be in the future' }],
    [[line('SOAP', -1)], { reason: 'other', branchId: randomUUID() }, { note: 'Write down the reason', branchId: 'Select a store' }],
    [[], { date: '2026-02-30' }, { lines: 'Add at least one item', date: 'Select a date' }],
    [[{ variantId: randomUUID(), quantity: 1, unitCost: 1 }], {}, { 'lines.0.variantId': 'Select an item with stock tracking' }],
  ];
  for (const [lines, changes, errors] of cases) expect(wrong((await adjust(lines, changes).expect(400)).body)).toEqual(errors);
  expect(await stock()).toMatchObject([{ onHand: 0 }, { onHand: 2 }]);
  expect((await call('get', '/stock/adjustments')).body.data.total).toBe(1);
  expect((await call('post', '/stock/adjustments', { branchId: randomUUID(), date: today, reason: 'count', reference: '', note: '', lines: [line('SOAP', 1, 1)] }).expect(400)).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
});

it('saves a repeated request once, and never sells the same stock twice', async () => {
  const { stock, line, adjust, audit } = await shop();
  const key = randomUUID();
  const [one, two] = await Promise.all([adjust([line('SOAP', 5, 10)], {}, key), adjust([line('SOAP', 5, 10)], {}, key)]);
  expect([one.status, two.status]).toEqual([201, 201]);
  expect(two.body.data.id).toBe(one.body.data.id);
  const answers = await Promise.all(Array.from({ length: 4 }, () => adjust([line('SOAP', -2)])));
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 201, 400, 400]);
  expect(await stock('soap')).toMatchObject([{ onHand: 1, unitCost: 10 }]);
  await audit();
});

it('undoes an adjustment with the opposite movements', async () => {
  const { call, stock, line, adjust, audit } = await shop();
  const added = (await adjust([line('SOAP', 3, 10)]).expect(201)).body.data.id as string;
  const taken = (await adjust([line('SOAP', -1)]).expect(201)).body.data.id as string;
  expect((await call('post', `/stock/adjustments/${added}/reverse`).expect(409)).body.code).toBe('STOCK_ALREADY_USED');
  for (let i = 0; i < 2; i++) expect((await call('post', `/stock/adjustments/${taken}/reverse`).expect(200)).body.data).toMatchObject({ reversed: true, reversal: { by: 'Asha K' }, lines: [{ change: -1 }] });
  expect(await stock('soap')).toMatchObject([{ onHand: 3, unitCost: 10 }]);
  await call('post', `/stock/adjustments/${added}/reverse`).expect(200);
  expect(await stock('soap')).toMatchObject([{ onHand: 0, unitCost: 50 }]);
  await audit();
});

it('keeps items that have a stock history', async () => {
  const { call, ids, line, adjust, stock } = await shop([shirt, item('Soap'), item('Repair', { kind: 'service', tracked: false, sku: 'FIX' })]);
  expect((await stock()).map(({ name }) => name)).toEqual(['Shirt (S)', 'Shirt (M)', 'Soap']);
  expect((await stock('sh-m')).map(({ name }) => name)).toEqual(['Shirt (M)']);
  await adjust([line('SH-S', 2, 40), line('SOAP', 1, 1)]).expect(201);
  expect((await call('delete', `/items/${ids[0]}`).expect(409)).body.code).toBe('ITEM_HAS_STOCK');
  const change = async (id: string | undefined, data: object) => wrong((await call('put', `/items/${id}`, data).expect(400)).body);
  expect(await change(ids[0], { ...shirt, attributes: [{ name: 'Size', options: ['M'] }], variants: shirt.variants.slice(1) })).toEqual({ variants: 'S has a stock history, so it must stay' });
  expect(await change(ids[1], item('Soap', { tracked: false }))).toEqual({ tracked: 'This item has a stock history, so its stock must stay tracked' });
  expect(await change(ids[1], item('Soap', { kind: 'service' }))).toEqual({ kind: 'This item has a stock history, so it cannot become a service' });
  await call('put', `/items/${ids[0]}`, { ...shirt, attributes: [{ name: 'Size', options: ['S'] }], variants: shirt.variants.slice(0, 1) }).expect(200);
  await call('delete', `/items/${ids[2]}`).expect(200);
});

it('imports opening stock, overwrites it and undoes it', async () => {
  const { call, form, branchId, stock, line, adjust, run, audit } = await shop([shirt, item('Rice', { unit: 'kg' }), item('Free', { forPurchase: false, costPrice: null })]);
  const first = await run([
    { sku: 'sh-s', quantity: 4 }, { sku: 'SH-M', quantity: 2, unitCost: 45, branch: branchId }, { sku: 'RICE', quantity: 2.5 },
    { sku: 'NONE', quantity: 1 }, { sku: 'FREE', quantity: 1 }, { sku: 'FREE', quantity: 0 }, { sku: 'SH-S', quantity: 1.5 }, { sku: 'RICE', quantity: 1, branch: 'x' },
  ]);
  expect(first).toMatchObject({ added: 3, skipped: 1, failed: 4, canUndo: true });
  expect(first.problems.map(({ message }: { message: string }) => message)).toEqual([
    'SKU: No item has the SKU NONE', 'Cost Price: Fill it in, because the item has no cost price', 'The quantity is 0', 'Quantity: Use a whole number for the unit Piece', 'Store: This store does not exist',
  ]);
  expect((await stock()).map(({ onHand, unitCost }) => [onHand, unitCost])).toEqual([[0, null], [2.5, 50], [4, 40], [2, 45]]);
  expect((await call('get', '/onboarding')).body.data.completedSteps).toEqual([3, 4]);
  const keys = ['rice', `${branchId}/SH-S`, `${randomUUID()}/rice`, 'free', 'none'];
  expect((await form('/imports/check').field('module', 'opening_stock').attach('data', Buffer.from(JSON.stringify({ keys, names: {} })), 'data.json').expect(200)).body.data).toEqual({ existing: keys.slice(0, 2), newNames: {} });

  expect(await run([{ sku: 'RICE', quantity: 9 }])).toMatchObject({ added: 0, skipped: 1, problems: [{ message: 'RICE has stock already' }] });
  await adjust([line('SH-S', -1)]).expect(201);
  const second = await run([{ sku: 'RICE', quantity: 3, unitCost: 60 }, { sku: 'SH-S', quantity: 9 }], { duplicates: 'overwrite' });
  expect(second).toMatchObject({ updated: 1, failed: 1, problems: [{ message: 'SKU: This stock has changed since. Correct it under Adjustments.' }] });
  expect(await stock('rice')).toMatchObject([{ onHand: 3, unitCost: 60 }]);

  // Overwritten and counted stock stays.
  expect((await call('post', `/imports/${first.id}/undo`).expect(200)).body.data.undone).toMatchObject({ removed: 1, kept: 2 });
  expect((await stock()).map(({ onHand }) => onHand)).toEqual([0, 3, 3, 0]);
  // After undoing, the same row can be imported again.
  expect(await run([{ sku: 'SH-M', quantity: 7 }])).toMatchObject({ added: 1 });
  await audit();
});

it('never mixes up shops', async () => {
  const [mine, other] = [await shop(), await shop()];
  const { id } = (await mine.adjust([mine.line('SOAP', 1, 1)]).expect(201)).body.data;
  await other.call('get', `/stock/adjustments/${id}`).expect(404);
  await other.call('post', `/stock/adjustments/${id}/reverse`).expect(404);
  await other.adjust([mine.line('SOAP', 1, 1)]).expect(400);
});

it('calculates large values exactly', () => {
  expect(mulDiv(9_999_999_999, 99_999_999, 1000)).toBe(999_999_989_900_000);
  expect([mulDiv(1, 1, 2), mulDiv(1, 1, 3), mulDiv(0, 5, 7)]).toEqual([1, 0, 0]);
});
