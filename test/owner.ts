import request from 'supertest';
import { totpCode, totpStep } from '../src/common/utils/totp';
import { AdminAccountsService } from '../src/modules/admin/auth/admin-accounts.service';
import { cookieOf, type TestApp } from './app';

export const ADMIN_ORIGIN = 'http://localhost:5174';
export const OWNER = { email: 'boss@retovix.example', password: 'Harbor-lamp-93' };

/** Signs someone of our team in, with the authenticator app. */
export async function owner(t: TestApp, { email, password } = OWNER, name = 'Nila R') {
  await t.app.get(AdminAccountsService, { strict: false }).save(email, name, password);
  const post = (path: string, body: object = {}, headers: Record<string, string> = {}) => t.post(`/admin/auth${path}`, body, { Origin: ADMIN_ORIGIN, ...headers });
  const first = (await post('/login', { email, password }).expect(200)).body.data as { loginToken: string; setup: { secret: string; uri: string } };
  const { secret } = first.setup;
  const answer = await post('/verify-2fa', { loginToken: first.loginToken, code: totpCode(secret) }).expect(200);
  const token = answer.body.data.accessToken as string;
  const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, data?: object) => request(t.app.getHttpServer())[method](`/v1/admin${path}`).set({ Authorization: `Bearer ${token}` }).send(data);
  /** Codes work once, so later ones come from the next half minute. */
  const nextCode = () => totpCode(secret, totpStep() + 1);
  return { post, call, token, secret, uri: first.setup.uri, cookie: cookieOf(answer), setCookie: String(answer.headers['set-cookie']), nextCode };
}
