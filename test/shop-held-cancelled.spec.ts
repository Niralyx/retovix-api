import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));

async function shop(options?: Parameters<typeof sellingShop>[1]) {
  const all = await sellingShop(t, options);
  const { call, sessionId } = all;
  const hold = (lines: object[], { name = '', discount = null as object | null, key = String(randomUUID()) } = {}) => call('post', '/pos/held', { sessionId, lines, discount, name }).set('Idempotency-Key', key);
  const held = async () => (await call('get', `/pos/held?sessionId=${sessionId}`).expect(200)).body.data.items as { id: string; name: string }[];
  const resume = (id: string, key: string = randomUUID()) => call('post', `/pos/held/${id}/resume`).set('Idempotency-Key', key);
  const cancel = (id: string, reason = 'Billed twice') => call('post', `/sales/${id}/cancel`, { reason });
  const close = (countedCash: number) => call('post', `/register-sessions/${sessionId}/close`, { countedCash, note: '' });
  return { ...all, hold, held, resume, cancel, close };
}

it('rounds the total to a whole rupee, and leaves the taxes alone', async () => {
  const { call, line, quote, pay } = await shop({ rounding: true });
  expect((await call('get', '/billing-settings').expect(200)).body.data).toMatchObject({ roundTotal: true, discountLimit: null });
  expect((await quote([line('SOAP', 1)])).body.data).toMatchObject({ subtotal: 45.5, tax: 6.94, rounding: 0.5, total: 46 });
  expect((await quote([line('SOAP', 1, { type: 'amount', value: 0.1 })])).body.data).toMatchObject({ rounding: -0.4, total: 45 });
  expect((await quote([line('SOAP', 2)])).body.data).toMatchObject({ rounding: 0, total: 91 });
  expect((await pay([line('SOAP', 3)], [{ method: 'cash', amount: 200 }], 136.5).expect(409)).body.code).toBe('SALE_TOTAL_CHANGED');
  const { data } = (await pay([line('SOAP', 3)], [{ method: 'cash', amount: 200 }], 137).expect(201)).body;
  expect(data).toMatchObject({ rounding: 0.5, total: 137, change: 63 });

  // 45.50 → 46, 91.00 → 91, 136.50 → 137: all together what was paid.
  const giveBack = async (expectedTotal: number) => (await call('post', `/sales/${data.id}/returns`, { sessionId: (await call('get', '/registers')).body.data.registers[0].session.id, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Wrong item', method: 'cash', reference: '', expectedTotal }).set('Idempotency-Key', randomUUID()).expect(201)).body.data;
  expect(await giveBack(46)).toMatchObject({ rounding: 0.5, total: 46, subtotal: 45.5 });
  // A saved bill keeps its rounding when the shop stops to round.
  expect((await call('put', '/billing-settings', { roundTotal: false }).expect(200)).body.data).toMatchObject({ roundTotal: false, discountLimit: null });
  expect(await giveBack(45)).toMatchObject({ rounding: -0.5 });
  expect(await giveBack(46)).toMatchObject({ rounding: 0.5 });
  expect((await call('get', `/sales/${data.id}`)).body.data).toMatchObject({ rounding: 0.5, total: 137 });
  expect((await call('get', '/sales')).body.data.items[0]).toMatchObject({ total: 137, refunded: 137 });
  expect((await quote([line('SOAP', 1)])).body.data).toMatchObject({ rounding: 0, total: 45.5 });
});

it('holds a bill and gives it back to one cashier', async () => {
  const { hold, held, resume, line, pay, onHand } = await shop();
  const discount = { type: 'percent', value: 10 };
  const key = randomUUID();
  const lines = [line('RICE', 1.5, { type: 'amount', value: 5 }), line('SOAP', 2)];
  const twice = await Promise.all([hold(lines, { name: ' Blue shirt ', discount, key }), hold(lines, { name: 'Blue shirt', discount, key })]);
  expect(twice.map(({ status }) => status)).toEqual([201, 201]);
  // Changed after a lost answer: the same bill, not a second one.
  await hold([...lines, line('DELIVERY', 1)], { name: 'Blue shirt', discount, key }).expect(201);
  expect(await held()).toMatchObject([{ name: 'Blue shirt', register: 'Counter 1', cashier: 'Asha K', itemsCount: 3, total: 216.9 }]);
  expect([await onHand('RICE'), await onHand('SOAP')]).toEqual([10, 10]);

  const id = (await held())[0]?.id ?? '';
  const both = await Promise.all([resume(id, key), resume(id)]);
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
  const winner = both[0]?.status === 200 ? key : null;
  expect(both.find(({ status }) => status === 200)?.body.data).toEqual({
    discount, customer: null, lines: [
      { variantId: line('RICE', 1).variantId, name: 'Rice', sku: 'RICE', unit: 'Kilogram', decimals: 3, price: 90, quantity: 1.5, discount: { type: 'amount', value: 5 } },
      { variantId: line('SOAP', 1).variantId, name: 'Soap', sku: 'SOAP', unit: 'Piece', decimals: 0, price: 45.5, quantity: 2, discount: null },
      { variantId: line('DELIVERY', 1).variantId, name: 'Delivery', sku: 'DELIVERY', unit: '', decimals: 3, price: 20, quantity: 1, discount: null },
    ],
  });
  if (winner) await resume(id, winner).expect(200);
  expect(await held()).toEqual([]);
  expect((await hold(lines, { key }).expect(409)).body.code).toBe('HELD_BILL_TAKEN');

  // Paid already, only the answer was lost.
  const paid = randomUUID();
  await pay([line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5, { key: paid }).expect(201);
  expect((await hold([line('SOAP', 1)], { key: paid }).expect(409)).body.code).toBe('SALE_ALREADY_SAVED');
});

it('keeps held bills for the store, and deletes them', async () => {
  const [mine, other] = [await shop(), await shop()];
  const id = (await mine.hold([mine.line('SOAP', 50)]).expect(201)).body.data.id as string;
  expect(wrong((await mine.hold([mine.line('SOAP', 0.5)]).expect(400)).body)).toEqual({ 'lines.0.quantity': 'Use a whole number for the unit Piece' });
  await other.resume(id).expect(404);
  await other.call('delete', `/pos/held/${id}`).expect(404);
  expect(await other.held()).toEqual([]);
  await mine.close(500).expect(200);
  expect((await mine.call('get', `/pos/held?sessionId=${mine.sessionId}`).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');
  const next = (await mine.call('post', `/registers/${mine.register}/open`, { openingCash: 0 }).expect(201)).body.data.id as string;
  expect((await mine.call('get', `/pos/held?sessionId=${next}`)).body.data.items).toMatchObject([{ id }]);
  await mine.call('delete', `/pos/held/${id}`).expect(200);
  await mine.call('delete', `/pos/held/${id}`).expect(404);
});

it('cancels a bill: stock and cash go back, the number stays', async () => {
  const { call, db, line, pay, cancel, onHand, close } = await shop();
  const { data } = (await pay([line('RICE', 1.5), line('SOAP', 2), line('DELIVERY', 1)], [{ method: 'upi', amount: 100 }, { method: 'cash', amount: 200 }], 246).expect(201)).body;
  expect(data).toMatchObject({ cancelled: null, cancellable: true });
  expect(wrong((await cancel(data.id, ' ').expect(400)).body)).toEqual({ reason: 'Write down the reason' });
  const twice = await Promise.all([cancel(data.id), cancel(data.id)]);
  expect(twice.map(({ status }) => status)).toEqual([200, 200]);
  expect(twice[0]?.body.data).toMatchObject({ number: data.number, total: 246, payments: [{ amount: 100 }, { amount: 146 }], cancellable: false, cancelled: { by: 'Asha K', reason: 'Billed twice' } });
  expect([await onHand('RICE'), await onHand('SOAP')]).toEqual([10, 10]);
  const balances = await (await db()).collection('stock_balances').find().toArray();
  expect(balances.map(({ valueMinor }) => valueMinor).sort()).toEqual([30000, 60000]);
  expect((await call('get', '/sales')).body.data.items).toMatchObject([{ number: data.number, cancelled: true }]);
  const back = { lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }] };
  expect((await call('post', `/sales/${data.id}/returns/quote`, back).expect(409)).body.code).toBe('SALE_CANCELLED');
  expect((await pay([line('SOAP', 2)], [{ method: 'cash', amount: 91 }], 91).expect(201)).body.data.number).toMatch(/00002$/);
  expect((await close(591).expect(200)).body.data).toMatchObject({ salesCount: 1, cancelledCount: 1, cashSales: 91, expectedCash: 591, difference: 0 });
});

it('cancels nothing that is closed, older, partly returned or without its cash', async () => {
  const [mine, other] = [await shop(), await shop()];
  const { call, db, line, pay, cancel, close, sessionId } = mine;
  const sell = async () => (await pay([line('SOAP', 2)], [{ method: 'cash', amount: 91 }], 91).expect(201)).body.data.id as string;
  const [returned, old, last] = [await sell(), await sell(), await sell()];
  await other.cancel(last).expect(404);
  const back = { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method: 'cash', reference: '', expectedTotal: 45.5 };
  await call('post', `/sales/${returned}/returns`, back).set('Idempotency-Key', randomUUID()).expect(201);
  expect((await cancel(returned).expect(409)).body.code).toBe('SALE_HAS_RETURNS');
  await (await db()).collection<{ _id: string }>('sales').updateOne({ _id: old }, { $set: { date: '2026-01-01' } });
  expect((await cancel(old).expect(409)).body.code).toBe('SALE_CANCEL_TOO_LATE');
  expect((await call('get', `/sales/${old}`)).body.data.cancellable).toBe(false);
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'out', amount: 700, reason: 'Bank' }).set('Idempotency-Key', randomUUID()).expect(201);
  expect((await cancel(last).expect(409)).body.code).toBe('REGISTER_CASH_SHORT');
  await close(27.5).expect(200);
  expect((await cancel(last).expect(409)).body.code).toBe('SALE_CANCEL_TOO_LATE');
  expect((await call('get', `/sales/${last}`)).body.data).toMatchObject({ cancelled: null, cancellable: false });
});

it('a return and a cancellation at the same moment: only one wins', async () => {
  const { call, line, pay, cancel, onHand, sessionId } = await shop();
  const id = (await pay([line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5).expect(201)).body.data.id as string;
  const back = { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method: 'cash', reference: '', expectedTotal: 45.5 };
  const both = await Promise.all([cancel(id), call('post', `/sales/${id}/returns`, back).set('Idempotency-Key', randomUUID())]);
  expect(both.filter(({ status }) => status < 300)).toHaveLength(1);
  expect(await onHand('SOAP')).toBe(10);
});
