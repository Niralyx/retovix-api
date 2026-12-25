import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const item = (name: string, changes: Record<string, unknown> = {}) => ({
  name, kind: 'goods', category: null, brand: null, manufacturer: null, unit: 'piece', description: '', images: { front: null, rear: null, others: [] }, attributes: [], variants: [],
  sku: name.toUpperCase(), identifiers: { ean: '', upc: '', isbn: '', mpn: '' }, forSale: true, sellingPrice: 45.5, mrp: null, salesAccount: 'Sales', salesDescription: '', taxRateId: null, hsnCode: '',
  forPurchase: true, costPrice: 30, purchaseAccount: 'Cost of Goods Sold', purchaseDescription: '', tracked: true, inventoryAccount: 'Inventory Asset', valuation: 'fifo', reorderPoint: null, returnable: true,
  size: { length: null, width: null, height: null, unit: 'cm', weight: null, weightUnit: 'kg' }, ...changes,
});
const service = (name: string, sellingPrice: number) => item(name, { kind: 'service', unit: null, tracked: false, sellingPrice, costPrice: null, forPurchase: false });
interface Item { variantId: string; name: string; sku: string; onHand: number | null }

/** Rice (90/kg, 5%), Soap (45.50, 18%) and a service, 10 of each in stock, with an open register that has 500. */
async function shop({ gst = true, soap = 10 } = {}) {
  const { id, call, db } = await openShop(t);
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
  const pay = (lines: object[], payments: object[], expectedTotal: number, { discount = null as object | null, key = String(randomUUID()) } = {}) =>
    call('post', '/pos/checkout', { sessionId, lines, discount, payments: payments.map((one) => ({ reference: '', ...one })), expectedTotal }).set('Idempotency-Key', key);
  const onHand = async (sku: string) => (await items()).find((one) => one.sku === sku)?.onHand;
  return { id, call, db, items, itemIds, line, quote, pay, onHand, sessionId, register, today };
}
const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));

it('finds items by name, category, SKU and barcode', async () => {
  const { call, items, itemIds, sessionId } = await shop();
  expect(await items()).toMatchObject([{ name: 'Delivery', price: 20, onHand: null }, { name: 'Rice', price: 90, unit: 'Kilogram', decimals: 3, onHand: 10 }, { name: 'Soap', price: 45.5, decimals: 0 }]);
  expect(await items('&search=ric')).toHaveLength(1);
  const { data } = (await call('get', `/pos/sessions/${sessionId}`).expect(200)).body;
  expect(data).toMatchObject({ register: 'Counter 1', branch: 'Main Branch', tax: 'charged', categories: [{ name: 'Food' }] });
  expect(await items(`&categoryId=${data.categories[0].id}`)).toMatchObject([{ name: 'Rice' }]);
  const scan = (code: string) => call('get', `/pos/scan?sessionId=${sessionId}&code=${code}`);
  expect((await scan('8901234567894').expect(200)).body.data).toMatchObject({ name: 'Soap', price: 45.5 });
  expect((await scan('soap').expect(200)).body.data.name).toBe('Soap');
  expect((await scan('soa').expect(404)).body.code).toBe('ITEM_CODE_UNKNOWN');
  await call('patch', `/items/${itemIds[1]}/status`, { active: false }).expect(200);
  await scan('soap').expect(404);
  expect(await items()).toHaveLength(2);
});

it('calculates GST, discounts and the total', async () => {
  const { line, quote, call } = await shop();
  const lines = [line('RICE', 1.5), line('SOAP', 2)];
  // The prices include GST.
  expect((await quote(lines).expect(200)).body.data).toMatchObject({
    subtotal: 226, discount: 0, taxInclusive: true, tax: 20.3, total: 226,
    taxes: [{ name: 'CGST', ratePercent: 2.5, taxable: 128.58, amount: 3.21 }, { name: 'SGST', ratePercent: 2.5, amount: 3.21 }, { name: 'CGST', ratePercent: 9, taxable: 77.12, amount: 6.94 }, { name: 'SGST', amount: 6.94 }],
    lines: [{ price: 90, amount: 135, net: 135, onHand: 10 }, { price: 45.5, amount: 91, net: 91 }],
  });
  expect((await quote(lines, { type: 'percent', value: 10 })).body.data).toMatchObject({ subtotal: 226, discount: 22.6, tax: 18.28, total: 203.4, lines: [{ discount: 13.5, net: 135 }, { discount: 9.1 }] });
  expect((await quote([line('SOAP', 2, { type: 'amount', value: 11 })])).body.data).toMatchObject({ total: 80, lines: [{ net: 80 }] });
  await call('put', '/tax-rates/default', { taxRateId: null, pricesIncludeTax: false }).expect(200);
  expect((await quote(lines)).body.data).toMatchObject({ subtotal: 226, taxInclusive: false, tax: 23.14, total: 249.14 });

  expect(wrong((await quote([line('SOAP', 1.5), line('RICE', 1, { type: 'percent', value: 101 }), { ...line('SOAP', 1), variantId: randomUUID() }]).expect(400)).body)).toEqual({
    'lines.0.quantity': 'Use a whole number for the unit Piece', 'lines.1.discount': 'Enter 0 to 100 percent', 'lines.2.variantId': 'This item is not for sale any more. Remove it',
  });
  expect(wrong((await quote([line('SOAP', 1, { type: 'amount', value: 46 })]).expect(400)).body)).toEqual({ 'lines.0.discount': 'The discount is higher than the amount' });
  expect(wrong((await quote([line('SOAP', 1)], { type: 'amount', value: 46 }).expect(400)).body)).toEqual({ discount: 'The discount is higher than the amount' });
  expect(wrong((await quote([line('SOAP', 1), line('SOAP', 2)]).expect(400)).body)).toEqual({ 'lines.1.variantId': 'This item is already in the bill' });
  await quote([]).expect(400);
});

it('charges no GST without a GSTIN', async () => {
  const { line, quote, pay } = await shop({ gst: false });
  expect((await quote([line('SOAP', 2)])).body.data).toMatchObject({ tax: 0, taxes: [], total: 91 });
  expect((await pay([line('SOAP', 2)], [{ method: 'upi', amount: 91 }], 91).expect(201)).body.data).toMatchObject({ title: 'Invoice', seller: { taxNumber: '' } });
});

it('saves the bill with its payments, stock and the cash of the register', async () => {
  const { call, db, line, pay, onHand, sessionId, itemIds } = await shop();
  const { body } = await pay([line('RICE', 1.5), line('SOAP', 2), line('DELIVERY', 1)], [{ method: 'upi', amount: 100, reference: 'UPI-7' }, { method: 'cash', amount: 200 }], 246).expect(201);
  const sale = body.data;
  expect(sale).toMatchObject({
    title: 'Tax Invoice', register: 'Counter 1', cashier: 'Asha K', total: 246, tax: 20.3, received: 300, change: 54,
    seller: { name: 'Siva Mart', legalName: 'Siva Foods', taxNumber: '33AABCS1429B1ZS' }, payments: [{ method: 'upi', amount: 100, reference: 'UPI-7' }, { method: 'cash', amount: 146 }],
    lines: [{ name: 'Rice', hsnCode: '1006', quantity: 1.5, price: 90, amount: 135, taxRatePercent: 5 }, { name: 'Soap' }, { name: 'Delivery', taxRatePercent: 0 }],
  });
  expect(sale.number).toMatch(/^C1\/\d\d-\d\d\/00001$/);
  expect(sale.number.length).toBeLessThanOrEqual(16);
  expect([await onHand('RICE'), await onHand('SOAP')]).toEqual([8.5, 8]);
  const saved = await (await db()).collection('sales').findOne({ number: sale.number });
  expect(saved?.lines.map((one: { costMinor: number }) => one.costMinor)).toEqual([9000, 6000, 0]);

  const second = (await pay([line('SOAP', 1)], [{ method: 'card', amount: 45.5 }], 45.5).expect(201)).body.data;
  expect(second.number).toMatch(/00002$/);
  expect((await call('get', '/sales').expect(200)).body.data).toMatchObject({ total: 2, items: [{ number: second.number, methods: ['card'] }, { itemsCount: 3, total: 246 }] });
  expect((await call('get', '/sales?search=00001')).body.data.total).toBe(1);
  expect((await call('get', `/sales/${sale.id}`).expect(200)).body.data).toEqual(sale);
  expect((await call('delete', `/items/${itemIds[1]}`)).status).toBe(409);

  // 500 at the start + 146 from the bill. Nobody sees it before counting.
  expect((await call('get', `/register-sessions/${sessionId}`)).body.data).toMatchObject({ salesCount: 2, cashSales: null, expectedCash: null });
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'out', amount: 600, reason: 'Bank' }).set('Idempotency-Key', randomUUID()).expect(201);
  expect((await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 46, note: '' }).expect(200)).body.data).toMatchObject({ cashSales: 146, expectedCash: 46, difference: 0 });
  expect((await pay([line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');
});

it('never bills twice, and never sells what is not there', async () => {
  const { call, line, pay, onHand } = await shop({ soap: 3 });
  const key = randomUUID();
  const same = () => pay([line('SOAP', 1)], [{ method: 'cash', amount: 50 }], 45.5, { key });
  const twice = await Promise.all([same(), same()]);
  expect(twice.map(({ status }) => status)).toEqual([201, 201]);
  expect(twice[0]?.body.data.number).toBe(twice[1]?.body.data.number);
  expect((await same()).body.data.number).toBe(twice[0]?.body.data.number);
  expect((await pay([line('SOAP', 2)], [{ method: 'cash', amount: 91 }], 91, { key }).expect(409)).body.code).toBe('SALE_ALREADY_SAVED');
  expect(await onHand('SOAP')).toBe(2);

  // Two people want the last two.
  const both = await Promise.all([pay([line('SOAP', 2)], [{ method: 'cash', amount: 91 }], 91), pay([line('SOAP', 2)], [{ method: 'cash', amount: 91 }], 91)]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 400]);
  expect(wrong(both.find(({ status }) => status === 400)?.body)).toEqual({ 'lines.0.quantity': 'Out of stock' });
  // Rice goes back when soap is missing, and no number is lost.
  expect(wrong((await pay([line('RICE', 1), line('SOAP', 1)], [{ method: 'cash', amount: 200 }], 135.5).expect(400)).body)).toEqual({ 'lines.1.quantity': 'Out of stock' });
  expect(await onHand('RICE')).toBe(10);
  expect((await pay([line('RICE', 1)], [{ method: 'cash', amount: 90 }], 90).expect(201)).body.data.number).toMatch(/00003$/);
  expect((await call('get', '/sales')).body.data.total).toBe(3);
});

it('checks the payment and the total that the cashier saw', async () => {
  const { call, line, pay, itemIds } = await shop();
  const soap = [line('SOAP', 2)];
  expect(wrong((await pay(soap, [{ method: 'cash', amount: 90 }], 91).expect(400)).body)).toEqual({ payments: 'The payment is less than the total' });
  expect(wrong((await pay(soap, [{ method: 'card', amount: 100 }], 91).expect(400)).body)).toEqual({ payments: 'Card and UPI cannot be more than the total' });
  expect(wrong((await pay(soap, [{ method: 'cash', amount: 50 }, { method: 'cash', amount: 50 }], 91).expect(400)).body)).toEqual({ 'payments.1.method': 'Enter each method once' });
  expect(wrong((await pay(soap, [], 91).expect(400)).body)).toEqual({ payments: 'The payment is less than the total' });
  const free = await pay(soap, [], 0, { discount: { type: 'percent', value: 100 } }).expect(201);
  expect(free.body.data).toMatchObject({ total: 0, tax: 0, payments: [] });
  const { data } = (await call('get', `/items/${itemIds[1]}`)).body;
  await call('put', `/items/${itemIds[1]}`, { ...Object.fromEntries(Object.entries(data).filter(([name]) => name in item('x'))), category: null, brand: null, manufacturer: null, sellingPrice: 50 }).expect(200);
  expect((await pay(soap, [{ method: 'cash', amount: 100 }], 91).expect(409)).body.code).toBe('SALE_TOTAL_CHANGED');
});

it('never mixes up shops', async () => {
  const [mine, other] = [await shop(), await shop()];
  const sale = (await mine.pay([mine.line('SOAP', 1)], [{ method: 'cash', amount: 50 }], 45.5).expect(201)).body.data.id as string;
  await other.call('get', `/sales/${sale}`).expect(404);
  await other.call('get', `/pos/sessions/${mine.sessionId}`).expect(404);
  await other.call('post', '/pos/quote', { sessionId: mine.sessionId, lines: [mine.line('SOAP', 1)], discount: null }).expect(404);
  await other.quote([mine.line('SOAP', 1)]).expect(400);
});
