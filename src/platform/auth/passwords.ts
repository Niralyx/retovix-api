import { hash, verify } from '@node-rs/argon2';
import { AppError } from '../../common/app-error';

// Argon2id, OWASP minimum or better.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const COMMON = ['password', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou', 'retovix', 'abcdefghijkl', '123456789', '987654321', 'asdfghjkl'];
let unusedHash: Promise<string> | undefined;

export const hashPassword = (password: string) => hash(password, OPTIONS);

/** Takes the same time when there is no such user, so nobody can measure which emails exist. */
export async function passwordMatches(password: string, stored: string | undefined) {
  unusedHash ??= hashPassword('no user has this password');
  const matches = await verify(stored ?? (await unusedHash), password);
  return matches && stored !== undefined;
}

/** Checks length and obvious passwords. A check against leaked passwords comes before launch. */
export function assertStrongPassword(password: string, about: { email: string; firstName?: string }) {
  const problem = weakness(password, about);
  if (problem) throw new AppError(400, 'WEAK_PASSWORD', 'Choose a stronger password.', [{ path: 'password', message: problem }]);
}

function weakness(password: string, about: { email: string; firstName?: string }) {
  if (password.length < 12) return 'Use at least 12 characters';
  if (new Set(password).size < 5) return 'Use more different characters';
  let rest = password.toLowerCase();
  for (const part of [about.email, about.email.split('@')[0], about.firstName?.toLowerCase(), ...COMMON]) {
    if (part && part.length >= 4) rest = rest.replaceAll(part, '');
  }
  return rest.length < 6 ? 'This password is too easy to guess' : null;
}
