import request from 'supertest';
import { TrialNoticesService } from '../src/modules/organization/billing/trial-notices.service';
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
/** From the same plan on, but they need accounts. */
const ACCOUNT_REPORTS = ['/accounts/cash-flow?from=2026-12-01&to=2026-12-02', '/accounts/any/statement?from=2026-12-01&to=2026-12-02', '/accounts/trial-balance?date=2026-12-02', '/accounts/balance-sheet?date=2026-12-02'];
const REPORTS = ['/reports/options', '/reports/sales?from=2026-12-01&to=2026-12-02', '/reports/items?from=2026-12-01&to=2026-12-02', '/reports/tax?from=2026-12-01&to=2026-12-02', '/reports/profit?from=2026-12-01&to=2026-12-02', '/reports/cashiers?from=2026-12-01&to=2026-12-02', '/reports/stock?date=2026-12-02'];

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
  for (const path of ACCOUNT_REPORTS) expect((await shop.call('get', path).expect(403)).body.code).toBe('PLAN_FEATURE_MISSING');
  for (const path of ['/imports?module=items', '/export', '/export/bills', '/items', '/stock/adjustments']) await shop.call('get', path).expect(200);
  await setPlan(shop.id, 'standard');
  for (const path of REPORTS) await shop.call('get', path).expect(200);
  for (const path of ACCOUNT_REPORTS) expect((await shop.call('get', path).expect(409)).body.code).toBe('ACCOUNTS_NOT_STARTED');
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

const HOUR = 3_600_000;
const setTrial = (tenantId: string, hours: number) => t.connection.collection('subscriptions').updateOne({ tenantId }, { $set: { plan: 'professional', status: 'trialing', trialEndsAt: new Date(Date.now() + hours * HOUR) } });

it('closes the paid parts when the trial has ended, and never the counter or the data', async () => {
  const shop = await openShop(t);
  await shop.call('post', '/staff/invitations', invites(1)).expect(201);
  const token = await linkToken();
  await setTrial(shop.id, -1);
  for (const path of REPORTS) expect((await shop.call('get', path).expect(402)).body.code).toBe('PAYMENT_REQUIRED');
  expect((await shop.call('post', '/imports', {}).expect(402)).body.code).toBe('PAYMENT_REQUIRED');
  expect((await shop.call('post', '/staff/invitations', invites(1)).expect(402)).body.code).toBe('PAYMENT_REQUIRED');
  for (const path of ['/items', '/registers', '/customers', '/stock/adjustments', '/export', '/export/bills', '/staff', '/imports?module=items']) await shop.call('get', path).expect(200);
  // Invited before the end: that person still has the place.
  await t.post('/invitations/accept', { token, name: 'Ravi', password: 'Mango-river-42', terms: true }).expect(200);
  const view = await t.get(`/organizations/${shop.id}/subscription`, shop.token).expect(200);
  expect(view.body.data).toMatchObject({ status: 'trial_ended', features: ['roles'] });
  await setPlan(shop.id, 'professional');
  for (const path of REPORTS) await shop.call('get', path).expect(200);
});

it('emails the owner before the trial ends, each time once, and again when the end moves', async () => {
  const shop = await openShop(t);
  const service = t.app.get(TrialNoticesService);
  const subjects = async () => {
    // Two workers at the same moment.
    await Promise.all([service.sendDue(), service.sendDue()]);
    return (await t.emails()).map(({ subject }) => subject);
  };
  expect(await subjects()).toEqual([]);
  await setTrial(shop.id, 70);
  expect(await subjects()).toEqual(['The free trial ends soon: Siva Mart']);
  expect(await subjects()).toEqual([]);
  await t.connection.collection('subscriptions').updateOne({ tenantId: shop.id }, { $set: { 'trialNotice.kind': 'last_day' } });
  expect(await subjects()).toEqual([]);
  await setTrial(shop.id, 20);
  await service.sendDue();
  const [mail] = await t.emails();
  expect(mail?.subject).toBe('Last day of the free trial: Siva Mart');
  expect(mail?.text).toContain('Billing, returns, items, stock and customers go on working');
  expect(mail?.text).toContain('http://localhost:3600/contact');
  expect(mail?.text).toContain(`http://localhost:5173/organization/billing/${shop.id}`);
  for (const hours of [-1, 100]) { await setTrial(shop.id, hours); expect(await subjects()).toEqual([]); }
  await setTrial(shop.id, 20);
  await t.connection.collection<{ _id: string }>('tenants').updateOne({ _id: shop.id }, { $set: { status: 'suspended' } });
  expect(await subjects()).toEqual([]);
});
