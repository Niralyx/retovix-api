import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { item, sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));

async function shop() {
  const all = await sellingShop(t);
  const { call, line, pay, sessionId } = all;
  const back = (sku: string, quantity: number, restock = true) => ({ variantId: line(sku, 1).variantId, quantity, restock });
  const sell = async (lines: object[], total: number, discount: object | null = null) => (await pay(lines, [{ method: 'cash', amount: total }], total, { discount }).expect(201)).body.data as { id: string; number: string };
  const quote = (sale: string, lines: object[]) => call('post', `/sales/${sale}/returns/quote`, { lines });
  const giveBack = (sale: string, lines: object[], expectedTotal: number, changes: object = {}, key: string = randomUUID()) =>
    call('post', `/sales/${sale}/returns`, { sessionId, lines, reason: 'Wrong item', method: 'cash', reference: '', expectedTotal, ...changes }).set('Idempotency-Key', key);
  return { ...all, back, sell, quote, giveBack };
}

it('takes goods back at the price of the bill, in parts that add up exactly', async () => {
  const { call, db, line, back, sell, quote, giveBack, onHand, sessionId } = await shop();
  // 3 × 45.50 − 10.00 = 126.50
  const sale = await sell([line('SOAP', 3)], 126.5, { type: 'amount', value: 10 });
  expect(await onHand('SOAP')).toBe(7);
  const refunds: number[] = [];
  const costs: number[] = [];
  for (const restock of [true, false, true]) {
    const { total } = (await quote(sale.id, [back('SOAP', 1, restock)]).expect(200)).body.data;
    const { data } = (await giveBack(sale.id, [back('SOAP', 1, restock)], total).expect(201)).body;
    expect(data).toMatchObject({ title: 'Credit Note', saleNumber: sale.number, reason: 'Wrong item', total, refund: { method: 'cash', amount: total }, lines: [{ name: 'Soap', quantity: 1, price: 45.5, restocked: restock }], seller: { taxNumber: '33AABCS1429B1ZS' } });
    expect(data.taxes.map(({ name }: { name: string }) => name)).toEqual(['CGST', 'SGST']);
    refunds.push(total);
    const saved = await (await db()).collection('sale_returns').findOne({ number: data.number });
    costs.push(saved?.lines[0].costMinor);
  }
  expect(refunds.reduce((sum, one) => sum + Math.round(one * 100), 0)).toBe(12650);
  expect(costs).toEqual([3000, 3000, 3000]);
  // The damaged one is not back.
  expect(await onHand('SOAP')).toBe(9);
  expect(wrong((await quote(sale.id, [back('SOAP', 1)]).expect(400)).body)).toEqual({ 'lines.0.quantity': 'All of it was returned already' });

  const view = (await call('get', `/sales/${sale.id}`)).body.data;
  expect(view).toMatchObject({ total: 126.5, payments: [{ method: 'cash', amount: 126.5 }], lines: [{ quantity: 3, returned: 3, counted: true, decimals: 0 }] });
  expect(view.returns.map(({ number }: { number: string }) => number.slice(-5))).toEqual(['R0001', 'R0002', 'R0003']);
  expect((await call('get', '/sales')).body.data.items[0]).toMatchObject({ total: 126.5, refunded: 126.5, methods: ['cash'] });
  expect((await call('get', `/returns?search=${encodeURIComponent(sale.number)}`).expect(200)).body.data).toMatchObject({ total: 3, items: [{ saleNumber: sale.number, method: 'cash', cashier: 'Asha K' }, {}, {}] });
  expect((await call('get', `/returns/${view.returns[0].id}`).expect(200)).body.data.number).toBe(view.returns[0].number);
  // 500 + 126.50 − 126.50
  expect((await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 500, note: '' }).expect(200)).body.data).toMatchObject({ cashSales: 126.5, cashRefunds: 126.5, returnsCount: 3, expectedCash: 500, difference: 0 });
  expect((await giveBack(sale.id, [back('SOAP', 1)], 1).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');
});

it('refunds weighed goods and services, by UPI without touching the cash', async () => {
  const { call, line, back, sell, quote, giveBack, onHand, sessionId } = await shop();
  const sale = await sell([line('RICE', 1.5), line('DELIVERY', 1)], 155);
  // 0.5 of 1.5 kg: 45.00, with 5% inside
  expect((await quote(sale.id, [back('RICE', 0.5)])).body.data).toMatchObject({ total: 45, tax: 2.14, taxes: [{ name: 'CGST', amount: 1.07 }, { name: 'SGST', amount: 1.07 }] });
  const { data } = (await giveBack(sale.id, [back('RICE', 0.5), back('DELIVERY', 1)], 65, { method: 'upi', reference: 'U-9' }).expect(201)).body;
  expect(data).toMatchObject({ total: 65, refund: { method: 'upi', amount: 65, reference: 'U-9' }, lines: [{ restocked: true }, { name: 'Delivery', restocked: null }] });
  expect(await onHand('RICE')).toBe(9);
  expect((await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 655, note: '' })).body.data).toMatchObject({ cashRefunds: 0, difference: 0 });
});

it('never gives money back twice', async () => {
  const { call, line, back, sell, giveBack, onHand } = await shop();
  const sale = await sell([line('SOAP', 2)], 91);
  const key = randomUUID();
  const same = () => giveBack(sale.id, [back('SOAP', 1)], 45.5, {}, key);
  const twice = await Promise.all([same(), same()]);
  expect(twice.map(({ status }) => status)).toEqual([201, 201]);
  expect(twice[0]?.body.data.id).toBe(twice[1]?.body.data.id);
  expect((await giveBack(sale.id, [back('SOAP', 1, false)], 45.5, {}, key).expect(409)).body.code).toBe('RETURN_ALREADY_SAVED');
  // Two cashiers take back the last one.
  const both = await Promise.all([giveBack(sale.id, [back('SOAP', 1)], 45.5), giveBack(sale.id, [back('SOAP', 1)], 45.5)]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 400]);
  expect(await onHand('SOAP')).toBe(10);
  expect((await call('get', '/returns')).body.data.total).toBe(2);
});

it('checks what comes back, the reason and the cash', async () => {
  const { call, line, back, sell, quote, giveBack, itemIds, sessionId } = await shop();
  const sale = await sell([line('SOAP', 2), line('RICE', 1)], 181);
  expect(wrong((await quote(sale.id, [back('SOAP', 0.5), back('RICE', 2), back('DELIVERY', 1)]).expect(400)).body)).toEqual({
    'lines.0.quantity': 'Use a whole number for the unit Piece', 'lines.1.quantity': 'Only 1 can be returned', 'lines.2.variantId': 'This item is not on the bill',
  });
  expect(wrong((await quote(sale.id, []).expect(400)).body)).toEqual({ lines: 'Choose what comes back' });
  expect(wrong((await giveBack(sale.id, [back('SOAP', 1)], 45.5, { reason: ' ' }).expect(400)).body)).toEqual({ reason: 'Write down the reason' });
  expect((await giveBack(sale.id, [back('SOAP', 1)], 45).expect(409)).body.code).toBe('RETURN_TOTAL_CHANGED');
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'out', amount: 650, reason: 'Bank' }).set('Idempotency-Key', randomUUID()).expect(201);
  expect(wrong((await giveBack(sale.id, [back('SOAP', 1)], 45.5).expect(400)).body)).toEqual({ method: 'There is not that much cash in the register' });

  const { data } = (await call('get', `/items/${itemIds[1]}`)).body;
  await call('put', `/items/${itemIds[1]}`, { ...Object.fromEntries(Object.entries(data).filter(([name]) => name in item('x'))), category: null, brand: null, manufacturer: null, returnable: false }).expect(200);
  expect(wrong((await quote(sale.id, [back('SOAP', 1)]).expect(400)).body)).toEqual({ 'lines.0.quantity': 'This item cannot be returned' });
  // Nothing was saved by the refused ones.
  expect((await call('get', `/sales/${sale.id}`)).body.data).toMatchObject({ returns: [], lines: [{ returned: 0, returnable: false }, { returned: 0 }] });
});

it('never mixes up shops', async () => {
  const [mine, other] = [await shop(), await shop()];
  const sale = await mine.sell([mine.line('SOAP', 1)], 45.5);
  const { id } = (await mine.giveBack(sale.id, [mine.back('SOAP', 1)], 45.5).expect(201)).body.data;
  await other.call('get', `/returns/${id}`).expect(404);
  await other.quote(sale.id, [mine.back('SOAP', 1)]).expect(404);
  await other.giveBack(sale.id, [mine.back('SOAP', 1)], 45.5).expect(404);
});
