import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const percent = (value: number) => ({ type: 'percent', value });
const amount = (value: number) => ({ type: 'amount', value });

it('lets a cashier give only as much discount as the owner allows', async () => {
  const { id, call, line, quote, pay, sessionId } = await sellingShop(t);
  const become = (role: string) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: { role } });
  const limit = (discountLimit: unknown) => call('put', '/billing-settings', { roundTotal: false, discountLimit });
  const start = async () => (await call('get', `/pos/sessions/${sessionId}`).expect(200)).body.data.discountLimit as number | null;
  const soap = (discount: object | null = null) => [line('SOAP', 2, discount)];

  // Nothing changes for a shop that sets no limit.
  expect((await call('get', '/billing-settings')).body.data).toMatchObject({ roundTotal: false, discountLimit: null });
  await become('cashier');
  await quote(soap(percent(100))).expect(200);
  await become('owner');

  expect(wrong((await limit(101).expect(400)).body)).toEqual({ discountLimit: 'Enter 0 to 100 percent' });
  expect((await limit(10).expect(200)).body.data).toMatchObject({ roundTotal: false, discountLimit: 10 });
  // Another change of the preferences keeps it.
  expect((await call('put', '/billing-settings', { roundTotal: false }).expect(200)).body.data.discountLimit).toBe(10);

  for (const role of ['owner', 'manager']) {
    await become(role);
    expect(await start()).toBeNull();
    await quote(soap(percent(50))).expect(200);
  }
  await become('cashier');
  expect(await start()).toBe(10);
  const message = 'You can give at most 10% discount';
  // 2 × 45.50 = 91.00
  await quote(soap(percent(10))).expect(200);
  await quote(soap(amount(9.1))).expect(200);
  await quote(soap(), amount(9.1)).expect(200);
  expect(wrong((await quote(soap(amount(9.11))).expect(400)).body)).toEqual({ 'lines.0.discount': message });
  expect(wrong((await quote([line('RICE', 1), line('SOAP', 2, percent(10.01))]).expect(400)).body)).toEqual({ 'lines.1.discount': message });
  expect(wrong((await quote(soap(), percent(11)).expect(400)).body)).toEqual({ discount: message });
  // Both together do not make it more.
  expect(wrong((await quote(soap(percent(10)), percent(5)).expect(400)).body)).toEqual({ discount: message });
  expect(wrong((await pay(soap(percent(50)), [{ method: 'cash', amount: 45.5 }], 45.5).expect(400)).body)).toEqual({ 'lines.0.discount': message });
  expect((await pay(soap(percent(10)), [{ method: 'cash', amount: 81.9 }], 81.9).expect(201)).body.data).toMatchObject({ discount: 9.1, total: 81.9 });

  await become('owner');
  await limit(0).expect(200);
  await become('cashier');
  expect(await start()).toBe(0);
  await quote(soap()).expect(200);
  expect(wrong((await quote(soap(), amount(1)).expect(400)).body)).toEqual({ discount: 'You cannot give discounts' });
  await limit(null).expect(403);
  await become('owner');
  expect((await limit(null).expect(200)).body.data.discountLimit).toBeNull();
});

it('closes with every payment, the discounts and the cancelled bills', async () => {
  const { call, line, pay, sessionId, register } = await sellingShop(t);
  const first = (await pay([line('SOAP', 2, amount(1))], [{ method: 'cash', amount: 50 }, { method: 'upi', amount: 60 }], 90).expect(201)).body.data;
  await pay([line('RICE', 1)], [{ method: 'card', amount: 90 }], 90).expect(201);
  const mistake = (await pay([line('RICE', 2, amount(5))], [{ method: 'upi', amount: 175 }], 175).expect(201)).body.data;
  await call('post', `/sales/${mistake.id}/cancel`, { reason: 'Billed twice' }).expect(200);
  await call('post', `/sales/${first.id}/returns`, { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method: 'upi', reference: '', expectedTotal: 45 })
    .set('Idempotency-Key', '7b0c7a55-2f0e-4a4b-9a63-1f4f8f1d2c10').expect(201);

  const session = async (id: string) => (await call('get', `/register-sessions/${id}`).expect(200)).body.data;
  expect((await session(sessionId)).closing).toBeNull();
  const closed = (await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 530, note: '' }).expect(200)).body.data;
  expect(closed).toMatchObject({ expectedCash: 530, difference: 0, cashSales: 30, salesCount: 2, cancelledCount: 1, returnsCount: 1 });
  expect(closed.closing).toEqual({
    payments: [{ method: 'cash', received: 30, refunded: 0, net: 30 }, { method: 'card', received: 90, refunded: 0, net: 90 }, { method: 'upi', received: 60, refunded: 45, net: 15 }],
    total: 135, discounts: 1, cancelled: 175,
  });

  // The next session starts at zero, and the closed one stays as it was.
  const next = (await call('post', `/registers/${register}/open`, { openingCash: 0 }).expect(201)).body.data.id as string;
  expect((await call('post', `/register-sessions/${next}/close`, { countedCash: 0, note: '' }).expect(200)).body.data.closing).toEqual({ payments: [], total: 0, discounts: 0, cancelled: 0 });
  expect((await session(sessionId)).closing).toEqual(closed.closing);
});
