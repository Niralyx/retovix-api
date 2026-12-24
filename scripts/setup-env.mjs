// Creates .env with random secrets. Never changes an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists, nothing changed.');
} else {
  const text = readFileSync('.env.example', 'utf8').replace(
    /^(JWT_USER_KEY|TOKEN_PEPPER|DATA_ENCRYPTION_KEY)=\r?$/gm,
    (_, name) => `${name}=${randomBytes(32).toString('base64')}`,
  );
  writeFileSync('.env', text);
  console.log('Created .env');
}
