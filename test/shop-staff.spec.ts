import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PERMISSIONS, ROLE_CODES } from '../src/modules/organization/access/permissions';
import { cookieOf, startApp, type TestApp } from './app';
import { item, sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

type Shop = Awaited<ReturnType<typeof sellingShop>>;
interface Problem { field: string; message: string }
type Call = Shop['call'];
let people = 0;
const newEmail = () => `staff${++people}@example.com`;
const password = 'Mango-river-42';
const wrong = (body: { errors: Problem[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const invite = (call: Call, email: string, role = 'cashier', branchIds: string[] | null = null) => call('post', '/staff/invitations', { invites: [{ email, role, branchIds }] });
const linkToken = async () => {
  const token = (await t.emails()).map(({ text }) => /invitations\/accept\?token=(\S+)/.exec(text)?.[1]).findLast(Boolean);
  if (!token) throw new Error('No invitation was sent');
  return token;
};
const accept = (token: string, changes: object = {}) => t.post('/invitations/accept', { token, name: 'Ravi Kumar', password, terms: true, ...changes });
const openWith = async (accessToken: string, tenantId: string): Promise<Call> => {
  const { body } = await t.post('/organization/auth/select-tenant', { tenantId }, { Authorization: `Bearer ${accessToken}` }).expect(200);
  return (method, path, data) => request(t.app.getHttpServer())[method](`/v1/tenant${path}`).set({ Authorization: `Bearer ${body.data.accessToken}` }).send(data);
};
/** Invites, accepts and opens the shop. */
async function join({ id, call }: Shop, role: string, branchIds: string[] | null = null) {
  const email = newEmail();
  await invite(call, email, role, branchIds).expect(201);
  const { body } = await accept(await linkToken()).expect(200);
  return { email, token: body.data.accessToken as string, call: await openWith(body.data.accessToken, id) };
}
const staff = async (call: Call) => (await call('get', '/staff').expect(200)).body.data;
/** There is no page for more stores yet. */
async function secondBranch({ db }: Shop) {
  const branches = (await db()).collection<{ _id: string; code: string; name: string }>('branches');
  const first = await branches.findOne();
  if (!first) throw new Error('No branch');
  const second = { ...first, _id: randomUUID(), code: 'TWO', name: 'Second Store' };
  await branches.insertOne(second);
  return { first: first._id, second: second._id };
}

it('invites by email, creates the account and opens only this shop', async () => {
  const shop = await sellingShop(t);
  const email = newEmail();
  const { body } = await invite(shop.call, email.toUpperCase()).expect(201);
  expect(body.data).toMatchObject({ members: [{ role: 'owner', self: true, changeable: false }], invitations: [{ email, roleName: 'Cashier', branchIds: null, expired: false, changeable: true, invitedBy: 'Asha K' }], allBranches: true });
  expect(body.data.roles.map(({ code }: { code: string }) => code)).toEqual(['manager', 'cashier', 'inventory', 'accountant']);
  expect((await shop.call('get', '/onboarding')).body.data.completedSteps).toContain(8);

  const [mail] = (await t.emails()).slice(-1);
  expect(mail).toMatchObject({ to: email, subject: 'Siva Mart invites you to Retovix' });
  const token = /token=(\S+)/.exec(mail?.text ?? '')?.[1] ?? '';
  expect(JSON.stringify(await t.connection.collection('invitations').findOne({ email }))).not.toContain(token);
  expect((await t.post('/invitations/view', { token }).expect(200)).body.data).toEqual({ businessName: 'Siva Mart', email, roleName: 'Cashier', invitedBy: 'Asha K', hasAccount: false });

  expect(wrong((await accept(token, { name: ' ', terms: false }).expect(400)).body)).toEqual({ name: 'Enter your name', terms: 'Accept the Terms of Service and Privacy Policy' });
  expect((await accept(token, { password: 'short' }).expect(400)).body.code).toBe('WEAK_PASSWORD');
  const both = await Promise.all([accept(token), accept(token)]);
  expect(both.filter(({ status }) => status === 200)).toHaveLength(1);
  const joined = both.find(({ status }) => status === 200);
  expect(cookieOf(joined as never)).toContain('=');
  expect(joined?.body.data).toMatchObject({ tenantId: shop.id, user: { email, name: 'Ravi Kumar' } });
  expect((await accept(token).expect(400)).body.code).toBe('LINK_INVALID');

  const mine = (await t.get('/organizations', joined?.body.data.accessToken).expect(200)).body.data.tenants;
  expect(mine).toMatchObject([{ tenantId: shop.id, role: 'Cashier', permissions: ['item.view', 'stock.view', 'pos.use', 'sale.view', 'customer.view', 'customer.add'], currency: 'INR' }]);
  expect((await staff(shop.call))).toMatchObject({ members: [{ role: 'owner' }, { email, name: 'Ravi Kumar', roleName: 'Cashier', changeable: true }], invitations: [] });
  await t.login({ email, password });
  // The plan and the profile belong to the owner.
  await t.get(`/organizations/${shop.id}/subscription`, joined?.body.data.accessToken).expect(404);
});

it('someone with an account joins with its password', async () => {
  const shop = await sellingShop(t);
  const { email, token: own } = await t.createUser(newEmail());
  await invite(shop.call, email, 'accountant').expect(201);
  const token = await linkToken();
  expect((await t.post('/invitations/view', { token })).body.data.hasAccount).toBe(true);
  const refused = await accept(token, { password: 'Wrong-river-42' }).expect(400);
  expect(refused.body.errors).toMatchObject([{ field: 'password' }]);
  await t.post('/invitations/accept', { token, password }).expect(200);
  expect((await t.get('/organizations', own)).body.data.tenants).toMatchObject([{ tenantId: shop.id, role: 'Accountant' }]);
  expect(await t.connection.collection('users').countDocuments({ email })).toBe(1);
  expect(wrong((await invite(shop.call, email).expect(400)).body)).toEqual({ 'invites.0.email': 'This person already works here' });
});

it('sends again with a new link, withdraws and expires', async () => {
  const { call } = await sellingShop(t);
  const email = newEmail();
  await invite(call, email).expect(201);
  const first = await linkToken();
  expect(wrong((await call('post', '/staff/invitations', { invites: [{ email, role: 'cashier', branchIds: null }, { email: 'new@example.com', role: 'owner', branchIds: [] }] }).expect(400)).body)).toMatchObject({ 'invites.1.role': 'Select a role', 'invites.1.branchIds': 'Select a store' });
  expect(wrong((await invite(call, email).expect(400)).body)).toEqual({ 'invites.0.email': 'Already invited. Send it again from the list of users' });
  const { id } = (await staff(call)).invitations[0];
  expect((await call('post', `/staff/invitations/${id}/resend`).expect(429)).body.code).toBe('INVITATION_JUST_SENT');
  const invitations = t.connection.collection('invitations');
  await invitations.updateOne({ email }, { $set: { lastSentAt: new Date(Date.now() - 61_000), expiresAt: new Date(Date.now() - 1000) } });
  await accept(first).expect(400);
  expect((await staff(call)).invitations[0].expired).toBe(true);
  expect((await call('post', `/staff/invitations/${id}/resend`).expect(200)).body.data.invitations[0].expired).toBe(false);
  const second = await linkToken();
  await t.post('/invitations/view', { token: first }).expect(400);
  await t.post('/invitations/view', { token: second }).expect(200);
  expect((await call('delete', `/staff/invitations/${id}`).expect(200)).body.data.invitations).toEqual([]);
  await accept(second).expect(400);
});

it('a cashier bills, but sees no costs, pays no refunds and changes nothing', async () => {
  const shop = await sellingShop(t);
  const { call } = await join(shop, 'cashier');
  const lines = [shop.line('RICE', 1)];
  const { total } = (await call('post', '/pos/quote', { sessionId: shop.sessionId, lines, discount: null }).expect(200)).body.data;
  const sale = (await call('post', '/pos/checkout', { sessionId: shop.sessionId, lines, discount: null, payments: [{ method: 'cash', amount: total, reference: '' }], expectedTotal: total }).set('Idempotency-Key', randomUUID()).expect(201)).body.data;
  expect(sale.cashier).toBe('Ravi Kumar');
  await call('get', `/sales/${sale.id}`).expect(200);

  expect((await call('get', '/items').expect(200)).body.data.items.map((one: { costPrice: unknown }) => one.costPrice)).toEqual([null, null, null]);
  expect((await call('get', `/items/${shop.itemIds[0]}`).expect(200)).body.data.costPrice).toBeNull();
  const { branches } = (await call('get', '/stock/options').expect(200)).body.data;
  expect((await call('get', `/stock?branchId=${branches[0].id}`).expect(200)).body.data.items.map((one: { unitCost: unknown }) => one.unitCost)).toEqual([null, null]);
  expect((await shop.call('get', `/items/${shop.itemIds[0]}`)).body.data.costPrice).toBe(30);

  const refused: [Parameters<Call>[0], string][] = [
    ['get', '/staff'], ['get', '/roles'], ['get', '/onboarding'], ['get', '/gst-settings'], ['get', '/stock/adjustments'], ['get', '/imports?module=items'], ['post', '/items'], ['delete', `/items/${shop.itemIds[0]}`],
    ['post', '/registers'], ['post', '/tax-rates'], ['post', '/stock/adjustments'], ['post', `/sales/${sale.id}/returns`], ['post', `/sales/${sale.id}/returns/quote`],
    ['get', '/reports/options'], ['get', `/reports/sales?from=${shop.today}&to=${shop.today}`], ['get', `/reports/items?from=${shop.today}&to=${shop.today}`], ['get', `/reports/tax?from=${shop.today}&to=${shop.today}`],
    ['put', '/customers/x'], ['delete', '/customers/x'],
    ['post', `/sales/${sale.id}/cancel`], ['get', '/billing-settings'], ['put', '/billing-settings'],
  ];
  const answers = await Promise.all(refused.map(([method, path]) => call(method, path, method === 'get' ? undefined : {})));
  expect(answers.map(({ status }, i) => `${refused[i]?.join(' ')} ${status}`)).toEqual(refused.map((one) => `${one.join(' ')} 403`));
});

it('a changed role works at once, and a removed person is stopped at once', async () => {
  const shop = await sellingShop(t);
  const person = await join(shop, 'inventory');
  await person.call('post', '/items', item('Oil')).expect(201);
  await person.call('get', '/sales').expect(403);
  const { id } = (await staff(shop.call)).members[1];
  expect((await shop.call('put', `/staff/${id}`, { role: 'accountant', branchIds: null }).expect(200)).body.data.members[1].roleName).toBe('Accountant');
  await person.call('post', '/items', item('Salt')).expect(403);
  await person.call('get', '/sales').expect(200);
  expect((await shop.call('delete', `/staff/${id}`).expect(200)).body.data.members).toHaveLength(1);
  await person.call('get', '/sales').expect(404);
  await t.post('/organization/auth/select-tenant', { tenantId: shop.id }, { Authorization: `Bearer ${person.token}` }).expect(404);
  expect((await t.get('/organizations', person.token).expect(200)).body.data.tenants).toEqual([]);
  // Can come back with the same account.
  await invite(shop.call, person.email).expect(201);
  await accept(await linkToken()).expect(200);
  expect(await (await shop.db()).collection('staff').countDocuments()).toBe(2);
});

it('nobody gives or takes away more than they have', async () => {
  const shop = await sellingShop(t);
  const { first, second } = await secondBranch(shop);
  const manager = await join(shop, 'manager', [first]);
  const other = await join(shop, 'cashier', [second]);
  const list = await staff(manager.call);
  expect(list).toMatchObject({ allBranches: false, branches: [{ id: first }] });
  expect(list.members.map(({ changeable }: { changeable: boolean }) => changeable)).toEqual([false, false, false]);
  const [owner, self, cashier] = list.members as { id: string }[];
  for (const one of [owner, self, cashier]) await manager.call('delete', `/staff/${one?.id}`).expect(403);
  await manager.call('put', `/staff/${self?.id}`, { role: 'manager', branchIds: null }).expect(403);
  expect(wrong((await invite(manager.call, newEmail(), 'cashier', null).expect(400)).body)).toEqual({ 'invites.0.branchIds': 'Select a store' });
  expect(wrong((await invite(manager.call, newEmail(), 'cashier', [second]).expect(400)).body)).toEqual({ 'invites.0.branchIds': 'Select a store' });
  await invite(manager.call, newEmail(), 'owner', [first]).expect(400);
  await invite(manager.call, newEmail(), 'cashier', [first]).expect(201);
  await manager.call('put', '/gst-settings', {}).expect(403);
  await other.call('get', '/staff').expect(403);
  // Not even the owner removes themself: a business always has one.
  await shop.call('delete', `/staff/${owner?.id}`).expect(403);
  const stranger = await sellingShop(t);
  await stranger.call('delete', `/staff/${cashier?.id}`).expect(404);
  await stranger.call('put', `/staff/${cashier?.id}`, { role: 'manager', branchIds: null }).expect(404);
});

it('a person of one store sees nothing of another', async () => {
  const shop = await sellingShop(t);
  const { first, second } = await secondBranch(shop);
  const { total } = (await shop.quote([shop.line('RICE', 1)])).body.data;
  const sale = (await shop.pay([shop.line('RICE', 1)], [{ method: 'cash', amount: total }], total).expect(201)).body.data;
  const adjustment = (await shop.call('get', '/stock/adjustments')).body.data.items[0];
  const held = (await shop.call('post', '/pos/held', { sessionId: shop.sessionId, lines: [shop.line('RICE', 1)], discount: null, name: '' }).set('Idempotency-Key', randomUUID()).expect(201)).body.data;
  const { call } = await join(shop, 'manager', [second]);

  expect((await call('get', '/registers').expect(200)).body.data).toMatchObject({ registers: [], branches: [{ id: second }] });
  const days = `from=${shop.today}&to=${shop.today}`;
  expect((await call('get', '/reports/options').expect(200)).body.data.stores).toMatchObject([{ id: second }]);
  expect((await call('get', `/reports/sales?${days}`).expect(200)).body.data).toMatchObject({ totals: { bills: 0, net: 0 }, days: [], payments: [] });
  expect((await call('get', `/reports/items?${days}`).expect(200)).body.data).toEqual({ items: [], total: 0 });
  expect((await call('get', `/reports/tax?${days}`).expect(200)).body.data).toMatchObject({ totals: { tax: 0 }, rates: [], hsn: [] });
  for (const report of ['sales', 'items', 'tax']) expect(wrong((await call('get', `/reports/${report}?${days}&branchId=${first}`).expect(400)).body)).toEqual({ branchId: 'Select a store' });
  expect((await shop.call('get', `/reports/sales?${days}&branchId=${first}`).expect(200)).body.data.totals).toMatchObject({ bills: 1, net: total });
  expect((await shop.call('get', `/reports/sales?${days}&branchId=${second}`).expect(200)).body.data.totals.bills).toBe(0);
  expect((await call('get', '/stock/options').expect(200)).body.data.branches).toMatchObject([{ id: second }]);
  expect((await call('get', '/items').expect(200)).body.data.items.map(({ onHand }: { onHand: number }) => onHand)).toEqual([null, 0, 0]);
  const totals = await Promise.all(['/sales', '/returns', '/register-sessions', '/stock/adjustments'].map(async (path) => (await call('get', path).expect(200)).body.data.total));
  expect(totals).toEqual([0, 0, 0, 0]);
  await call('get', `/stock?branchId=${first}`).expect(400);
  const key = () => randomUUID();
  const statuses = await Promise.all([
    call('get', `/sales/${sale.id}`), call('get', `/pos/sessions/${shop.sessionId}`), call('get', `/register-sessions/${shop.sessionId}`), call('get', `/stock/adjustments/${adjustment.id}`),
    call('post', `/register-sessions/${shop.sessionId}/close`, { countedCash: 0, note: '' }), call('post', `/register-sessions/${shop.sessionId}/cash`, { type: 'out', amount: 1, reason: 'x' }).set('Idempotency-Key', key()),
    call('post', `/registers/${shop.register}/open`, { openingCash: 1 }), call('delete', `/registers/${shop.register}`), call('put', `/registers/${shop.register}`, { name: 'Mine', code: 'M1', branchId: second, active: true }),
    call('post', `/stock/adjustments/${adjustment.id}/reverse`).set('Idempotency-Key', key()), call('post', `/sales/${sale.id}/cancel`, { reason: 'x' }),
    call('get', `/pos/held?sessionId=${shop.sessionId}`), call('post', `/pos/held/${held.id}/resume`).set('Idempotency-Key', key()), call('delete', `/pos/held/${held.id}`),
  ]);
  expect(statuses.map(({ status }) => status)).toEqual(statuses.map(() => 404));
  expect(wrong((await call('post', '/registers', { name: 'New', code: 'N1', branchId: first, active: true }).expect(400)).body)).toEqual({ branchId: 'Select a store' });
  // The file of an opening stock can name any store.
  await call('get', '/imports?module=opening_stock').expect(403);
  await call('get', '/imports?module=items').expect(200);
});

it('the list of roles is what the server enforces', async () => {
  const { call } = await sellingShop(t);
  const { permissions, roles } = (await call('get', '/roles').expect(200)).body.data;
  expect(permissions.map(({ code }: { code: string }) => code)).toEqual(Object.keys(PERMISSIONS));
  expect(roles.map(({ code }: { code: string }) => code)).toEqual([...ROLE_CODES]);
});
