import { open, seal } from '../src/common/utils/crypto';
import { loadEnv } from '../src/config/env';
import { render } from '../src/modules/mail/templates';
import { assertStrongPassword } from '../src/modules/organization/auth/organization-password';
import { randomBytes } from 'node:crypto';
import { isId, newId } from '../src/common/utils/uuid';
import { toSlug } from '../src/modules/organization/business/organization-slug';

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
    NODE_ENV: 'production', PLATFORM_DB_URI: 'mongodb://db/x', WEB_ORIGIN: 'https://app.example.com', ADMIN_ORIGIN: 'https://admin.example.com', SITE_ORIGIN: 'https://www.example.com',
    JWT_USER_KEY: secret, JWT_ADMIN_KEY: `${secret}2`, TOKEN_PEPPER: secret, DATA_ENCRYPTION_KEY: secret, MAIL_MODE: 'smtp',
    PLATFORM_SMTP_HOST: 'smtp.example.com', PLATFORM_SMTP_USER: 'u', PLATFORM_SMTP_PASS: 'p', PLATFORM_SMTP_FROM: 'a@example.com', ALERT_EMAIL: 'team@example.com',
  };
  it('accepts complete production settings', () => expect(loadEnv(good).production).toBe(true));
  it.each([
    [{ JWT_USER_KEY: '' }, 'JWT_USER_KEY is missing'],
    [{ JWT_ADMIN_KEY: secret }, 'JWT_ADMIN_KEY must not be the same as JWT_USER_KEY'],
    [{ JWT_USER_KEY: 'short' }, 'JWT_USER_KEY must be at least 32 bytes'],
    [{ MAIL_MODE: 'file' }, 'only for development'],
    [{ WEB_ORIGIN: 'http://app.example.com' }, 'must use https'],
    [{ WEB_ORIGIN: 'https://app.example.com/' }, 'must be an origin'],
  ])('refuses %j', (change, message) => expect(() => loadEnv({ ...good, ...change })).toThrow(message));
});

describe('password rules', () => {
  const about = { email: 'asha.kumar@sivamart.in', name: 'Asha Ram', phone: '+919840112233' };
  it.each([
    'short', 'aaaaaaaaaaaa', '8462917350', // too short, too uniform, only digits
    'Password123!', 'Admin@123', 'qwerty12#', 'Welcome@2024', // well known
    'asha.kumar!9X', 'xxASHA2026', '@sh@River9', 'Kum4r-tree', 'Ram@12345x', 'SivaMart#77', 'a9840112233b', // personal
  ])('refuses %s', (p) => expect(() => assertStrongPassword(p, about)).toThrow());
  it.each(['Mango-river-42', 'three small brown cats', 'StrongPass1!', 'Program-tree-7'])('accepts %s', (p) =>
    expect(() => assertStrongPassword(p, about)).not.toThrow());
});

it('ids are unique UUIDs that sort by time', async () => {
  const first = newId();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(newId() > first).toBe(true);
  const ids = Array.from({ length: 1000 }, newId);
  expect(new Set(ids).size).toBe(1000);
  expect(ids.every((id) => isId(id) && id[14] === '7')).toBe(true);
  expect(isId('6769f0c2a4b1d3e5f7089123')).toBe(false);
});

it.each([
  ['Siva Mart', 'siva-mart', true], ['  Café & Co. ', 'cafe-co', true], ['Admin', 'admin', false], ['சிவா', 'shop', false], ['AB', 'ab-shop', false],
])('slug of %s', (name, text, free) => expect(toSlug(name)).toEqual({ text, free }));

it('emails escape names', () => {
  const { html } = render({ template: 'verify-email', to: 'a@b.co', name: '<img src=x>', code: '123456' });
  expect(html).not.toContain('<img');
});
