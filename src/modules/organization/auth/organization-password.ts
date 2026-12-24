import { hash, verify } from '@node-rs/argon2';
import { AppError } from '../../../common/errors/app-error';

// Argon2id, OWASP minimum or better.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const MIN_PASSWORD = 8;
const COMMON = [
  'password', 'passw0rd', 'qwerty', 'asdfgh', 'zxcvbn', 'letmein', 'welcome', 'admin', 'iloveyou', 'abc123', 'abcd', '1234', 'retovix',
];
/** Everyone's provider, so not personal. */
const MAIL_PROVIDERS = ['gmail', 'yahoo', 'outlook', 'hotmail', 'icloud', 'proton', 'protonmail', 'rediffmail', 'zoho', 'live'];
const LOOKALIKES: Record<string, string> = { '@': 'a', '4': 'a', '3': 'e', '1': 'i', '!': 'i', '0': 'o', $: 's', '5': 's', '7': 't' };
let unusedHash: Promise<string> | undefined;

export interface AboutUser {
  email: string;
  name?: string;
  phone?: string;
}

export const hashPassword = (password: string) => hash(password, OPTIONS);

/** Takes the same time when there is no such user, so nobody can measure which emails exist. */
export async function passwordMatches(password: string, stored: string | undefined) {
  unusedHash ??= hashPassword('no user has this password');
  const matches = await verify(stored ?? (await unusedHash), password);
  return matches && stored !== undefined;
}

/** A check against leaked passwords comes before launch. */
export function assertStrongPassword(password: string, about: AboutUser) {
  if (password.length < MIN_PASSWORD) throw AppError.onField('WEAK_PASSWORD', 'password', `Use at least ${MIN_PASSWORD} characters`);
  if (isPersonal(password, about) || isCommon(password)) throw AppError.onField('WEAK_PASSWORD', 'password');
}

/** Contains the name, the email address or the phone number, also written as "P@nd1". */
function isPersonal(password: string, { email, name = '', phone = '' }: AboutUser) {
  const lower = password.toLowerCase();
  const plain = [...lower].map((c) => LOOKALIKES[c] ?? c).join('');
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  const company = domain.split('.')[0] ?? '';

  const parts = [local, ...words(local), ...words(name.toLowerCase()), ...(MAIL_PROVIDERS.includes(company) ? [] : [company])];
  const chunks = [...words(lower), ...words(plain)];
  const found = parts.some((part) =>
    // A three-letter name such as "Ann" is inside many harmless words, so it must stand alone.
    part.length >= 4 ? lower.includes(part) || plain.includes(part) : part.length === 3 && chunks.includes(part),
  );
  const digits = phone.replace(/\D/g, '').slice(-10);
  return found || (digits.length === 10 && password.replace(/\D/g, '').includes(digits));
}

/** Little is left without the well-known part, as in "Welcome@2024". */
function isCommon(password: string) {
  if (new Set(password).size < 5 || /^\d+$/.test(password)) return true;
  let rest = password.toLowerCase();
  for (const word of COMMON) rest = rest.replaceAll(word, '');
  return rest.length < password.length && rest.replace(/[^\p{L}]/gu, '').length < 4;
}

const words = (text: string) => text.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
