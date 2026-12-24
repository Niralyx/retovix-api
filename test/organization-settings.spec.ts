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
  for (const fixed of [{ country: 'US' }, { businessType: 'cafe' }, { businessType: null }, { vertical: 'restaurant' }, { email: 'x@y.co' }]) await patch(profile, token, fixed).expect(400);
  expect((await t.get(profile, token)).body.data.businessName).toBe('Siva Mart');
});

it('saves the whole profile form, finishes setup step 1 and keeps the only branch the same', async () => {
  const { token, id, profile } = await business();
  const before = (await t.get(profile, token)).body.data;
  expect(before).toMatchObject({ email: `owner${count}@example.com`, website: '', logo: null, line2: '', dateFormat: 'dd MMM yyyy' });
  const changes = {
    businessType: 'bakery', website: 'https://sivamart.in/shop', street: '42 Anna Salai', line2: 'Floor 2', city: 'Chennai', postalCode: '600002', dateFormat: 'dd/MM/yyyy',
  };
  const saved = (await patch(profile, token, changes).expect(200)).body.data;
  expect(saved).toEqual({ ...before, ...changes, businessTypeLabel: 'Bakery & Sweet Shop' });
  expect((await patch(profile, token, { website: '', line2: '' }).expect(200)).body.data).toMatchObject({ website: '', line2: '', city: 'Chennai' });

  const opened = await t.post('/organization/auth/select-tenant', { tenantId: id }, { Authorization: `Bearer ${token}` });
  const setup = (await t.get('/tenant/onboarding', opened.body.data.accessToken)).body.data;
  expect(setup).toMatchObject({ completedSteps: [1], currentStep: 2, businessType: 'bakery' });
  const platform = await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: id });
  expect(platform).toMatchObject({ onboardingStep: 2, onboardingCompleted: false, businessType: 'bakery' });
  const [branch] = await t.connection.useDb(platform?.dbName ?? '').collection('branches').find().toArray();
  // The modules were chosen for the first type and may be in use.
  expect(branch).toMatchObject({ businessType: 'bakery', address: { city: 'Chennai' }, taxNumber: '33AABCS1429B1ZS', modules: ['batch_expiry'] });

  const bad = await patch(profile, token, { website: 'javascript:alert(1)', dateFormat: 'x' }).expect(400);
  expect(bad.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['dateFormat', 'website']);
  expect((await patch(profile, token, { postalCode: '12' }).expect(400)).body.errors[0]).toMatchObject({ field: 'postalCode' });
});

it('keeps one logo in the database of the business, only a real picture of up to 1 MB, only for its owner', async () => {
  const { token, id, profile } = await business();
  const upload = (content: Buffer, as = token, field = 'logo') =>
    request(t.app.getHttpServer()).put(`/v1${profile}/logo`).set('Authorization', `Bearer ${as}`).attach(field, content, { filename: 'logo.png', contentType: 'image/png' });
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20, 1)]);
  const jpeg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(20, 2)]);
  expect((await upload(png).expect(200)).body.data.logo).toBe(`data:image/png;base64,${png.toString('base64')}`);
  await upload(jpeg).expect(200);
  expect((await t.get(profile, token)).body.data.logo).toBe(`data:image/jpeg;base64,${jpeg.toString('base64')}`);
  const platform = await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: id });
  expect(await t.connection.useDb(platform?.dbName ?? '').collection('logos').countDocuments()).toBe(1);

  expect((await upload(Buffer.from('<svg onload="alert(1)"/>')).expect(400)).body.errors[0].field).toBe('logo');
  expect((await upload(Buffer.concat([png, Buffer.alloc(1024 * 1024)])).expect(413)).body.code).toBe('TOO_LARGE');
  await upload(png, token, 'other').expect(400);
  await request(t.app.getHttpServer()).put(`/v1${profile}/logo`).set('Authorization', `Bearer ${token}`).expect(400);
  const other = await business();
  await upload(png, other.token).expect(404);
  const remove = (as: string) => request(t.app.getHttpServer()).delete(`/v1${profile}/logo`).set('Authorization', `Bearer ${as}`);
  await remove(other.token).expect(404);
  expect((await t.get(profile, token)).body.data.logo).toContain('image/jpeg');
  expect((await remove(token).expect(200)).body.data.logo).toBeNull();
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
