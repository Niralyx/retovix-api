// Creates .env with random secrets. In an existing .env it only adds secrets that are missing.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const SECRETS = ['JWT_USER_KEY', 'JWT_ADMIN_KEY', 'TOKEN_PEPPER', 'DATA_ENCRYPTION_KEY'];
const secret = (name) => `${name}=${randomBytes(32).toString('base64')}`;

if (existsSync('.env')) {
  const text = readFileSync('.env', 'utf8');
  const missing = SECRETS.filter((name) => !new RegExp(`^${name}=`, 'm').test(text));
  if (missing.length) appendFileSync('.env', `${text.endsWith('\n') ? '' : '\n'}${missing.map(secret).join('\n')}\n`);
  console.log(missing.length ? `Added to .env: ${missing.join(', ')}` : '.env already exists, nothing changed.');
} else {
  writeFileSync('.env', readFileSync('.env.example', 'utf8').replace(new RegExp(`^(${SECRETS.join('|')})=\\r?$`, 'gm'), (_, name) => secret(name)));
  console.log('Created .env');
}
