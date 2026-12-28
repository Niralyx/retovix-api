import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const TN = '33AABCS1429B1ZS';
const KL = '32AABCS1429B1ZU';
const store = (changes: Record<string, unknown> = {}) => ({
  name: 'Anna Nagar', code: 'ANNA', phone: '+919840112299', street: '12 Second Avenue', line2: '', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600040', taxNumber: '',
  openTime: '08:00', closeTime: '22:00', workingDays: ['mon', 'sat'], ...changes,
});
const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const plan = (tenantId: string, changes: object) => t.connection.collection('subscriptions').updateOne({ tenantId }, { $set: changes });
const PAID = { plan: 'professional', billing: 'monthly', status: 'active', trialEndsAt: null };
type Shop = Awaited<ReturnType<typeof openShop>>;
const stores = async ({ call }: Pick<Shop, 'call'>) => (await call('get', '/stores').expect(200)).body.data;
const counted = async (id: string) => (await t.connection.collection<{ _id: string; branchesCount: number }>('tenants').findOne({ _id: id }))?.branchesCount;

it('adds a store for the price that was accepted, and counts it in the plan', async () => {
  const shop = await openShop(t);
  await plan(shop.id, PAID);
  expect((await stores(shop)).price).toMatchObject({ planName: 'Professional', status: 'active', nowMinor: 159_900, oneMoreMinor: 319_800, oneLessMinor: 0 });
  expect((await shop.call('post', '/stores', { ...store(), priceMinor: 159_900 }).expect(409)).body.code).toBe('PLAN_PRICE_CHANGED');
  await shop.call('post', '/stores', store()).expect(400);
  const { body } = await shop.call('post', '/stores', { ...store(), priceMinor: 319_800 }).expect(201);
  expect(body.data).toMatchObject({ stores: [{ code: 'MAIN', active: true }, { ...store(), active: true, itemsInStock: 0, wrongGstin: false }], price: { nowMinor: 319_800, oneMoreMinor: 479_700 } });
  expect(await counted(shop.id)).toBe(2);
  // Sent twice, or a name in other letters: not a third store.
  expect(wrong((await shop.call('post', '/stores', { ...store({ name: 'anna nagar' }), priceMinor: 479_700 }).expect(400)).body)).toEqual({ name: 'Another store has this name', code: 'Another store has this code' });
  expect(Object.keys(wrong((await shop.call('post', '/stores', { ...store({ name: ' ', code: 'A', phone: '12', state: '', openTime: '25:00', workingDays: [] }), priceMinor: 0 }).expect(400)).body)).sort()).toEqual(['code', 'name', 'openTime', 'phone', 'state', 'workingDays']);
  expect(Object.keys(wrong((await shop.call('post', '/stores', { ...store({ name: 'Third', code: 'T3', postalCode: '12' }), priceMinor: 479_700 }).expect(400)).body))).toEqual(['postalCode']);
});

it('adds nothing after the trial, and no second store on the free plan', async () => {
  const shop = await openShop(t);
  await plan(shop.id, { ...PAID, status: 'trialing', trialEndsAt: new Date(Date.now() - 1000) });
  expect((await shop.call('post', '/stores', { ...store(), priceMinor: 319_800 }).expect(402)).body.code).toBe('PAYMENT_REQUIRED');
  await plan(shop.id, { plan: 'free', status: 'active' });
  expect((await stores(shop)).price).toMatchObject({ maxStores: 1, oneMoreMinor: 0 });
  expect((await shop.call('post', '/stores', { ...store(), priceMinor: 0 }).expect(409)).body.code).toBe('PLAN_STORES_FULL');
  // Two at the same moment, with room for one.
  await plan(shop.id, { ...PAID, plan: 'professional' });
  const add = (n: number, priceMinor: number) => shop.call('post', '/stores', { ...store({ name: `Store ${n}`, code: `S${n}` }), priceMinor });
  for (const n of [2, 3, 4]) await add(n, 159_900 * n).expect(201);
  const both = await Promise.all([add(5, 159_900 * 5), add(6, 159_900 * 5)]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect((await add(7, 159_900 * 6).expect(409)).body.code).toBe('PLAN_STORES_FULL');
  // The copy for the plan repairs itself.
  await t.connection.collection<{ _id: string }>('tenants').updateOne({ _id: shop.id }, { $set: { branchesCount: 9 } });
  await stores(shop);
  expect(await counted(shop.id)).toBe(5);
});

it('sells in the new store from its own stock, with its own address on the bill', async () => {
  const shop = await sellingShop(t);
  const { call } = shop;
  const { price } = await stores(shop);
  const second = (await call('post', '/stores', { ...store(), priceMinor: price.oneMoreMinor }).expect(201)).body.data.stores[1].id as string;
  const { registers } = (await call('post', '/registers', { name: 'Counter 1', code: 'C2', branchId: second, active: true }).expect(201)).body.data;
  const register = registers.find(({ branchId }: { branchId: string }) => branchId === second);
  expect(register).toMatchObject({ branch: 'Anna Nagar', storeClosed: false });
  const sessionId = (await call('post', `/registers/${register.id}/open`, { openingCash: 0 }).expect(201)).body.data.id as string;
  const pay = (total: number) => call('post', '/pos/checkout', { sessionId, lines: [shop.line('SOAP', 1)], discount: null, customerId: null, payments: [{ method: 'cash', amount: total, reference: '' }], expectedTotal: total }).set('Idempotency-Key', randomUUID());
  const { total } = (await call('post', '/pos/quote', { sessionId, lines: [shop.line('SOAP', 1)], discount: null }).expect(200)).body.data;
  expect(wrong((await pay(total).expect(400)).body)).toEqual({ 'lines.0.quantity': 'Out of stock' });
  await call('post', '/stock/adjustments', { branchId: second, date: shop.today, reason: 'opening', reference: '', note: '', lines: [{ variantId: shop.line('SOAP', 1).variantId, quantity: 3, unitCost: 30 }] }).set('Idempotency-Key', randomUUID()).expect(201);
  const { data } = (await pay(total).expect(201)).body;
  expect(data).toMatchObject({ branch: 'Anna Nagar', seller: { phone: '+919840112299', taxNumber: TN } });
  expect(data.number).toMatch(/^C2\//);
  expect(data.seller.address.join(' ')).toContain('12 Second Avenue');
  expect(await shop.onHand('SOAP')).toBe(10);
  expect((await stores(shop)).stores.map(({ itemsInStock }: { itemsInStock: number }) => itemsInStock)).toEqual([2, 1]);

  // Closing: not while a register is open, and the bills stay.
  const status = (active: boolean, priceMinor?: number) => call('patch', `/stores/${second}/status`, { active, priceMinor });
  expect((await status(false).expect(409)).body.code).toBe('STORE_REGISTER_OPEN');
  const held = (await call('post', '/pos/held', { sessionId, lines: [shop.line('SOAP', 1)], discount: null, name: '' }).set('Idempotency-Key', randomUUID()).expect(201)).body.data;
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: total, note: '' }).expect(200);
  expect((await status(false).expect(409)).body.code).toBe('STORE_HAS_HELD_BILLS');
  await (await shop.db()).collection('held_bills').deleteMany({});
  expect(held).toBeDefined();
  expect((await status(false).expect(200)).body.data).toMatchObject({ stores: [{ active: true }, { active: false, itemsInStock: 1 }], price: { nowMinor: price.nowMinor } });
  expect(await counted(shop.id)).toBe(1);
  expect((await call('post', `/registers/${register.id}/open`, { openingCash: 0 }).expect(409)).body.code).toBe('STORE_CLOSED');
  expect((await call('get', '/registers')).body.data).toMatchObject({ registers: [{ storeClosed: false }, { storeClosed: true }], branches: [{ name: 'Main Branch' }] });
  expect((await call('get', '/stock/options')).body.data.branches).toHaveLength(1);
  expect((await call('get', '/reports/options')).body.data.stores).toHaveLength(2);
  await call('get', `/sales/${data.id}`).expect(200);
  const [main] = (await stores(shop)).stores;
  expect((await call('patch', `/stores/${main.id}/status`, { active: false }).expect(409)).body.code).toBe('LAST_STORE');
  expect((await status(true, price.nowMinor + 1).expect(409)).body.code).toBe('PLAN_PRICE_CHANGED');
  await status(true, price.oneMoreMinor).expect(200);
  expect(await counted(shop.id)).toBe(2);
});

it('does not close the last two stores at the same moment', async () => {
  const shop = await openShop(t);
  const { price } = await stores(shop);
  const all = (await shop.call('post', '/stores', { ...store(), priceMinor: price.oneMoreMinor }).expect(201)).body.data.stores as { id: string }[];
  const answers = await Promise.all(all.map(({ id }) => shop.call('patch', `/stores/${id}/status`, { active: false })));
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect((await stores(shop)).stores.filter(({ active }: { active: boolean }) => active)).toHaveLength(1);
});

it('keeps every store with the right GSTIN', async () => {
  const shop = await sellingShop(t);
  const { call } = shop;
  const { price: { oneMoreMinor: priceMinor } } = await stores(shop);
  const kochi = (changes = {}) => store({ name: 'Kochi', code: 'KOCHI', city: 'Kochi', state: 'Kerala', postalCode: '682001', ...changes });
  const add = (data: object) => call('post', '/stores', { ...data, priceMinor });
  expect(wrong((await add(kochi()).expect(400)).body).taxNumber).toMatch(/Kerala.*of the business/);
  expect(wrong((await add(kochi({ taxNumber: TN })).expect(400)).body).taxNumber).toMatch(/Kerala.*above/);
  const second = (await add(kochi({ taxNumber: KL })).expect(201)).body.data.stores[1];
  expect(second).toMatchObject({ taxNumber: KL, wrongGstin: false });
  // Bill numbers of one code would have gaps in each GSTIN.
  expect(wrong((await call('post', '/registers', { name: 'One', code: 'C1', branchId: second.id, active: true }).expect(400)).body).code).toMatch(/another GSTIN/);
  await call('post', '/registers', { name: 'One', code: 'K1', branchId: second.id, active: true }).expect(201);

  // The business gets another number: the main store follows, the other one keeps its own.
  const gst = (gstin: string) => ({ registered: true, registrationType: 'regular', gstin, legalName: 'Siva Foods', tradeName: 'Siva Mart', registeredOn: null });
  await call('put', '/gst-settings', gst('33AABCS1429B2ZR')).expect(200);
  expect((await stores(shop)).stores.map(({ taxNumber }: { taxNumber: string }) => taxNumber)).toEqual(['33AABCS1429B2ZR', KL]);
  await call('put', '/gst-settings', { ...gst(''), registered: false }).expect(200);
  expect((await stores(shop)).stores.map(({ taxNumber }: { taxNumber: string }) => taxNumber)).toEqual(['', '']);
  expect(wrong((await call('put', `/stores/${second.id}`, kochi({ taxNumber: KL })).expect(400)).body).taxNumber).toMatch(/business first/);
  await call('put', '/gst-settings', gst(TN)).expect(200);
  expect((await stores(shop)).stores).toMatchObject([{ wrongGstin: false }, { wrongGstin: true }]);
});

it('the only store follows the business profile, and two do not', async () => {
  const { id, call, token } = await openShop(t);
  const profile = (changes: object) => request(t.app.getHttpServer()).patch(`/v1/organizations/${id}/business-profile`).set({ Authorization: `Bearer ${token}` }).send(changes).expect(200);
  await profile({ phone: '+919840112244', street: '1 New Road' });
  const [main] = (await stores({ call })).stores;
  expect(main).toMatchObject({ phone: '+919840112244', street: '1 New Road' });
  // Its place is changed in the profile only, its name here.
  const saved = (await call('put', `/stores/${main.id}`, store({ name: 'T Nagar', code: 'TN1' })).expect(200)).body.data.stores[0];
  expect(saved).toMatchObject({ name: 'T Nagar', code: 'TN1', openTime: '08:00', street: '1 New Road', phone: '+919840112244' });
  const { price } = await stores({ call });
  const second = (await call('post', '/stores', { ...store(), priceMinor: price.oneMoreMinor }).expect(201)).body.data.stores[1];
  await call('patch', `/stores/${main.id}/status`, { active: false }).expect(200);
  // One is open now, but it is another place than the business.
  await profile({ street: '2 Other Road' });
  expect((await stores({ call })).stores).toMatchObject([{ street: '1 New Road' }, { street: second.street }]);
  await call('put', `/stores/${second.id}`, store({ street: '14 Second Avenue' })).expect(200);
  expect((await stores({ call })).stores[1].street).toBe('14 Second Avenue');
  await call('put', `/stores/${randomUUID()}`, store()).expect(404);
});
