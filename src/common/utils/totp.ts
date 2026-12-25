import { createHmac, randomBytes } from 'node:crypto';
import { sameHash } from './crypto';

// RFC 6238 with the values that every authenticator app uses: SHA-1, 6 digits, 30 seconds.
const STEP_SECONDS = 30;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 160 random bits as base32: 32 letters without padding. */
export const newTotpSecret = () => [...randomBytes(20)].map((byte) => byte.toString(2).padStart(8, '0')).join('').match(/.{5}/g)?.map((bits) => LETTERS[parseInt(bits, 2)]).join('') ?? '';

const bytesOf = (secret: string) => Buffer.from([...secret].map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, '0')).join('').match(/.{8}/g)?.map((bits) => parseInt(bits, 2)) ?? []);

export const totpStep = (at = Date.now()) => Math.floor(at / 1000 / STEP_SECONDS);

export function totpCode(secret: string, step = totpStep()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', bytesOf(secret)).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The time step that this code belongs to, or null. One step early or late is fine: clocks differ. */
export function matchingStep(secret: string, code: string, now = totpStep()) {
  return [now, now - 1, now + 1].find((step) => sameHash(totpCode(secret, step), code)) ?? null;
}

/** What the QR code contains. */
export const totpUri = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?${new URLSearchParams({ secret, issuer }).toString().replaceAll('+', '%20')}`;
