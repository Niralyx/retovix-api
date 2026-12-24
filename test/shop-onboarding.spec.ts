import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cookieOf, startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const put = (step: string, token: string, body: object) =>
  request(t.app.getHttpServer()).put(`/v1/tenant/onboarding/${step}`).set(bearer(token)).send(body);
const select = (token: string, tenantId: unknown) => t.post('/organization/auth/select-tenant', { tenantId }, bearer(token));
const setup = (token: string) => t.get('/tenant/onboarding', token);
const refresh = (cookie: string, body?: object) => t.post('/organization/auth/refresh', body, { Cookie: cookie });

async function create(token: string, changes: object = {}) {
  const { body } = await t.post('/organizations', {
    vertical: 'retail', businessName: 'Siva Mart', phone: '+919840112233', businessType: 'bakery', country: 'IN', state: 'Tamil Nadu',
    timezone: 'Asia/Kolkata', currency: 'INR', inventoryStartDate: '2026-04-01', ...changes,
  }, { ...bearer(token), 'Idempotency-Key': randomUUID() }).expect(202);
  return body.data.tenantId as string;
}
let count = 0;
/** An owner with one business that is open. */
async function shop(changes: object = {}) {
  const user = await t.createUser(`shop${++count}@example.com`);
  const id = await create(user.token, changes);
  await t.emails();
  const opened = await select(user.token, id).expect(200);
  return { ...user, id, signedIn: user.token, token: opened.body.data.accessToken as string };
}
const tenants = () => t.connection.collection<{ _id: string; dbName: string }>('tenants');
const database = async (id: string) => t.connection.useDb((await tenants().findOne({ _id: id }))?.dbName ?? '').db;

const details = (changes: object = {}) => ({
  displayName: 'Siva Bakery', legalName: 'Siva Foods Pvt Ltd', taxNumber: '33aabcs1429b1zs', phone: '+919840112244', email: 'Accounts@Siva.in',
  address: { country: 'IN', state: 'Tamil Nadu', city: 'Chennai', line1: '42 Anna Salai', line2: 'Floor 2', postalCode: '600002' }, ...changes,
});
const branch = { branchName: 'Chennai Main', branchCode: 'che1', branchPhone: '', openTime: '08:00', closeTime: '01:00', workingDays: ['mon', 'tue'] };
const product = { name: 'Croissant', sku: 'BAK-1', category: 'Breads', unit: 'piece', price: 65.5, taxRate: 5 };
const sender = { mode: 'platform', host: '', port: 587, secure: true, username: '', fromName: '', fromEmail: '' };

it('shop endpoints need an open business, and opening gives a token for it', async () => {
  const { token, signedIn, id } = await shop();
  expect((await setup(signedIn).expect(409)).body.code).toBe('NO_BUSINESS_OPEN');
  expect((await select(signedIn, id)).body.data.tenant).toEqual({ id, slug: expect.stringMatching(/^siva-mart/) });
  expect((await setup(token).expect(200)).body.data).toMatchObject({
    tenantId: id, tenantName: 'Siva Mart', currentStep: 1, completedSteps: [], completed: false,
    businessDetails: { displayName: 'Siva Mart', legalName: 'Siva Mart', email: `shop${count}@example.com`, address: { country: 'IN', city: null } },
    currencyTax: { taxEnabled: false, taxName: 'GST', taxRatePercent: null }, branch: { branchCode: 'MAIN' },
  });
  // The rest of the account works with either token.
  await t.get('/organizations', token).expect(200);
});

it('nobody reaches the business of someone else', async () => {
  const a = await shop({ businessName: 'Shop A' });
  const b = await shop({ businessName: 'Shop B' });
  for (const id of [b.id, randomUUID(), 'x']) expect((await select(a.signedIn, id).expect(404)).body.code).toBe('NOT_FOUND');
  for (const bad of [undefined, '', { $ne: null }]) await select(a.signedIn, bad).expect(400);
  await t.post('/organization/auth/select-tenant', { tenantId: a.id }).expect(401);

  // Ids in the address, headers or body change nothing.
  const tricked = await request(t.app.getHttpServer()).get(`/v1/tenant/onboarding?tenantId=${b.id}`).set({ ...bearer(a.token), 'X-Tenant-Id': b.id });
  expect(tricked.body.data.tenantId).toBe(a.id);
  await put('business-details', a.token, details({ tenantId: b.id })).expect(400);

  // Many at once never mix.
  await Promise.all(Array.from({ length: 20 }, (_, i) => {
    const { token } = i % 2 ? a : b;
    return put('business-details', token, details({ displayName: i % 2 ? 'Only A' : 'Only B' })).expect(200);
  }));
  expect((await setup(a.token)).body.data).toMatchObject({ tenantId: a.id, tenantName: 'Only A' });
  expect((await setup(b.token)).body.data).toMatchObject({ tenantId: b.id, tenantName: 'Only B' });
});

it('stops at once when the business is suspended, or the member is removed or has another role', async () => {
  const { token, id } = await shop();
  const status = (value: string) => tenants().updateOne({ _id: id }, { $set: { status: value } });
  await status('suspended');
  expect((await setup(token).expect(403)).body.code).toBe('ORGANIZATION_SUSPENDED');
  await status('active');
  await t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: { role: 'cashier' } });
  expect((await setup(token).expect(403)).body.code).toBe('FORBIDDEN');
  expect((await put('branch', token, branch).expect(403)).body.code).toBe('FORBIDDEN');
  await t.connection.collection('memberships').deleteOne({ tenantId: id });
  await setup(token).expect(404);
});

it('renewing the session keeps the business of the tab, and only while it may be opened', async () => {
  const owner = await shop();
  const second = await create(owner.signedIn, { businessName: 'Second' });
  expect((await select(owner.signedIn, second).expect(409)).body.code).toBe('ORGANIZATION_NOT_READY');
  await t.emails();
  const stranger = await shop();
  let { cookie } = await t.login(owner);
  const renew = async (tenantId?: string) => {
    const answer = await refresh(cookie, tenantId === undefined ? undefined : { tenantId }).expect(200);
    cookie = cookieOf(answer);
    return answer.body.data as { accessToken: string; tenant: { id: string } | null };
  };
  for (const id of [owner.id, second]) {
    const { accessToken, tenant } = await renew(id);
    expect(tenant?.id).toBe(id);
    expect((await setup(accessToken).expect(200)).body.data.tenantId).toBe(id);
  }
  for (const id of [undefined, stranger.id, 'x']) {
    const { accessToken, tenant } = await renew(id);
    expect(tenant).toBeNull();
    await setup(accessToken).expect(409);
  }
});

it('saves all 8 steps in the database of the shop and copies what lists need', async () => {
  const { token, id } = await shop();
  const one = (await put('business-details', token, details()).expect(200)).body.data;
  expect(one).toMatchObject({ tenantName: 'Siva Bakery', currentStep: 2, completedSteps: [1], businessDetails: { ...details(), taxNumber: '33AABCS1429B1ZS', email: 'accounts@siva.in' } });
  await request(t.app.getHttpServer()).put('/v1/tenant/gst-settings').set(bearer(token)).send({ registered: false }).expect(200);
  expect((await put('branch', token, branch).expect(200)).body.data.branch).toEqual({ ...branch, branchCode: 'CHE1' });
  const modules = (await put('modules', token, { enabled: ['production'] }).expect(200)).body.data.modules;
  expect(modules.filter((m: { enabled: boolean }) => m.enabled).map((m: { code: string }) => m.code)).toEqual(['production']);
  expect(modules.find((m: { code: string }) => m.code === 'batch_expiry')).toMatchObject({ suggested: true, enabled: false });

  // The last step first: the setup is not complete before every step is.
  const early = (await put('staff-invites', token, { invites: [{ email: 'c@siva.in', role: 'Cashier', branchName: 'Chennai Main' }] }).expect(200)).body.data;
  expect(early).toMatchObject({ completed: false, currentStep: 3, completedSteps: [1, 2, 5, 8] });
  const catalog = { categories: ['Breads'], starterProducts: [product] };
  await put('catalog', token, catalog).expect(200);
  const openingStock = { items: [{ sku: 'bak-1', name: 'Croissant', quantity: 40, unitCost: 28 }] };
  await put('opening-stock', token, openingStock).expect(200);
  await t.post('/tenant/onboarding/skip', { step: 6 }, bearer(token)).expect(200);
  const last = (await t.post('/tenant/onboarding/skip', { step: 7 }, bearer(token)).expect(200)).body.data;
  expect(last).toMatchObject({ completed: true, currentStep: 8, completedSteps: [1, 2, 3, 4, 5, 6, 7, 8], catalog, openingStock });
  expect((await setup(token)).body.data).toEqual(last);

  const db = await database(id);
  expect(await db?.collection('settings').findOne()).toMatchObject({ legalName: 'Siva Foods Pvt Ltd', address: { line2: 'Floor 2' } });
  expect(await db?.collection('branches').findOne()).toMatchObject({ code: 'CHE1', openTime: '08:00', taxNumber: '', address: { city: 'Chennai' } });
  const [listed] = (await t.get('/organizations', token)).body.data.tenants;
  expect(listed).toMatchObject({ name: 'Siva Bakery', onboardingCompleted: true, onboardingStep: 8 });
});

it.each([
  ['business-details', details({ displayName: ' ', email: 'x', phone: '1' }), ['displayName', 'email', 'phone']],
  ['business-details', details({ taxNumber: 'ABC' }), ['taxNumber']],
  ['business-details', details({ address: { ...details().address, country: 'US' } }), ['address.country']],
  ['business-details', details({ address: { ...details().address, city: null } }), ['address.city']],
  ['business-details', details({ address: undefined }), ['address']],
  ['branch', { ...branch, branchCode: 'A', openTime: '25:00', workingDays: [] }, ['branchCode', 'openTime', 'workingDays']],
  ['modules', { enabled: ['rocket'] }, ['enabled']],
  ['catalog', { categories: ['Breads'], starterProducts: [product, { ...product, sku: 'bak-1', category: 'Cakes' }] }, ['starterProducts.1.category', 'starterProducts.1.sku']],
  ['catalog', { categories: ['Breads'], starterProducts: [{ ...product, price: null }] }, ['starterProducts.0.price']],
  ['opening-stock', { items: [{ sku: 'NONE', name: 'X', quantity: 1, unitCost: 1 }] }, ['items.0.sku']],
  ['email-sender', { ...sender, mode: 'custom', host: 'localhost', port: 25, username: 'u', fromName: 'S', fromEmail: 'a@siva.in' }, ['host', 'port']],
  ['staff-invites', { invites: [{ email: 'x', role: 'Owner', branchName: 'M' }] }, ['invites.0.email', 'invites.0.role']],
])('%s names the wrong fields and saves nothing', async (step, body, fields) => {
  const { token } = await shop();
  const answer = await put(step, token, body).expect(400);
  expect(answer.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(fields);
  expect((await setup(token)).body.data.completedSteps).toEqual([]);
});

it('only steps 4, 6, 7 and 8 can be skipped, and branch and email sender are no steps', async () => {
  const { token } = await shop();
  await put('branch', token, branch).expect(200);
  expect((await put('email-sender', token, { ...sender, fromName: 'Siva' }).expect(200)).body.data).toMatchObject({ completedSteps: [], emailSender: { fromName: 'Siva' } });
  for (const step of [0, 1, 2, 3, 5, 9]) await t.post('/tenant/onboarding/skip', { step }, bearer(token)).expect(400);
  for (const step of [4, 6, 7, 8]) await t.post('/tenant/onboarding/skip', { step }, bearer(token)).expect(200);
  expect((await setup(token)).body.data).toMatchObject({ completedSteps: [4, 6, 7, 8], currentStep: 1 });
});

it('keeps what a shop finished in the first version of the setup', async () => {
  const { token, id } = await shop();
  const db = await database(id);
  await db?.collection('settings').updateOne({}, { $set: { 'onboarding.completedSteps': [1, 2, 3, 4, 6, 7] }, $unset: { 'onboarding.steps': '' } });
  expect((await setup(token)).body.data).toMatchObject({ completedSteps: [1, 2, 4, 5], currentStep: 3, completed: false });
  await t.post('/tenant/onboarding/skip', { step: 6 }, bearer(token)).expect(200);
  expect((await setup(token)).body.data.completedSteps).toEqual([1, 2, 4, 5, 6]);
});
