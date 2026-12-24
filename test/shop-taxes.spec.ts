import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

interface Rate { id: string; name: string; ratePercent: number; active: boolean; isDefault: boolean }
let count = 0;
/** An owner with an open business, and calls in its name. */
async function shop() {
  const { token } = await t.createUser(`tax${++count}@example.com`);
  const auth = (value: string) => ({ Authorization: `Bearer ${value}` });
  const { body } = await t.post('/organizations', {
    vertical: 'retail', businessName: 'Siva Mart', phone: '+919840112233', businessType: 'grocery', country: 'IN', state: 'Tamil Nadu',
    timezone: 'Asia/Kolkata', currency: 'INR', inventoryStartDate: '2026-04-01',
  }, { ...auth(token), 'Idempotency-Key': randomUUID() }).expect(202);
  await t.emails();
  const id = body.data.tenantId as string;
  const opened = (await t.post('/organization/auth/select-tenant', { tenantId: id }, auth(token)).expect(200)).body.data.accessToken as string;
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, data?: object) =>
    request(t.app.getHttpServer())[method](`/v1/tenant${path}`).set(auth(opened)).send(data);
  const rates = async () => (await call('get', '/tax-rates').expect(200)).body.data.rates as Rate[];
  return { id, call, rates };
}
const tenants = () => t.connection.collection<{ _id: string; dbName: string }>('tenants');

it('saves the GST registration, finishes step 2 and removes it again', async () => {
  const { id, call } = await shop();
  const empty = { registered: false, registrationType: 'regular', gstin: '', legalName: '', tradeName: '', registeredOn: null };
  expect((await call('get', '/gst-settings').expect(200)).body.data).toEqual(empty);
  const gst = { registered: true, registrationType: 'composition', gstin: '33aabcs1429b1zs', legalName: 'Siva Foods', tradeName: 'Siva', registeredOn: '2024-04-01' };
  const saved = { ...gst, gstin: '33AABCS1429B1ZS' };
  expect((await call('put', '/gst-settings', gst).expect(200)).body.data).toEqual(saved);
  expect((await call('get', '/gst-settings')).body.data).toEqual(saved);
  expect((await call('get', '/onboarding')).body.data).toMatchObject({ completedSteps: [2], currentStep: 1, currencyTax: { taxEnabled: true } });
  const tenant = await tenants().findOne({ _id: id });
  expect(tenant).toMatchObject({ gstin: '33AABCS1429B1ZS' });
  const branch = () => t.connection.useDb(tenant?.dbName ?? '').collection('branches').findOne();
  expect(await branch()).toMatchObject({ taxNumber: '33AABCS1429B1ZS' });

  const [five] = (await call('get', '/tax-rates')).body.data.rates;
  await call('put', '/tax-rates/default', { taxRateId: five.id, pricesIncludeTax: false }).expect(200);
  expect((await call('put', '/gst-settings', { registered: false }).expect(200)).body.data).toEqual({ ...saved, registered: false, gstin: '' });
  expect(await branch()).toMatchObject({ taxNumber: '' });
  const after = (await call('get', '/tax-rates')).body.data;
  expect(after.rates.some((r: Rate) => r.isDefault)).toBe(false);
  expect(after.pricesIncludeTax).toBe(false);
});

it('needs a real GSTIN, type and date only when registered', async () => {
  const { call } = await shop();
  const bad = await call('put', '/gst-settings', { registered: true, registrationType: 'x', gstin: 'ABC', registeredOn: '2024-02-31' }).expect(400);
  expect(bad.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['gstin', 'registeredOn', 'registrationType']);
  await call('put', '/gst-settings', { registered: true, registrationType: 'regular' }).expect(400);
  await call('put', '/gst-settings', {}).expect(400);
  // As the form sends it: the hidden fields are empty.
  await call('put', '/gst-settings', { registered: false, registrationType: 'regular', gstin: '', legalName: '', tradeName: '', registeredOn: null }).expect(200);
});

it('adds, changes and deletes tax rates', async () => {
  const { call, rates } = await shop();
  expect((await rates()).map((r) => [r.name, r.ratePercent, r.active, r.isDefault])).toEqual([['GST 5%', 5, true, false], ['GST 18%', 18, true, false], ['GST 40%', 40, true, false]]);
  await call('post', '/tax-rates', { name: ' Gold ', ratePercent: 0.25 }).expect(201);
  const gold = (await rates()).find((r) => r.name === 'Gold');
  expect(gold).toMatchObject({ ratePercent: 0.25 });
  await call('patch', `/tax-rates/${gold?.id}`, { name: 'Gold jewellery', ratePercent: 3, active: false }).expect(200);
  expect((await rates()).find((r) => r.id === gold?.id)).toMatchObject({ name: 'Gold jewellery', ratePercent: 3, active: false });
  for (const [body, field] of [[{ name: 'gst 5%', ratePercent: 1 }, 'name'], [{ name: '', ratePercent: 1 }, 'name'], [{ name: 'A', ratePercent: 101 }, 'ratePercent'], [{ name: 'A' }, 'ratePercent']] as const) {
    expect((await call('post', '/tax-rates', body).expect(400)).body.errors[0].field).toBe(field);
  }
  await call('patch', `/tax-rates/${gold?.id}`, { name: null }).expect(400);
  await call('delete', `/tax-rates/${gold?.id}`).expect(200);
  await call('delete', `/tax-rates/${gold?.id}`).expect(404);
  expect(await rates()).toHaveLength(3);
});

it('the default tax follows its rate and cannot be removed', async () => {
  const { call, rates } = await shop();
  const [five, eighteen] = await rates() as [Rate, Rate];
  await call('put', '/tax-rates/default', { taxRateId: eighteen.id, pricesIncludeTax: true }).expect(200);
  expect((await rates()).filter((r) => r.isDefault).map((r) => r.id)).toEqual([eighteen.id]);
  expect((await call('delete', `/tax-rates/${eighteen.id}`).expect(409)).body.code).toBe('DEFAULT_TAX_IN_USE');
  await call('patch', `/tax-rates/${eighteen.id}`, { active: false }).expect(409);
  await call('patch', `/tax-rates/${eighteen.id}`, { name: 'GST new', ratePercent: 19 }).expect(200);
  expect((await call('get', '/onboarding')).body.data.currencyTax).toMatchObject({ taxEnabled: true, taxName: 'GST new', taxRatePercent: 19 });

  await call('patch', `/tax-rates/${five.id}`, { active: false }).expect(200);
  expect((await call('put', '/tax-rates/default', { taxRateId: five.id, pricesIncludeTax: true }).expect(400)).body.errors[0].field).toBe('taxRateId');
  await call('put', '/tax-rates/default', { taxRateId: null, pricesIncludeTax: true }).expect(200);
  await call('delete', `/tax-rates/${eighteen.id}`).expect(200);
});

it('shops never see or change the taxes of each other', async () => {
  const a = await shop();
  const b = await shop();
  const [rate] = await a.rates() as [Rate];
  await b.call('patch', `/tax-rates/${rate.id}`, { name: 'Stolen' }).expect(404);
  await b.call('delete', `/tax-rates/${rate.id}`).expect(404);
  await b.call('put', '/tax-rates/default', { taxRateId: rate.id, pricesIncludeTax: true }).expect(400);
  expect((await a.rates())[0]).toEqual(rate);
});

it('works for a shop whose default was saved before rates could be chosen', async () => {
  const { id, call, rates } = await shop();
  const db = t.connection.useDb((await tenants().findOne({ _id: id }))?.dbName ?? '');
  await db.collection<{ _id: string }>('settings').updateOne({ _id: id }, { $set: { tax: { enabled: true, name: 'GST', rateBps: 500, inclusive: false } }, $unset: { gst: '' } });
  await db.collection('tax_rates').updateMany({}, { $unset: { active: '' } });
  expect((await rates()).find((r) => r.isDefault)).toMatchObject({ name: 'GST 5%', active: true });
  expect((await call('get', '/gst-settings').expect(200)).body.data).toMatchObject({ registered: false, registrationType: 'regular' });
});
