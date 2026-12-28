import { cookieOf, signup, startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const password = 'Mango-river-42';
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it('registers, verifies, signs in on two devices and signs out from all', async () => {
  const user = await t.createUser('two@example.com');
  const phone = await t.login(user, true);
  const laptop = await t.login(user);

  const me = await t.get('/organization/account', phone.token).expect(200);
  expect(me.body.data).toEqual({
    id: expect.stringMatching(UUID_V7), email: user.email, name: 'Asha K', phone: '+919840112233',
    industry: 'grocery', state: 'Tamil Nadu', plan: 'professional', billing: 'yearly',
  });
  expect(me.body.meta.requestId).toBe(me.headers['x-request-id']);
  const list = await t.get('/organization/auth/sessions', phone.token).expect(200);
  // Confirming the code signed in as well.
  expect(list.body.data).toHaveLength(3);
  expect(JSON.stringify(list.body)).not.toMatch(/hash/i);

  await t.post('/organization/auth/logout-all', {}, { Authorization: `Bearer ${phone.token}` }).expect(200);
  for (const device of [phone, laptop]) {
    await t.get('/organization/account', device.token).expect(401);
    await t.post('/organization/auth/refresh', {}, { Cookie: device.cookie }).expect(401);
  }
});

it('creates no account before the code is confirmed', async () => {
  const input = signup({ email: 'pending@example.com' });
  const { body } = await t.post('/organization/auth/signup', input).expect(202);
  await t.post('/organization/auth/login', { email: input.email, password }).expect(401);
  const code = await t.code();
  const wrong = code === '000000' ? '111111' : '000000';
  const bad = await t.post('/organization/auth/verify-email', { verificationId: body.data.verificationId, code: wrong }).expect(400);
  expect(bad.body).toMatchObject({ code: 'CODE_INVALID', errors: [{ field: 'code' }] });
  await t.post('/organization/auth/verify-email', { verificationId: body.data.verificationId, code }).expect(200);
  await t.post('/organization/auth/verify-email', { verificationId: body.data.verificationId, code }).expect(400);
  await t.login({ email: input.email, password });
});

it('a code works only in the browser that registered', async () => {
  const email = 'victim@example.com';
  const attacker = await t.post('/organization/auth/signup', signup({ email, password: 'Attacker-pass-77' }));
  await t.emails();
  const victim = await t.post('/organization/auth/signup', signup({ email }));
  const code = await t.code();
  await t.post('/organization/auth/verify-email', { verificationId: attacker.body.data.verificationId, code }).expect(400);
  await t.post('/organization/auth/verify-email', { verificationId: victim.body.data.verificationId, code }).expect(200);
  await t.post('/organization/auth/login', { email, password: 'Attacker-pass-77' }).expect(401);
  await t.login({ email, password });
});

it('five wrong codes stop the right one, also when sent at once', async () => {
  const { body } = await t.post('/organization/auth/signup', signup({ email: 'guess@example.com' }));
  const code = await t.code();
  const wrong = code === '000000' ? '111111' : '000000';
  await Promise.all(Array.from({ length: 6 }, () => t.post('/organization/auth/verify-email', { verificationId: body.data.verificationId, code: wrong }).expect(400)));
  await t.post('/organization/auth/verify-email', { verificationId: body.data.verificationId, code }).expect(400);
});

it('a new code replaces the old one, but not within a minute', async () => {
  const { body } = await t.post('/organization/auth/signup', signup({ email: 'resend@example.com' }));
  const { verificationId } = body.data;
  const first = await t.code();
  const early = await t.post('/organization/auth/resend-otp', { verificationId }).expect(429);
  expect(early.body.code).toBe('RESEND_TOO_SOON');
  expect(Number(early.headers['retry-after'])).toBeGreaterThan(50);
  expect(await t.emails()).toHaveLength(0);
  await t.connection.collection('verification_tokens').updateOne({ email: 'resend@example.com' }, { $set: { lastSentAt: new Date(0) } });
  await t.post('/organization/auth/resend-otp', { verificationId }).expect(202);
  const second = await t.code();
  if (first !== second) await t.post('/organization/auth/verify-email', { verificationId, code: first }).expect(400);
  await t.post('/organization/auth/verify-email', { verificationId, code: second }).expect(200);
});

it('says on the email field that an account already exists', async () => {
  const user = await t.createUser('known@example.com');
  const answer = await t.post('/organization/auth/signup', signup({ email: ' KNOWN@example.com ' })).expect(409);
  const message = 'An account already exists for this email address. Sign in or use a different email address to sign up.';
  expect(answer.body).toMatchObject({ success: false, code: 'EMAIL_EXISTS', message, errors: [{ field: 'email', message }] });
  expect(await t.emails()).toHaveLength(0);
  await t.login(user);
});

it('two sign-ups with one address: the first confirmed wins', async () => {
  const email = 'race@example.com';
  const signups = [];
  for (let i = 0; i < 2; i++) {
    const { body } = await t.post('/organization/auth/signup', signup({ email })).expect(202);
    signups.push({ verificationId: body.data.verificationId, code: await t.code() });
  }
  await t.post('/organization/auth/verify-email', signups[1]).expect(200);
  expect((await t.post('/organization/auth/verify-email', signups[0]).expect(409)).body.code).toBe('EMAIL_EXISTS');
});

it.each(['asha.kumar@77', 'Kumar#2026x', '9840112233ab', 'Welcome@2024'])('refuses the password %s on the password field', async (weak) => {
  const answer = await t.post('/organization/auth/signup', signup({ name: 'Asha Kumar', email: 'asha.kumar@example.com', password: weak })).expect(400);
  const message = 'Your password is not secure. Please use a different password.';
  expect(answer.body).toMatchObject({ code: 'WEAK_PASSWORD', errors: [{ field: 'password', message }] });
});

it('names every wrong sign-up field as the form does', async () => {
  const answer = await t.post('/organization/auth/signup', { email: 'x', terms: false }).expect(400);
  expect(answer.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['email', 'industry', 'name', 'password', 'phone', 'state', 'terms']);
  expect(answer.body.errors).toContainEqual({ field: 'email', message: 'Enter a valid email address' });
});

it('tells an expired code from a wrong one', async () => {
  const { body } = await t.post('/organization/auth/signup', signup({ email: 'late@example.com' }));
  const code = await t.code();
  await t.connection.collection('verification_tokens').updateOne({ email: 'late@example.com' }, { $set: { codeExpiresAt: new Date(0) } });
  expect((await t.post('/organization/auth/verify-email', { verificationId: body.data.verificationId, code })).body.code).toBe('CODE_EXPIRED');
  expect((await t.post('/organization/auth/verify-email', { verificationId: 'unknown', code })).body.code).toBe('VERIFICATION_ENDED');
});

it('sign-in and forgot password answer the same for a known and an unknown email', async () => {
  await t.createUser('same@example.com');
  const answers = await Promise.all(['same@example.com', 'nobody@example.com'].map((email) => t.post('/organization/auth/forgot-password', { email })));
  expect(answers.map((a) => [a.status, a.body.message, a.body.data])).toEqual(Array(2).fill([202, answers[0]?.body.message, null]));
  expect(await t.emails()).toHaveLength(1);
  const logins = await Promise.all(['same@example.com', 'nobody@example.com'].map((email) => t.post('/organization/auth/login', { email, password: 'wrong' })));
  expect(logins.map((a) => [a.status, a.body.code])).toEqual(Array(2).fill([401, 'WRONG_LOGIN']));
});

it('locks after ten failures, also for unknown emails, and a reset unlocks', async () => {
  const user = await t.createUser('locked@example.com');
  for (const email of [user.email, 'ghost@example.com']) {
    // At once, then one by one: never more than ten passwords are really compared.
    const burst = await Promise.all(Array.from({ length: 14 }, () => t.post('/organization/auth/login', { email, password: 'wrong' })));
    let compared = burst.filter((r) => r.status === 401).length;
    while ((await t.post('/organization/auth/login', { email, password: 'wrong' })).status === 401) compared++;
    expect(compared).toBeLessThanOrEqual(10);
    const locked = await t.post('/organization/auth/login', { email, password: user.password }).expect(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  }
  await t.emails();
  await t.post('/organization/auth/forgot-password', { email: user.email });
  const [token] = resetTokens(await t.emails());
  await t.post('/organization/auth/reset-password', { token, password: 'Another-tree-91' }).expect(200);
  await t.login({ email: user.email, password: 'Another-tree-91' });
});

it('reset works once, ends every session and tells the owner', async () => {
  const user = await t.createUser('reset@example.com');
  const device = await t.login(user);
  await t.post('/organization/auth/forgot-password', { email: user.email });
  await t.post('/organization/auth/forgot-password', { email: user.email });
  const tokens = resetTokens(await t.emails());
  expect(tokens).toHaveLength(2);
  await t.post('/organization/auth/reset-password', { token: tokens[0], password: 'short' }).expect(400);
  const results = await Promise.all([1, 2].map(() => t.post('/organization/auth/reset-password', { token: tokens[0], password: 'Another-tree-91' })));
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  await t.post('/organization/auth/reset-password', { token: tokens[1], password: 'Another-tree-92' }).expect(400);
  await t.get('/organization/account', device.token).expect(401);
  expect((await t.emails()).map((m) => m.subject)).toEqual(['Your Retovix password was changed']);
});

it('changing the password keeps this device and ends the others', async () => {
  const user = await t.createUser('change@example.com');
  const here = await t.login(user);
  const other = await t.login(user);
  const headers = { Authorization: `Bearer ${here.token}` };
  const wrong = await t.post('/organization/auth/change-password', { currentPassword: 'nope', password: 'Another-tree-91' }, headers).expect(400);
  expect(wrong.body.errors[0].field).toBe('currentPassword');
  await t.post('/organization/auth/change-password', { currentPassword: user.password, password: 'Another-tree-91' }, headers).expect(200);
  await t.get('/organization/account', here.token).expect(200);
  await t.get('/organization/account', other.token).expect(401);
});

describe('refresh', () => {
  it('rotates; a copied old token ends the session', async () => {
    const { cookie } = await t.login(await t.createUser('rotate@example.com'));
    const next = await t.post('/organization/auth/refresh', {}, { Cookie: cookie }).expect(200);
    const newCookie = cookieOf(next);
    expect(newCookie).not.toBe(cookie);
    // Two tabs at the same moment: allowed, without a second cookie.
    const tab = await t.post('/organization/auth/refresh', {}, { Cookie: cookie }).expect(200);
    expect(tab.headers['set-cookie']).toBeUndefined();
    await t.connection.collection('sessions').updateMany({}, { $set: { rotatedAt: new Date(Date.now() - 60_000) } });
    await t.post('/organization/auth/refresh', {}, { Cookie: cookie }).expect(401);
    await t.post('/organization/auth/refresh', {}, { Cookie: newCookie }).expect(401);
    await t.get('/organization/account', next.body.data.accessToken).expect(401);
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
    await t.post('/organization/auth/refresh', {}, { Cookie: cookie, Origin: 'https://evil.example' }).expect(403);
    await t.post('/organization/auth/refresh', {}, { Cookie: cookie, Origin: '' }).expect(403);
    await t.post('/organization/auth/refresh', {}, { Cookie: cookie }).expect(200);
  });
});

it('signs out all other devices and keeps this one', async () => {
  const user = await t.createUser('many@example.com');
  const [phone, laptop] = [await t.login(user), await t.login(user)];
  const other = await t.login(await t.createUser('not-me@example.com'));
  const { default: request } = await import('supertest');
  await request(t.app.getHttpServer()).delete('/v1/organization/auth/sessions').set('Authorization', `Bearer ${phone.token}`).expect(200);
  const left = (await t.get('/organization/auth/sessions', phone.token).expect(200)).body.data;
  expect(left).toMatchObject([{ current: true }]);
  await t.get('/organization/account', laptop.token).expect(401);
  await t.get('/organization/account', other.token).expect(200);
});

it('nobody can end the session of someone else', async () => {
  const a = await t.login(await t.createUser('a@example.com'));
  const b = await t.login(await t.createUser('b@example.com'));
  const [session] = (await t.get('/organization/auth/sessions', b.token)).body.data;
  const { default: request } = await import('supertest');
  const remove = (id: string, token: string) => request(t.app.getHttpServer()).delete(`/v1/organization/auth/sessions/${id}`).set('Authorization', `Bearer ${token}`);
  await remove(session.id, a.token).expect(404);
  await remove('not-an-id', a.token).expect(404);
  await t.get('/organization/account', b.token).expect(200);
  await remove(session.id, b.token).expect(200);
  await t.get('/organization/account', b.token).expect(401);
});

it('refuses bad input: unknown fields, objects instead of text, broken JSON', async () => {
  const unknown = await t.post('/organization/auth/login', { email: 'a@b.co', password: 'x', admin: true }).expect(400);
  expect(unknown.body.errors[0].field).toBe('admin');
  await t.post('/organization/auth/login', { email: { $ne: null }, password: { $ne: null } }).expect(400);
  await t.post('/organization/auth/reset-password', { token: { $ne: null }, password }).expect(400);
  const { default: request } = await import('supertest');
  const broken = await request(t.app.getHttpServer()).post('/v1/organization/auth/login').set('Origin', 'http://localhost:5173').set('Content-Type', 'application/json').send('{');
  expect([broken.status, broken.body.code]).toEqual([400, 'BAD_REQUEST']);
});

function resetTokens(mails: { text: string }[]) {
  return mails.map((m) => /token=([\w-]+)/.exec(m.text)?.[1]);
}
