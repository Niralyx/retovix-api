import { open, seal } from '../src/common/crypto';
import { loadEnv } from '../src/common/env';
import { render } from '../src/platform/mail/templates';
import { assertStrongPassword } from '../src/platform/auth/passwords';
import { randomBytes } from 'node:crypto';

describe('encryption', () => {
  const key = randomBytes(32);
  it('opens only with the same key and context, and notices changes', () => {
    const sealed = seal({ code: '123456' }, key, 'job:1');
    expect(sealed).not.toContain('123456');
    expect(open(sealed, key, 'job:1')).toEqual({ code: '123456' });
    expect(() => open(sealed, key, 'job:2')).toThrow();
    expect(() => open(sealed, randomBytes(32), 'job:1')).toThrow();
    expect(() => open(`${sealed.slice(0, -2)}AA`, key, 'job:1')).toThrow();
  });
});

describe('settings', () => {
  const secret = randomBytes(32).toString('base64');
  const good = {
    NODE_ENV: 'production', PLATFORM_DB_URI: 'mongodb://db/x', WEB_ORIGIN: 'https://app.example.com', ADMIN_ORIGIN: 'https://admin.example.com',
    JWT_USER_KEY: secret, TOKEN_PEPPER: secret, DATA_ENCRYPTION_KEY: secret, MAIL_MODE: 'smtp',
    PLATFORM_SMTP_HOST: 'smtp.example.com', PLATFORM_SMTP_USER: 'u', PLATFORM_SMTP_PASS: 'p', PLATFORM_SMTP_FROM: 'a@example.com',
  };
  it('accepts complete production settings', () => expect(loadEnv(good).production).toBe(true));
  it.each([
    [{ JWT_USER_KEY: '' }, 'JWT_USER_KEY is missing'],
    [{ JWT_USER_KEY: 'short' }, 'JWT_USER_KEY must be at least 32 bytes'],
    [{ MAIL_MODE: 'file' }, 'only for development'],
    [{ WEB_ORIGIN: 'http://app.example.com' }, 'must use https'],
    [{ WEB_ORIGIN: 'https://app.example.com/' }, 'must be an origin'],
  ])('refuses %j', (change, message) => expect(() => loadEnv({ ...good, ...change })).toThrow(message));
});

describe('password rules', () => {
  const about = { email: 'asha.kumar@example.com', firstName: 'Asha' };
  it.each(['short', 'aaaaaaaaaaaaaa', 'Password12345', 'asha.kumar1234', 'qwerty123456789'])('refuses %s', (p) =>
    expect(() => assertStrongPassword(p, about)).toThrow());
  it.each(['Mango-river-42', 'three small brown cats'])('accepts %s', (p) => expect(() => assertStrongPassword(p, about)).not.toThrow());
});

it('emails escape names', () => {
  const { html } = render({ template: 'verify-email', to: 'a@b.co', name: '<img src=x>', code: '123456' });
  expect(html).not.toContain('<img');
});
