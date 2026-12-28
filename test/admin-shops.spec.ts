import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { ENV, type Env } from '../src/config/env';
import { TenantDatabases } from '../src/database/tenant-databases.service';
import { startApp, type TestApp } from './app';
import { owner } from './owner';
import { sellingShop } from './selling-shop';
import { openShop } from './shop';

let t: TestApp;
let boss: Awaited<ReturnType<typeof owner>>;
beforeAll(async () => { t = await startApp(); boss = await owner(t); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const activity = async (id: string) => (await boss.call('get', `/audit-logs?shopId=${id}`).expect(200)).body.data.items as Record<string, unknown>[];
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

it('lists the shops, finds them and shows one', async () => {
  const shop = await sellingShop(t);
  const quiet = await openShop(t, { businessName: 'Anna Bakery', businessType: 'bakery' });
  await shop.pay([shop.line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5).expect(201);
  const names = async (query: string) => (await boss.call('get', `/tenants?${query}`).expect(200)).body.data.items.map(({ name }: { name: string }) => name);
  expect(await names('')).toEqual(['Anna Bakery', 'Siva Mart']);
  expect([await names('search=anna'), await names('search=shop1@'), await names('search=('), await names('status=suspended')]).toEqual([['Anna Bakery'], ['Siva Mart'], [], []]);
  await boss.call('get', '/tenants?status=gone').expect(400);

  const view = (await boss.call('get', `/tenants/${shop.id}`).expect(200)).body.data;
  expect(view).toMatchObject({
    name: 'Siva Mart', number: expect.stringMatching(/^601\d{8}$/), businessType: 'Grocery & Departmental Store', status: 'active', owner: { name: 'Asha K', email: 'shop1@example.com' }, people: 1,
    currency: 'INR', timezone: 'Asia/Kolkata', today: shop.today, reachable: true, suspension: null, subscription: { planName: 'Professional', status: 'trialing', trialDaysLeft: 15 },
  });
  expect(view.stores).toHaveLength(1);
  expect(Date.now() - Date.parse(view.lastSaleAt)).toBeLessThan(60_000);
  expect((await boss.call('get', `/tenants/${quiet.id}`)).body.data).toMatchObject({ lastSaleAt: null, reachable: true });
  await boss.call('get', '/tenants/x').expect(404);
});

it('shows a shop whose database does not answer, instead of a wrong number', async () => {
  const { id, db } = await openShop(t, { businessName: 'Broken Shop' });
  await (await db()).collection<{ _id: string }>('tenant_meta').updateOne({ _id: id }, { $set: { other: true } });
  await (await db()).collection('tenant_meta').insertOne({ _id: randomUUID() as never });
  // As after a restart: the check of the database runs again.
  const { checked } = t.app.get<{ checked: Set<string> }>(TenantDatabases);
  checked.delete(id);
  const { items } = (await boss.call('get', '/tenants').expect(200)).body.data;
  expect(items).toHaveLength(3);
  expect(items[0]).toMatchObject({ name: 'Broken Shop', lastSaleAt: null, reachable: false });
  expect((await boss.call('get', `/tenants/${id}`).expect(200)).body.data).toMatchObject({ stores: [], reachable: false });
});

it('shows the same sales as the shop sees, and writes down that someone looked', async () => {
  const shop = await sellingShop(t);
  await shop.pay([shop.line('SOAP', 2)], [{ method: 'upi', amount: 91 }], 91).expect(201);
  const days = `from=${shop.today}&to=${shop.today}`;
  const seen = (await boss.call('get', `/tenants/${shop.id}/sales?${days}`).expect(200)).body.data;
  expect(seen).toMatchObject({ totals: { bills: 1, net: 91 }, payments: [{ method: 'upi', net: 91 }] });
  expect(seen).toEqual((await shop.call('get', `/reports/sales?${days}`)).body.data);
  await boss.call('get', `/tenants/${shop.id}/sales?${days}`).expect(200);
  expect(await activity(shop.id)).toMatchObject([{ action: 'sales_viewed', admin: 'Nila R', shop: 'Siva Mart', details: shop.today }]);
  await boss.call('get', `/tenants/${shop.id}/sales?from=${shop.today}&to=2020-01-01`).expect(400);
  await boss.call('get', `/tenants/x/sales?${days}`).expect(404);
});

it('suspends a shop at once and opens it again, with a reason, an email and a record', async () => {
  const shop = await openShop(t, { businessName: 'Late Payer' });
  const act = (what: string, reason = 'Not paid since November') => boss.call('post', `/tenants/${shop.id}/${what}`, { reason });
  expect(wrong((await act('suspend', ' ').expect(400)).body)).toEqual({ reason: 'Write down the reason' });
  expect((await act('reactivate').expect(409)).body.code).toBe('CONFLICT');
  await shop.call('get', '/items').expect(200);
  const both = await Promise.all([act('suspend'), act('suspend')]);
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(both.find(({ status }) => status === 200)?.body.data).toMatchObject({ status: 'suspended', suspension: { by: 'Nila R', reason: 'Not paid since November' } });
  expect((await shop.call('get', '/items').expect(403)).body.code).toBe('ORGANIZATION_SUSPENDED');
  const mails = await t.emails();
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({ subject: 'Late Payer is suspended', text: expect.stringContaining('Reason: Not paid since November') });

  expect((await act('reactivate', 'Paid').expect(200)).body.data).toMatchObject({ status: 'active', suspension: null });
  await shop.call('get', '/items').expect(200);
  expect((await t.emails())[0]).toMatchObject({ subject: 'Late Payer is open again' });
  expect(await activity(shop.id)).toMatchObject([{ action: 'shop_reopened', reason: 'Paid' }, { action: 'shop_suspended', reason: 'Not paid since November' }]);
});

it('extends a trial and changes the plan', async () => {
  const shop = await openShop(t);
  const set = (changes: object) => boss.call('put', `/tenants/${shop.id}/subscription`, { plan: 'premium', billing: 'yearly', status: 'trialing', trialEndsOn: inDays(40), reason: 'Asked by phone', ...changes });
  const { subscription } = (await set({}).expect(200)).body.data;
  expect(subscription).toMatchObject({ planName: 'Premium', status: 'trialing' });
  expect([40, 41]).toContain(subscription.trialDaysLeft); // depends on the time of day
  // The end of that day in India.
  expect(subscription.trialEndsAt).toBe(`${inDays(40)}T18:29:59.000Z`);
  expect(wrong((await set({ trialEndsOn: null }).expect(400)).body)).toEqual({ trialEndsOn: 'Choose a date' });
  expect(wrong((await set({ trialEndsOn: '2020-01-01' }).expect(400)).body)).toEqual({ trialEndsOn: 'Choose today or a later day' });
  expect(wrong((await set({ trialEndsOn: inDays(500) }).expect(400)).body)).toEqual({ trialEndsOn: 'Choose a day within one year' });
  expect(wrong((await set({ reason: '' }).expect(400)).body)).toEqual({ reason: 'Write down the reason' });

  expect((await set({ status: 'active', trialEndsOn: null, plan: 'standard' }).expect(200)).body.data.subscription).toMatchObject({ planName: 'Standard', status: 'active', trialEndsAt: null });
  // The shop cannot turn its paid plan back into a trial.
  const { token } = await t.login({ email: String((await boss.call('get', `/tenants/${shop.id}`)).body.data.owner.email), password: 'Mango-river-42' });
  const change = await request(t.app.getHttpServer()).patch(`/v1/organizations/${shop.id}/subscription`).set({ Authorization: `Bearer ${token}` }).send({ plan: 'premium', billing: 'yearly' });
  expect(change.body.code).toBe('PLAN_IS_PAID');
  expect((await set({ plan: 'free' }).expect(200)).body.data.subscription).toMatchObject({ planName: 'Free', status: 'active' });
  const [free, paid, trial] = await activity(shop.id);
  expect(free?.details).toBe('Standard yearly, paid → Free');
  expect(paid?.details).toMatch(/^Premium yearly, trial until .+ → Standard yearly, paid$/);
  expect(trial).toMatchObject({ action: 'plan_changed', reason: 'Asked by phone' });
});

it('brings the wish for a plan to our team, until the plan is set', async () => {
  t.app.get<Env>(ENV).alertEmail = 'team@example.com';
  const [shop, quiet] = [await openShop(t), await openShop(t)];
  const send = (method: 'post' | 'delete', body: object = {}, token = shop.token) => request(t.app.getHttpServer())[method](`/v1/organizations/${shop.id}/plan-request`).set({ Authorization: `Bearer ${token}` }).send(body);
  const wish = { plan: 'standard', billing: 'monthly', phone: '', note: '' };
  expect(wrong((await send('post', { ...wish, plan: 'gold', phone: '12' }).expect(400)).body)).toEqual({ plan: 'Select a plan', phone: 'Enter a valid phone number' });
  await send('post', wish, quiet.token).expect(404);
  expect((await send('post', wish).expect(200)).body.data).toMatchObject({ plan: 'professional', status: 'trialing', trialUsed: false, request: { planName: 'Standard', billing: 'monthly' } });
  const [mail, ...more] = await t.emails();
  expect(more).toEqual([]);
  expect(mail).toMatchObject({ to: 'team@example.com', subject: 'Siva Mart asks for a plan' });
  expect(mail?.text).toContain(`http://localhost:5174/shops/${shop.id}`);
  // Another wish replaces it. No second email in the same hour, unless the hour has just changed.
  const view = (await send('post', { plan: 'premium', billing: 'yearly', phone: '+919840112233', note: ' Call after 4 ' }).expect(200)).body.data;
  expect(view.request).toEqual({ plan: 'premium', planName: 'Premium', billing: 'yearly', at: expect.any(String) });
  expect((await t.emails()).length).toBeLessThanOrEqual(1);

  const asked = async () => (await boss.call('get', '/tenants?asked=true').expect(200)).body.data as { total: number; items: { id: string; planRequest: object | null }[] };
  expect(await asked()).toMatchObject({ total: 1, items: [{ id: shop.id, planRequest: { planName: 'Premium', billing: 'yearly', phone: '+919840112233', note: 'Call after 4' } }] });
  expect((await boss.call('get', `/tenants/${quiet.id}`).expect(200)).body.data.planRequest).toBeNull();
  const set = (changes: object) => boss.call('put', `/tenants/${shop.id}/subscription`, { plan: 'premium', billing: 'yearly', status: 'trialing', trialEndsOn: inDays(9), reason: 'Paid', ...changes }).expect(200);
  // More days of trial do not answer it, a paid plan does.
  expect((await set({})).body.data.planRequest).not.toBeNull();
  expect((await set({ status: 'active', trialEndsOn: null })).body.data).toMatchObject({ planRequest: null, subscription: { status: 'active', request: null } });
  expect((await asked()).total).toBe(0);

  await send('post', wish).expect(200);
  expect((await send('delete').expect(200)).body.data.request).toBeNull();
  expect((await asked()).total).toBe(0);
});
