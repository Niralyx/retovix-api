import request from 'supertest';
import { startApp, type TestApp } from './app';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

type Shop = Awaited<ReturnType<typeof openShop>>;
const setPlan = (tenantId: string, plan: string) => t.connection.collection('subscriptions').updateOne({ tenantId }, { $set: { plan, status: 'active', trialEndsAt: null } });
const change = ({ id, token }: Shop, plan: string) => request(t.app.getHttpServer()).patch(`/v1/organizations/${id}/subscription`).set({ Authorization: `Bearer ${token}` }).send({ plan, billing: 'monthly' });
let people = 0;
const invites = (count: number, role = 'cashier') => ({ invites: Array.from({ length: count }, () => ({ email: `plan${++people}@example.com`, role, branchIds: null })) });
const linkToken = async () => (await t.emails()).map(({ text }) => /invitations\/accept\?token=(\S+)/.exec(text)?.[1]).findLast(Boolean) ?? '';
const REPORTS = ['/reports/options', '/reports/sales?from=2026-12-01&to=2026-12-02', '/reports/items?from=2026-12-01&to=2026-12-02', '/reports/tax?from=2026-12-01&to=2026-12-02'];

it('tells everyone what each plan gives', async () => {
  const { body } = await t.get('/organization/plans').expect(200);
  expect(body.data).toMatchObject([
    { code: 'free', maxStores: 1, maxPeople: 2, features: [] }, { code: 'standard', maxStores: 1, maxPeople: 5, features: ['reports', 'imports'] },
    { code: 'professional', maxStores: 5, maxPeople: 25, features: ['reports', 'imports', 'roles'] }, { code: 'premium', maxStores: null, maxPeople: null, features: ['reports', 'imports', 'roles', 'support'] },
  ]);
});

it('opens reports and imports from Standard on, and never locks the data', async () => {
  const shop = await openShop(t);
  await setPlan(shop.id, 'free');
  for (const path of REPORTS) expect((await shop.call('get', path).expect(403)).body.code).toBe('PLAN_FEATURE_MISSING');
  for (const path of ['/imports/check', '/imports']) expect((await shop.call('post', path, {}).expect(403)).body.code).toBe('PLAN_FEATURE_MISSING');
  for (const path of ['/imports?module=items', '/export', '/export/bills', '/items', '/stock/adjustments']) await shop.call('get', path).expect(200);
  await setPlan(shop.id, 'standard');
  for (const path of REPORTS) await shop.call('get', path).expect(200);
  expect((await shop.call('post', '/imports/check', {}).expect(400)).body.code).toBe('VALIDATION_FAILED');
});

it('counts the owner and open invitations as people, also when two are invited at once', async () => {
  const shop = await openShop(t);
  await setPlan(shop.id, 'free');
  expect((await shop.call('post', '/staff/invitations', invites(2)).expect(409)).body.code).toBe('PLAN_PEOPLE_FULL');
  const both = await Promise.all([shop.call('post', '/staff/invitations', invites(1)), shop.call('post', '/staff/invitations', invites(1))]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
  const { places, invitations } = (await shop.call('get', '/staff').expect(200)).body.data;
  expect(places).toEqual({ used: 2, most: 2, planName: 'Free' });
  await shop.call('delete', `/staff/invitations/${invitations[0].id}`).expect(200);
  await shop.call('post', '/staff/invitations', invites(1)).expect(201);
});

it('gives the special roles from Professional on, and keeps the ones already given', async () => {
  const shop = await openShop(t);
  await shop.call('post', '/staff/invitations', invites(1, 'accountant')).expect(201);
  await t.post('/invitations/accept', { token: await linkToken(), name: 'Ravi', password: 'Mango-river-42', terms: true }).expect(200);
  await setPlan(shop.id, 'standard');
  const { members, roles } = (await shop.call('get', '/staff').expect(200)).body.data;
  expect(roles.map(({ code }: { code: string }) => code)).toEqual(['manager', 'cashier']);
  const all = (await shop.call('get', '/roles').expect(200)).body.data.roles as { code: string; included: boolean }[];
  expect(all.filter(({ included }) => !included).map(({ code }) => code)).toEqual(['inventory', 'accountant']);
  expect((await shop.call('post', '/staff/invitations', invites(1, 'inventory')).expect(400)).body.errors).toEqual([{ field: 'invites.0.role', message: 'Your plan does not have this role' }]);
  const give = (role: string) => shop.call('put', `/staff/${members[1].id}`, { role, branchIds: null });
  await give('accountant').expect(200);
  await give('cashier').expect(200);
  await give('accountant').expect(400);
});

it('refuses a smaller plan until the stores and people fit, and an invitation without a place', async () => {
  const shop = await openShop(t);
  await shop.call('post', '/staff/invitations', invites(2)).expect(201);
  const token = await linkToken();
  expect((await change(shop, 'free').expect(409)).body.code).toBe('PLAN_TOO_SMALL');
  await change(shop, 'standard').expect(200);
  // Our team may set a smaller plan: everyone stays, and nobody new comes in.
  await setPlan(shop.id, 'free');
  await t.post('/invitations/accept', { token, name: 'Ravi', password: 'Mango-river-42', terms: true }).expect(200);
  const { invitations } = (await shop.call('get', '/staff').expect(200)).body.data;
  await shop.call('post', `/staff/invitations/${invitations[0].id}/resend`).expect(429);
  await t.connection.collection('invitations').updateOne({ tenantId: shop.id }, { $set: { lastSentAt: new Date(0) } });
  await shop.call('post', `/staff/invitations/${invitations[0].id}/resend`).expect(200);
  const late = await t.post('/invitations/accept', { token: await linkToken(), name: 'Mala', password: 'Mango-river-42', terms: true }).expect(409);
  expect(late.body.code).toBe('PLAN_PEOPLE_FULL');
  expect((await shop.call('get', '/staff').expect(200)).body.data).toMatchObject({ places: { used: 3, most: 2 } });
});
