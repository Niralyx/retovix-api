/** Also the shape of the SMTP settings of a tenant. */
export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  pass: string;
  /** Refuse to send without encryption. */
  requireTls: boolean;
}

export interface Env {
  production: boolean;
  port: number;
  dbUri: string;
  webOrigin: string;
  siteOrigin: string;
  /** Pages that may use the refresh cookie of shop users. */
  shopOrigins: string[];
  /** Pages that may use the refresh cookie of the owner console. */
  adminOrigins: string[];
  trustProxy: number;
  rateLimit: number;
  authRateLimit: number;
  jwtUserKey: string;
  jwtAdminKey: string;
  tokenPepper: string;
  encryptionKey: Buffer;
  mail: { mode: 'file' | 'smtp'; smtp: SmtpSettings; from: string };
  /** Our team, for server errors. Empty: nobody is told. */
  alertEmail: string;
  /** The worker calls it every minute while all is well. Empty: no calls. */
  heartbeatUrl: string;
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

  const port = whole('PORT', 3000);
  const webOrigin = origin('WEB_ORIGIN');
  const siteOrigin = origin('SITE_ORIGIN');
  const adminOrigin = origin('ADMIN_ORIGIN');
  const local = production ? [] : [`http://localhost:${port}`];
  const smtpPort = whole('PLATFORM_SMTP_PORT', 587);
  const smtpHost = text('PLATFORM_SMTP_HOST', mode === 'file' ? 'unused' : undefined);

  const heartbeatUrl = source.HEARTBEAT_URL ?? '';
  if (heartbeatUrl && !URL.canParse(heartbeatUrl)) problems.push('HEARTBEAT_URL must be a web address');

  const env: Env = {
    production,
    port,
    dbUri: text('PLATFORM_DB_URI'),
    webOrigin,
    siteOrigin,
    // The API itself, so that signing in works from the Swagger page.
    shopOrigins: [webOrigin, siteOrigin, ...local],
    adminOrigins: [adminOrigin, ...local],
    trustProxy: whole('TRUST_PROXY', 0),
    rateLimit: whole('RATE_LIMIT_PER_MINUTE', 120),
    authRateLimit: whole('AUTH_RATE_LIMIT_PER_MINUTE', 10),
    jwtUserKey: secret('JWT_USER_KEY'),
    jwtAdminKey: secret('JWT_ADMIN_KEY'),
    tokenPepper: secret('TOKEN_PEPPER'),
    encryptionKey: Buffer.from(secret('DATA_ENCRYPTION_KEY'), 'base64'),
    mail: {
      mode: mode === 'file' ? 'file' : 'smtp',
      smtp: {
        host: smtpHost,
        port: smtpPort,
        user: text('PLATFORM_SMTP_USER', production ? undefined : ' ').trim(),
        pass: text('PLATFORM_SMTP_PASS', production ? undefined : ' ').trim(),
        // Local mail catchers such as Mailpit have no encryption.
        requireTls: !['127.0.0.1', 'localhost'].includes(smtpHost),
      },
      from: text('PLATFORM_SMTP_FROM'),
    },
    alertEmail: text('ALERT_EMAIL', production ? undefined : ' ').trim(),
    heartbeatUrl,
  };
  if (env.encryptionKey.length !== 32 && source.DATA_ENCRYPTION_KEY) problems.push('DATA_ENCRYPTION_KEY must be exactly 32 bytes');
  if (env.jwtAdminKey && env.jwtAdminKey === env.jwtUserKey) problems.push('JWT_ADMIN_KEY must not be the same as JWT_USER_KEY');
  if (problems.length) throw new Error(`Invalid settings:\n- ${[...new Set(problems)].join('\n- ')}`);
  return env;
}
