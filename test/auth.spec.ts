import { cookieOf, startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const password = 'Mango-river-42';

it('registers, verifies, signs in on two devices and signs out from all', async () => {
  const user = await t.createUser('two@example.com');
  const phone = await t.login(user, true);
  const laptop = await t.login(user);

  const me = await t.get('/me', phone.token).expect(200);
  expect(me.body.data).toEqual({ id: expect.any(String), email: user.email, firstName: 'Asha', lastName: 'K' });
  expect(me.body.meta.requestId).toBe(me.headers['x-request-id']);
  const list = await t.get('/auth/sessions', phone.token).expect(200);
  expect(list.body.data).toHaveLength(2);
  expect(JSON.stringify(list.body)).not.toMatch(/hash/i);

  await t.post('/auth/logout-all', {}, { Authorization: `Bearer ${phone.token}` }).expect(200);
  for (const device of [phone, laptop]) {
    await t.get('/me', device.token).expect(401);
    await t.post('/auth/refresh', {}, { Cookie: device.cookie }).expect(401);
  }
});

it('creates no account before the code is confirmed', async () => {
  const input = { firstName: 'Ravi', email: 'pending@example.com', password };
  const { body } = await t.post('/auth/register', input).expect(202);
  await t.post('/auth/login', { email: input.email, password }).expect(401);
  const code = await t.code();
  const wrong = code === '000000' ? '111111' : '000000';
  const bad = await t.post('/auth/verify-email', { verificationId: body.data.verificationId, code: wrong }).expect(400);
  expect(bad.body.error).toMatchObject({ code: 'CODE_INVALID', fields: [{ path: 'code' }] });
  await t.post('/auth/verify-email', { verificationId: body.data.verificationId, code }).expect(200);
  await t.post('/auth/verify-email', { verificationId: body.data.verificationId, code }).expect(400);
  await t.login({ email: input.email, password });
});

it('a code works only in the browser that registered', async () => {
  const email = 'victim@example.com';
  const attacker = await t.post('/auth/register', { firstName: 'X', email, password: 'Attacker-pass-77' });
  await t.emails();
  const victim = await t.post('/auth/register', { firstName: 'V', email, password });
  const code = await t.code();
  await t.post('/auth/verify-email', { verificationId: attacker.body.data.verificationId, code }).expect(400);
  await t.post('/auth/verify-email', { verificationId: victim.body.data.verificationId, code }).expect(200);
  await t.post('/auth/login', { email, password: 'Attacker-pass-77' }).expect(401);
  await t.login({ email, password });
});

it('five wrong codes stop the right one, also when sent at once', async () => {
  const { body } = await t.post('/auth/register', { firstName: 'G', email: 'guess@example.com', password });
  const code = await t.code();
  const wrong = code === '000000' ? '111111' : '000000';
  await Promise.all(Array.from({ length: 6 }, () => t.post('/auth/verify-email', { verificationId: body.data.verificationId, code: wrong }).expect(400)));
  await t.post('/auth/verify-email', { verificationId: body.data.verificationId, code }).expect(400);
});

it('a new code replaces the old one, but not within a minute', async () => {
  const { body } = await t.post('/auth/register', { firstName: 'R', email: 'resend@example.com', password });
  const { verificationId } = body.data;
  const first = await t.code();
  await t.post('/auth/resend-otp', { verificationId }).expect(202);
  expect(await t.emails()).toHaveLength(0);
  await t.connection.collection('verification_tokens').updateOne({ email: 'resend@example.com' }, { $set: { lastSentAt: new Date(0) } });
  await t.post('/auth/resend-otp', { verificationId }).expect(202);
  const second = await t.code();
  if (first !== second) await t.post('/auth/verify-email', { verificationId, code: first }).expect(400);
  await t.post('/auth/verify-email', { verificationId, code: second }).expect(200);
});

it('answers the same for a known and an unknown email', async () => {
  const user = await t.createUser('known@example.com');
  const known = await t.post('/auth/register', { firstName: 'A', email: user.email, password });
  expect(known.status).toBe(202);
  expect(Object.keys(known.body.data)).toEqual(['verificationId']);
  expect((await t.emails()).map((m) => m.template)).toEqual(['already-registered']);

  const answers = await Promise.all(['known@example.com', 'nobody@example.com'].map((email) => t.post('/auth/forgot-password', { email })));
  expect(answers.map((a) => [a.status, a.body.data])).toEqual([[202, null], [202, null]]);
  expect(await t.emails()).toHaveLength(1);

  const logins = await Promise.all(['known@example.com', 'nobody@example.com'].map((email) => t.post('/auth/login', { email, password: 'wrong' })));
  expect(logins.map((a) => [a.status, a.body.error])).toEqual([[401, logins[0]?.body.error], [401, logins[0]?.body.error]]);
});

it('locks after ten failures, also for unknown emails, and a reset unlocks', async () => {
  const user = await t.createUser('locked@example.com');
  for (const email of [user.email, 'ghost@example.com']) {
    const tries = await Promise.all(Array.from({ length: 14 }, () => t.post('/auth/login', { email, password: 'wrong' })));
    expect(tries.filter((r) => r.status === 401).length).toBeLessThanOrEqual(10);
    const locked = await t.post('/auth/login', { email, password: user.password }).expect(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  }
  await t.emails();
  await t.post('/auth/forgot-password', { email: user.email });
  const [mail] = await t.emails();
  if (mail?.template !== 'reset-password') throw new Error('No reset email');
  await t.post('/auth/reset-password', { token: new URL(mail.url).searchParams.get('token'), password: 'Another-tree-91' }).expect(200);
  await t.login({ email: user.email, password: 'Another-tree-91' });
});

it('reset works once, ends every session and tells the owner', async () => {
  const user = await t.createUser('reset@example.com');
  const device = await t.login(user);
  await t.post('/auth/forgot-password', { email: user.email });
  await t.post('/auth/forgot-password', { email: user.email });
  const tokens = (await t.emails()).map((m) => (m.template === 'reset-password' ? new URL(m.url).searchParams.get('token') : ''));
  expect(tokens).toHaveLength(2);
  await t.post('/auth/reset-password', { token: tokens[0], password: 'short' }).expect(400);
  const results = await Promise.all([1, 2].map(() => t.post('/auth/reset-password', { token: tokens[0], password: 'Another-tree-91' })));
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  await t.post('/auth/reset-password', { token: tokens[1], password: 'Another-tree-92' }).expect(400);
  await t.get('/me', device.token).expect(401);
  expect((await t.emails()).map((m) => m.template)).toEqual(['password-changed']);
});

it('changing the password keeps this device and ends the others', async () => {
  const user = await t.createUser('change@example.com');
  const here = await t.login(user);
  const other = await t.login(user);
  const headers = { Authorization: `Bearer ${here.token}` };
  const wrong = await t.post('/auth/change-password', { currentPassword: 'nope', password: 'Another-tree-91' }, headers).expect(400);
  expect(wrong.body.error.fields[0].path).toBe('currentPassword');
  await t.post('/auth/change-password', { currentPassword: user.password, password: 'Another-tree-91' }, headers).expect(200);
  await t.get('/me', here.token).expect(200);
  await t.get('/me', other.token).expect(401);
});

describe('refresh', () => {
  it('rotates; a copied old token ends the session', async () => {
    const { cookie } = await t.login(await t.createUser('rotate@example.com'));
    const next = await t.post('/auth/refresh', {}, { Cookie: cookie }).expect(200);
    const newCookie = cookieOf(next);
    expect(newCookie).not.toBe(cookie);
    // Two tabs at the same moment: allowed, without a second cookie.
    const tab = await t.post('/auth/refresh', {}, { Cookie: cookie }).expect(200);
    expect(tab.headers['set-cookie']).toBeUndefined();
    await t.connection.collection('sessions').updateMany({}, { $set: { rotatedAt: new Date(Date.now() - 60_000) } });
    await t.post('/auth/refresh', {}, { Cookie: cookie }).expect(401);
    await t.post('/auth/refresh', {}, { Cookie: newCookie }).expect(401);
    await t.get('/me', next.body.data.accessToken).expect(401);
  });

  it('uses a safe cookie, lasting only with remember me', async () => {
    const user = await t.createUser('cookie@example.com');
    const short = await t.login(user);
    const long = await t.login(user, true);
    expect(short.setCookie).toMatch(/HttpOnly/);
    expect(short.setCookie).toMatch(/SameSite=Lax/);
    expect(short.setCookie).not.toMatch(/Expires/);
    expect(long.setCookie).toMatch(/Expires/);
  });

  it('refuses other websites and requests without an origin', async () => {
    const { cookie } = await t.login(await t.createUser('origin@example.com'));
    await t.post('/auth/refresh', {}, { Cookie: cookie, Origin: 'https://evil.example' }).expect(403);
    await t.post('/auth/refresh', {}, { Cookie: cookie, Origin: '' }).expect(403);
    await t.post('/auth/refresh', {}, { Cookie: cookie }).expect(200);
  });
});

it('nobody can end the session of someone else', async () => {
  const a = await t.login(await t.createUser('a@example.com'));
  const b = await t.login(await t.createUser('b@example.com'));
  const [session] = (await t.get('/auth/sessions', b.token)).body.data;
  const { default: request } = await import('supertest');
  const remove = (id: string, token: string) => request(t.app.getHttpServer()).delete(`/v1/auth/sessions/${id}`).set('Authorization', `Bearer ${token}`);
  await remove(session.id, a.token).expect(404);
  await remove('not-an-id', a.token).expect(404);
  await t.get('/me', b.token).expect(200);
  await remove(session.id, b.token).expect(200);
  await t.get('/me', b.token).expect(401);
});

it('refuses bad input: unknown fields, objects instead of text, broken JSON', async () => {
  const unknown = await t.post('/auth/login', { email: 'a@b.co', password: 'x', admin: true }).expect(400);
  expect(unknown.body.error.fields[0].path).toBe('admin');
  await t.post('/auth/login', { email: { $ne: null }, password: { $ne: null } }).expect(400);
  await t.post('/auth/reset-password', { token: { $ne: null }, password }).expect(400);
  const { default: request } = await import('supertest');
  const broken = await request(t.app.getHttpServer()).post('/v1/auth/login').set('Origin', 'http://localhost:5173').set('Content-Type', 'application/json').send('{');
  expect([broken.status, broken.body.error.code]).toEqual([400, 'BAD_REQUEST']);
});
