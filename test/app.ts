import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { loadEnv } from '../src/common/env';
import { ensureIndexes } from '../src/platform/db/ensure-indexes';
import { JobRunner } from '../src/platform/jobs/job-runner';
import { MailService } from '../src/platform/mail/mail.service';
import type { MailMessage } from '../src/platform/mail/templates';
import { setupApp } from '../src/setup-app';

export const ORIGIN = 'http://localhost:5173';

export function testEnv(overrides: Record<string, string> = {}) {
  const uri = new URL(process.env.TEST_DB_URI ?? '');
  uri.pathname = `/test_${randomBytes(6).toString('hex')}`;
  const secret = () => randomBytes(32).toString('base64');
  return loadEnv({
    NODE_ENV: 'test', PLATFORM_DB_URI: uri.toString(), WEB_ORIGIN: ORIGIN, ADMIN_ORIGIN: 'http://localhost:5174',
    RATE_LIMIT_PER_MINUTE: '100000', JWT_USER_KEY: secret(), TOKEN_PEPPER: secret(), DATA_ENCRYPTION_KEY: secret(),
    MAIL_MODE: 'file', PLATFORM_SMTP_FROM: 'test@example.com', ...overrides,
  });
}

/** The real app and worker on their own database; only the mail server is replaced. */
export async function startApp(options: { authRateLimit?: number } = {}) {
  process.env.AUTH_RATE_LIMIT_PER_MINUTE = String(options.authRateLimit ?? 100_000);
  const env = testEnv();
  const sent: MailMessage[] = [];
  const mail = { send: jest.fn((message: MailMessage) => { sent.push(message); return Promise.resolve(); }) };
  const module = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
    providers: [JobRunner, { provide: MailService, useValue: mail }],
  }).compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] });
  setupApp(app, env);
  await app.init();
  const connection = app.get<Connection>(getConnectionToken());
  await ensureIndexes(connection);
  const runner = app.get(JobRunner);

  const post = (path: string, body: object = {}, headers: Record<string, string> = {}) =>
    request(app.getHttpServer()).post(`/v1${path}`).set('Origin', ORIGIN).set(headers).send(body);
  const get = (path: string, token?: string) =>
    request(app.getHttpServer()).get(`/v1${path}`).set(token ? { Authorization: `Bearer ${token}` } : {});
  /** Runs the waiting jobs and returns the emails they sent. */
  const emails = async () => {
    sent.length = 0;
    while (await runner.runOne());
    return [...sent];
  };
  const code = async () => {
    const message = (await emails()).at(-1);
    if (message?.template !== 'verify-email') throw new Error('No code was sent');
    return message.code;
  };
  const createUser = async (email: string, password = 'Mango-river-42') => {
    const { body } = await post('/auth/register', { firstName: 'Asha', lastName: 'K', email, password }).expect(202);
    await post('/auth/verify-email', { verificationId: body.data.verificationId, code: await code() }).expect(200);
    return { email, password };
  };
  const login = async (user: { email: string; password: string }, remember = false) => {
    const response = await post('/auth/login', { ...user, remember }).expect(200);
    return { token: response.body.data.accessToken as string, cookie: cookieOf(response), setCookie: String(response.headers['set-cookie']) };
  };
  const stop = async () => {
    await connection.dropDatabase();
    await app.close();
  };
  return { app, env, connection, mail, runner, post, get, emails, code, createUser, login, stop };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;

export const cookieOf = (response: { headers: Record<string, unknown> }) => String(response.headers['set-cookie']).split(';')[0] ?? '';
