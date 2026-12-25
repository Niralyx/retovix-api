import request from 'supertest';
import { totpCode, totpStep } from '../src/common/utils/totp';
import { AdminAccountsService } from '../src/modules/admin/auth/admin-accounts.service';
import { apiDocument } from '../src/setup-app';
import { cookieOf, startApp, type TestApp } from './app';
import { ADMIN_ORIGIN, OWNER, owner } from './owner';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());
beforeEach(async () => { for (const name of ['admin_logins', 'admin_sessions', 'platform_admins', 'platform_audit_logs']) await t.connection.collection(name).deleteMany({}); });

it('makes the codes of RFC 6238', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  expect([59, 1111111109, 1234567890, 2000000000].map((at) => totpCode(secret, totpStep(at * 1000)))).toEqual(['287082', '081804', '005924', '279037']);
});

it('signs in with password and code, and only with both', async () => {
  const { post, call, uri, secret, setCookie } = await owner(t);
  expect(uri).toBe(`otpauth://totp/Retovix%20Owner%20Console:boss%40retovix.example?secret=${secret}&issuer=Retovix%20Owner%20Console`);
  expect(setCookie).toMatch(/^retovix_admin_refresh=.*Path=\/v1\/admin\/auth; HttpOnly; SameSite=Strict$/);
  expect((await call('get', '/auth/me').expect(200)).body.data).toMatchObject({ email: OWNER.email, name: 'Nila R' });
  // The key is shown once, and is saved encrypted.
  const again = (await post('/login', OWNER).expect(200)).body.data;
  expect(again).toEqual({ loginToken: expect.any(String), setup: null });
  expect(JSON.stringify(await t.connection.collection('platform_admins').find().toArray())).not.toContain(secret);

  expect((await post('/login', { ...OWNER, password: 'Wrong-one-1' }).expect(401)).body.code).toBe('WRONG_LOGIN');
  expect((await post('/login', { ...OWNER, email: 'nobody@retovix.example' }).expect(401)).body.code).toBe('WRONG_LOGIN');
  expect((await post('/verify-2fa', { loginToken: 'x', code: '123456' }).expect(400)).body.code).toBe('SIGN_IN_EXPIRED');
  // The code that signed in a moment ago does not work again; the next one does, and only once.
  expect((await post('/verify-2fa', { ...again, setup: undefined, code: totpCode(secret) }).expect(400)).body.code).toBe('CODE_INVALID');
  const next = { loginToken: again.loginToken, code: totpCode(secret, totpStep() + 1) };
  const both = await Promise.all([post('/verify-2fa', next), post('/verify-2fa', next)]);
  expect(both.map(({ status }) => status).sort()).toEqual([200, 400]);
});

it('stops guessing of passwords and codes', async () => {
  const { post } = await owner(t);
  const wrongCode = async (loginToken: string) => (await post('/verify-2fa', { loginToken, code: '000000' })).body.code as string;
  const { loginToken } = (await post('/login', OWNER).expect(200)).body.data;
  const codes: string[] = [];
  for (let i = 0; i < 6; i++) codes.push(await wrongCode(loginToken));
  expect(codes).toEqual([...Array<string>(5).fill('CODE_INVALID'), 'SIGN_IN_EXPIRED']);
  // Wrong codes count together with wrong passwords.
  for (let i = 0; i < 5; i++) await post('/login', { ...OWNER, password: 'Wrong-one-1' }).expect(401);
  const locked = await post('/login', OWNER).expect(429);
  expect(locked.body.code).toBe('SIGN_IN_LOCKED');
  expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
});

it('renews the session, ends it for a copied cookie, and signs out', async () => {
  const { post, call, cookie } = await owner(t);
  const renewed = await post('/refresh', {}, { Cookie: cookie }).expect(200);
  const newer = await post('/refresh', {}, { Cookie: cookieOf(renewed) }).expect(200);
  await post('/refresh', {}, { Cookie: cookie }).expect(401);
  await post('/refresh', {}, { Cookie: cookieOf(newer) }).expect(401);
  await call('get', '/auth/me').expect(401);

  const second = await owner(t);
  await second.post('/logout', {}, { Cookie: second.cookie }).expect(200);
  await second.call('get', '/auth/me').expect(401);
  await second.post('/refresh', {}, { Cookie: second.cookie }).expect(401);
});

it('a new password or a removed account ends the sessions at once', async () => {
  const accounts = t.app.get(AdminAccountsService, { strict: false });
  const { call, secret, post } = await owner(t);
  await expect(accounts.save(OWNER.email, 'Nila R', 'retovix1')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
  await call('get', '/auth/me').expect(200);
  await accounts.save(OWNER.email, 'Nila R', 'Violet-train-58');
  await call('get', '/auth/me').expect(401);
  const { setup } = (await post('/login', { ...OWNER, password: 'Violet-train-58' }).expect(200)).body.data;
  expect(setup.secret).not.toBe(secret);

  const other = await owner(t);
  expect(await accounts.remove(OWNER.email)).toBe(true);
  expect(await accounts.remove(OWNER.email)).toBe(false);
  await other.call('get', '/auth/me').expect(401);
});

it('keeps shops and owner console apart, on every endpoint', async () => {
  const { token, post } = await owner(t);
  const { id } = await openShop(t);
  const shopToken = (await t.login({ email: 'shop1@example.com', password: 'Mango-river-42' })).token;
  const all = Object.entries(apiDocument(t.app).paths).flatMap(([path, methods]) => Object.entries(methods as Record<string, { security?: unknown[] }>).map(([method, { security }]) => ({ path, method, closed: JSON.stringify(security ?? []).includes('bearer') })));
  const ask = async ({ path, method }: { path: string; method: string }, bearer: string) => (await request(t.app.getHttpServer())[method as 'get'](path.replace(/\{\w+\}/g, id)).set({ Authorization: `Bearer ${bearer}` })).status;
  const closed = all.filter((one) => one.closed);
  const [ours, theirs] = [closed.filter(({ path }) => path.startsWith('/v1/admin/')), closed.filter(({ path }) => !path.startsWith('/v1/admin/'))];
  expect(ours.length).toBeGreaterThanOrEqual(8);
  for (const one of ours) expect([one, await ask(one, shopToken)]).toEqual([one, 401]);
  for (const one of theirs) expect([one, await ask(one, token)]).toEqual([one, 401]);

  await post('/login', OWNER, { Origin: 'http://localhost:5173' }).expect(403);
  await t.post('/organization/auth/login', { email: 'shop1@example.com', password: 'Mango-river-42' }, { Origin: ADMIN_ORIGIN }).expect(403);
  await t.post('/organization/auth/login', OWNER).expect(401);
});
