import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const patch = (path: string, token: string, body: object) =>
  request(t.app.getHttpServer()).patch(`/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
let count = 0;
async function business(changes: Record<string, unknown> = {}, ready = true) {
  const { token } = await t.createUser(`owner${++count}@example.com`);
  const { body } = await t.post('/organizations', {
    vertical: 'retail', businessName: 'Siva Mart', phone: '+919840112233', businessType: 'grocery', country: 'IN', state: 'Tamil Nadu',
    gstin: '33AABCS1429B1ZS', street: null, timezone: 'Asia/Kolkata', currency: 'INR', inventoryStartDate: '2026-04-01', ...changes,
  }, { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }).expect(202);
  const id = body.data.tenantId as string;
  if (ready) await t.emails();
  return { token, id, profile: `/organizations/${id}/business-profile`, subscription: `/organizations/${id}/subscription` };
}

it('reads and changes business settings in both databases, only what was sent', async () => {
  const { token, id, profile } = await business({ fiscalYearStartMonth: 1 });
  const before = (await t.get(profile, token).expect(200)).body.data;
  expect(before).toMatchObject({ businessName: 'Siva Mart', country: 'IN', street: '', language: 'en', fiscalYearStartMonth: 1, gstin: '33AABCS1429B1ZS', businessTypeLabel: 'Grocery & Departmental Store' });

  const changes = { businessName: 'Siva Super Mart', street: '42 Anna Salai', fiscalYearStartMonth: 4, gstin: '' };
  const saved = await patch(profile, token, changes).expect(200);
  expect(saved.body.data).toEqual({ ...before, ...changes });
  expect((await t.get(profile, token)).body.data).toEqual({ ...before, ...changes });
  const platform = await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: id });
  expect(platform).toMatchObject({ name: 'Siva Super Mart', gstin: '', address: { street: '42 Anna Salai', state: 'Tamil Nadu', country: 'IN' }, fiscalYearStartMonth: 4 });
  const [listed] = (await t.get('/organizations', token)).body.data.tenants;
  expect(listed).toMatchObject({ name: 'Siva Super Mart', slug: 'siva-mart' });
});

it('refuses wrong, empty and fixed settings', async () => {
  const { token, profile } = await business();
  const bad = await patch(profile, token, { businessName: ' ', phone: null, gstin: 'X', fiscalYearStartMonth: 13, timezone: 'Mars/One' }).expect(400);
  expect(bad.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['businessName', 'fiscalYearStartMonth', 'gstin', 'phone', 'timezone']);
  for (const fixed of [{ country: 'US' }, { businessType: 'bakery' }, { vertical: 'restaurant' }]) await patch(profile, token, fixed).expect(400);
  expect((await t.get(profile, token)).body.data.businessName).toBe('Siva Mart');
});

it('nobody else can read or change the settings or the plan', async () => {
  const mine = await business();
  const other = await business();
  for (const path of [mine.profile, mine.subscription]) {
    expect((await t.get(path, other.token).expect(404)).body.code).toBe('NOT_FOUND');
    await t.get(path).expect(401);
  }
  await patch(mine.profile, other.token, { businessName: 'Stolen' }).expect(404);
  await patch(mine.subscription, other.token, { plan: 'free', billing: 'yearly' }).expect(404);
  expect((await t.get(mine.profile, mine.token)).body.data.businessName).toBe('Siva Mart');
});

it('answers clearly while a business is being set up or is suspended', async () => {
  const { token, id, profile, subscription } = await business({}, false);
  expect((await t.get(profile, token).expect(409)).body.code).toBe('ORGANIZATION_NOT_READY');
  await t.connection.collection<{ _id: string }>('tenants').updateOne({ _id: id }, { $set: { status: 'suspended' } });
  expect((await t.get(subscription, token).expect(403)).body.code).toBe('ORGANIZATION_SUSPENDED');
});

it('changes the plan during the trial, gives one trial only, and asks for payment after it', async () => {
  const { token, id, subscription } = await business({ plan: 'free', billing: 'monthly' });
  const change = (plan: string, billing = 'monthly') => patch(subscription, token, { plan, billing });
  expect((await t.get(subscription, token).expect(200)).body.data).toMatchObject({ plan: 'free', status: 'active', trialDaysLeft: 0, perPeriodMinor: 0 });

  const paid = (await change('standard').expect(200)).body.data;
  expect(paid).toMatchObject({ status: 'trialing', trialDaysLeft: 15, perMonthMinor: 79_900, perPeriodMinor: 79_900 });
  const yearly = (await change('premium', 'yearly').expect(200)).body.data;
  expect(yearly).toMatchObject({ planName: 'Premium', perMonthMinor: 209_900, perPeriodMinor: 2_518_800, trialEndsAt: paid.trialEndsAt });
  await change('free').expect(200);
  expect((await change('standard')).body.data.trialEndsAt).toBe(paid.trialEndsAt);

  await t.connection.collection('subscriptions').updateOne({ tenantId: id }, { $set: { trialEndsAt: new Date(Date.now() - 1000) } });
  expect((await t.get(subscription, token)).body.data).toMatchObject({ status: 'trial_ended', trialDaysLeft: 0 });
  expect((await change('premium').expect(402)).body.code).toBe('PAYMENT_REQUIRED');
  await change('free').expect(200);
  await change('standard').expect(402);
  await change('gold').expect(400);
});

it('lists the plans without sign-in', async () => {
  const { data } = (await t.get('/organization/plans').expect(200)).body;
  expect(data.map((p: { code: string }) => p.code)).toEqual(['free', 'standard', 'professional', 'premium']);
  expect(data[2]).toMatchObject({ monthlyMinor: 159_900, yearlyMinor: 129_900, trialDays: 15 });
});
