export interface Env {
  production: boolean;
  port: number;
  dbUri: string;
  webOrigin: string;
  adminOrigin: string;
  trustProxy: number;
  rateLimit: number;
  authRateLimit: number;
  jwtUserKey: string;
  tokenPepper: string;
  encryptionKey: Buffer;
  mail: { mode: 'file' | 'smtp'; host: string; port: number; user: string; pass: string; from: string };
}

export const ENV = Symbol('ENV');

/** Reads and checks all settings at startup, so a missing one fails early. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const problems: string[] = [];
  const text = (name: string, fallback?: string) => {
    const value = source[name] || fallback;
    if (value === undefined) problems.push(`${name} is missing`);
    return value ?? '';
  };
  const whole = (name: string, fallback: number) => {
    const value = Number(source[name] || fallback);
    if (!Number.isInteger(value) || value < 0) problems.push(`${name} must be a whole number`);
    return value;
  };
  const secret = (name: string) => {
    const value = text(name);
    if (value && Buffer.from(value, 'base64').length < 32) problems.push(`${name} must be at least 32 bytes in base64`);
    return value;
  };
  const production = source.NODE_ENV === 'production';
  const origin = (name: string) => {
    const value = text(name);
    if (value && (!URL.canParse(value) || new URL(value).origin !== value)) problems.push(`${name} must be an origin such as https://app.example.com`);
    else if (production && value && !value.startsWith('https://')) problems.push(`${name} must use https`);
    return value;
  };

  const mode = text('MAIL_MODE', 'smtp');
  if (mode !== 'file' && mode !== 'smtp') problems.push('MAIL_MODE must be file or smtp');
  if (production && mode === 'file') problems.push('MAIL_MODE=file is only for development');

  const env: Env = {
    production,
    port: whole('PORT', 3000),
    dbUri: text('PLATFORM_DB_URI'),
    webOrigin: origin('WEB_ORIGIN'),
    adminOrigin: origin('ADMIN_ORIGIN'),
    trustProxy: whole('TRUST_PROXY', 0),
    rateLimit: whole('RATE_LIMIT_PER_MINUTE', 120),
    authRateLimit: whole('AUTH_RATE_LIMIT_PER_MINUTE', 10),
    jwtUserKey: secret('JWT_USER_KEY'),
    tokenPepper: secret('TOKEN_PEPPER'),
    encryptionKey: Buffer.from(secret('DATA_ENCRYPTION_KEY'), 'base64'),
    mail: {
      mode: mode === 'file' ? 'file' : 'smtp',
      host: text('PLATFORM_SMTP_HOST', mode === 'file' ? 'unused' : undefined),
      port: whole('PLATFORM_SMTP_PORT', 587),
      user: text('PLATFORM_SMTP_USER', production ? undefined : ' ').trim(),
      pass: text('PLATFORM_SMTP_PASS', production ? undefined : ' ').trim(),
      from: text('PLATFORM_SMTP_FROM'),
    },
  };
  if (env.encryptionKey.length !== 32 && source.DATA_ENCRYPTION_KEY) problems.push('DATA_ENCRYPTION_KEY must be exactly 32 bytes');
  if (problems.length) throw new Error(`Invalid settings:\n- ${[...new Set(problems)].join('\n- ')}`);
  return env;
}
