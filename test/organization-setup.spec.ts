import { randomUUID } from 'node:crypto';
import { TenantDatabases } from '../src/database/tenant-databases.service';
import { RETRY_DELAYS } from '../src/modules/jobs/jobs.service';
import { MAX_ORGANIZATIONS_PER_OWNER } from '../src/modules/organization/business/organization-setup.service';
import { startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());
afterEach(() => { jest.restoreAllMocks(); });

const business = (changes: Record<string, unknown> = {}) => ({
  vertical: 'retail', businessName: 'Siva Mart', phone: '+919840112233', businessType: 'bakery', country: 'IN', state: 'Tamil Nadu',
  gstin: '33AABCS1429B1ZS', street: '42 Anna Salai', city: 'Chennai', postalCode: '600002',
  timezone: 'Asia/Kolkata', currency: 'INR', inventoryStartDate: '2026-04-01', ...changes,
});
const create = (token: string, body = business(), key: string = randomUUID()) =>
  t.post('/organizations', body, { Authorization: `Bearer ${token}`, 'Idempotency-Key': key });
const record = async (tenantId: string) => {
  const found = await t.connection.collection<{ _id: string; dbName: string; slug: string; status: string }>('tenants').findOne({ _id: tenantId });
  if (!found) throw new Error('No tenant');
  return found;
};

it('sign-up to working business: private database, seeded, listed, with dashboard address', async () => {
  const { token, email } = await t.createUser('owner@example.com');
  const started = await create(token).expect(202);
  const { tenantId } = started.body.data;
  expect(started.body.data).toMatchObject({ status: 'provisioning', dashboardUrl: null });
  expect(started.body.data.steps.map((s: { state: string }) => s.state)).toEqual(['done', 'running', 'waiting', 'waiting']);

  const [mail] = await t.emails();
  const done = await t.get(`/organizations/${tenantId}/provisioning`, token).expect(200);
  const url = 'http://localhost:5173/?tenant=siva-mart&name=Siva+Mart&plan=professional';
  expect(done.body.data).toMatchObject({ status: 'active', dashboardUrl: url });
  expect(done.body.data.steps.every((s: { state: string }) => s.state === 'done')).toBe(true);
  expect(mail).toMatchObject({ to: email, subject: 'Siva Mart is ready' });
  expect(mail?.text).toContain(url);

  const mine = (await t.get('/organizations', token).expect(200)).body.data.tenants;
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({
    tenantId, name: 'Siva Mart', slug: 'siva-mart', role: 'Owner', isDefault: true, dashboardUrl: url,
    subscription: { plan: 'professional', billing: 'yearly', status: 'trialing', trialDaysLeft: 15, perMonthMinor: 129_900, perPeriodMinor: 1_558_800, currency: 'INR' },
  });
  expect(mine[0].orgId).toMatch(/^601\d{8}$/);
  const days = (new Date(mine[0].subscription.trialEndsAt).getTime() - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(14.9);
  expect(days).toBeLessThanOrEqual(15);

  const { dbName } = await record(tenantId);
  const db = t.connection.useDb(dbName).db;
  const names = (await db?.listCollections().toArray())?.map((c) => c.name).sort();
  expect(names).toEqual(['books', 'branches', 'brands', 'categories', 'counters', 'customers', 'held_bills', 'import_rows', 'imports', 'logos', 'manufacturers', 'money_accounts', 'money_categories', 'money_records', 'money_transfers', 'payments', 'product_images', 'product_variants', 'products', 'register_sessions', 'registers', 'roles', 'sale_returns', 'sales', 'settings', 'staff', 'stock_adjustments', 'stock_balances', 'stock_movements', 'tax_rates', 'tenant_meta', 'units']);
  expect(await db?.collection('branches').findOne()).toMatchObject({ code: 'MAIN', businessType: 'bakery', modules: ['batch_expiry', 'production', 'custom_orders'] });
  expect(await db?.collection('settings').findOne()).toMatchObject({ businessName: 'Siva Mart', currency: 'INR', fiscalYearStartMonth: 4 });
  expect(await db?.collection('staff').findOne()).toMatchObject({ name: 'Asha K', active: true });
});

it('uses UUID text and no ObjectId anywhere, in the platform and tenant databases', async () => {
  const tenants = await t.connection.collection<{ dbName: string }>('tenants').find().toArray();
  let checked = 0;
  for (const name of [t.connection.name, ...tenants.map((x) => x.dbName)]) {
    const db = t.connection.useDb(name).db;
    for (const { name: collection } of (await db?.listCollections().toArray()) ?? []) {
      for (const doc of (await db?.collection(collection).find().toArray()) ?? []) {
        checked++;
        expect(String(doc._id)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
        const types = JSON.stringify(doc, (_k, v: { _bsontype?: string }) => (v?._bsontype ? `BSON:${v._bsontype}` : v));
        expect(types).not.toContain('BSON:ObjectId');
      }
    }
  }
  expect(checked).toBeGreaterThan(20);
});

it('clicking twice creates one business, also at the same moment', async () => {
  const { token } = await t.createUser('twice@example.com');
  const key = randomUUID();
  const answers = await Promise.all([1, 2, 3].map(() => create(token, business({ businessName: 'Twice' }), key).expect(202)));
  expect(new Set(answers.map((a) => a.body.data.tenantId)).size).toBe(1);
  expect((await t.get('/organizations', token)).body.data.tenants).toHaveLength(1);
  expect((await t.post('/organizations', business(), { Authorization: `Bearer ${token}` }).expect(400)).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
});

it('two businesses with one name get different addresses and databases, and others cannot see them', async () => {
  const a = await t.createUser('a@example.com');
  const b = await t.createUser('b@example.com');
  const [x, y] = await Promise.all([a, b].map(({ token }) => create(token, business({ businessName: 'Same Name' })).expect(202)));
  await t.emails();
  const [first, second] = [await record(x?.body.data.tenantId), await record(y?.body.data.tenantId)];
  expect(first.slug).not.toBe(second.slug);
  expect(first.dbName).not.toBe(second.dbName);
  await t.get(`/organizations/${second._id}/provisioning`, a.token).expect(404);
  expect((await t.get('/organizations', a.token)).body.data.tenants.map((m: { tenantId: string }) => m.tenantId)).toEqual([first._id]);
  await expect(t.app.get(TenantDatabases).open({ _id: randomUUID(), dbName: second.dbName })).rejects.toThrow('does not belong');
});

it('continues after a failure without doubling anything, and says so when it finally fails', async () => {
  const { token } = await t.createUser('retry@example.com');
  const { tenantId } = (await create(token, business({ businessName: 'Retry' }))).body.data;
  const databases = t.app.get(TenantDatabases);
  const real = databases.prepare.bind(databases);
  // Fails after the database was created.
  jest.spyOn(databases, 'prepare').mockImplementationOnce(async (tenant) => { await real(tenant); throw new Error('stopped'); });
  await t.emails();
  expect((await record(tenantId)).status).toBe('provisioning');
  await t.connection.collection('jobs').updateMany({ status: 'queued' }, { $set: { runAt: new Date(0) } });
  await t.emails();
  const done = await record(tenantId);
  expect(done.status).toBe('active');
  const db = t.connection.useDb(done.dbName).db;
  if (!db) throw new Error('No database');
  expect(await Promise.all(['branches', 'roles', 'units', 'tax_rates'].map((c) => db.collection(c).countDocuments()))).toEqual([1, 5, 7, 4]);

  const { tenantId: broken } = (await create(token, business({ businessName: 'Broken' }))).body.data;
  jest.spyOn(databases, 'prepare').mockRejectedValue(new Error('no space'));
  for (let i = 0; i <= RETRY_DELAYS.length; i++) {
    await t.emails();
    await t.connection.collection('jobs').updateMany({ status: 'queued' }, { $set: { runAt: new Date(0) } });
  }
  const failed = await t.get(`/organizations/${broken}/provisioning`, token).expect(200);
  expect(failed.body.data).toMatchObject({ status: 'provisioning_failed', dashboardUrl: null, steps: [{ state: 'done' }, { state: 'failed' }, {}, {}] });
});

it('checks the form and names the fields as the form does', async () => {
  const { token } = await t.createUser('form@example.com');
  const bad = await create(token, business({ businessName: ' ', phone: '12', businessType: 'cafe', gstin: 'ABC', inventoryStartDate: '2026-02-30', timezone: 'Mars/One', currency: 'XYZ' })).expect(400);
  expect(bad.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['businessName', 'businessType', 'currency', 'gstin', 'inventoryStartDate', 'phone', 'timezone']);
  await create(token, business({ gstin: '', vertical: 'restaurant', businessType: 'cafe', plan: 'free' })).expect(202);
  const [cafe] = (await t.get('/organizations', token)).body.data.tenants;
  expect(cafe).toMatchObject({ subscription: { plan: 'free', status: 'active', trialEndsAt: null, perPeriodMinor: 0 } });
  await t.post('/organizations', business()).expect(401);
});

it('limits businesses per account, also at the same moment', async () => {
  const { token } = await t.createUser('many@example.com');
  const answers = await Promise.all(Array.from({ length: MAX_ORGANIZATIONS_PER_OWNER + 3 }, (_, i) => create(token, business({ businessName: `Many ${i}` }))));
  expect(answers.filter((a) => a.status === 202)).toHaveLength(MAX_ORGANIZATIONS_PER_OWNER);
  expect(answers.filter((a) => a.body.code === 'ORGANIZATION_LIMIT')).toHaveLength(3);
});
