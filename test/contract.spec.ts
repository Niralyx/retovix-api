import request from 'supertest';
import { apiDocument } from '../src/setup-app';
import { signup, startApp, type TestApp } from './app';

interface Operation {
  summary?: string;
  tags?: string[];
  security?: unknown[];
  responses: Record<string, { content?: { 'application/json'?: { schema: { $ref?: string; allOf?: { $ref?: string }[] }; examples?: object } } }>;
}

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const operations = () =>
  Object.entries(apiDocument(t.app).paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, Operation>).map(([method, operation]) => ({ name: `${method.toUpperCase()} ${path}`, method, path, operation })));

it('Swagger describes every endpoint with summary, group, success and error answers', () => {
  const all = operations();
  expect(all.length).toBeGreaterThanOrEqual(26);
  for (const { name, operation } of all) {
    const missing: string[] = [];
    if (!operation.summary) missing.push('summary');
    if (!operation.tags?.length) missing.push('tag');
    const success = Object.entries(operation.responses).filter(([status]) => status.startsWith('2'));
    if (success.length !== 1 || !success[0]?.[1].content?.['application/json']?.schema.allOf?.some((s) => s.$ref?.endsWith('/SuccessResponse'))) missing.push('success answer');
    const errors = Object.entries(operation.responses).filter(([status]) => !status.startsWith('2'));
    if (!errors.length || errors.some(([, r]) => !r.content?.['application/json']?.schema.$ref?.endsWith('/ErrorResponse') || !r.content['application/json'].examples)) missing.push('error answers');
    expect({ name, missing }).toEqual({ name, missing: [] });
  }
});

it('every shop endpoint says who may use it', () => {
  const open = operations().filter(({ path, operation }) => path.includes('/tenant/') && !JSON.stringify(operation.responses).includes('NO_BUSINESS_OPEN'));
  expect(open.map(({ name }) => name)).toEqual([]);
});

it('every endpoint marked as protected in Swagger refuses a request without a token', async () => {
  const closed = operations().filter(({ operation }) => JSON.stringify(operation.security ?? []).includes('bearer'));
  expect(closed.length).toBeGreaterThanOrEqual(10);
  for (const { name, method, path } of closed) {
    const answer = await request(t.app.getHttpServer())[method as 'get'](path.replace(/\{\w+\}/, 'x'));
    expect({ name, status: answer.status, code: answer.body.code }).toEqual({ name, status: 401, code: 'UNAUTHENTICATED' });
  }
});

it('success and errors have one shape, whatever caused them', async () => {
  const meta = { requestId: expect.any(String), timestamp: expect.stringMatching(/^\d{4}-.*Z$/) };
  const ok = await t.get('/organization/business-types').expect(200);
  expect(ok.body).toEqual({ success: true, message: 'Business types loaded.', data: expect.any(Array), meta });

  const http = t.app.getHttpServer();
  const failures = await Promise.all([
    t.post('/organization/auth/signup', {}), // validation
    t.post('/organization/auth/signup', signup({ password: 'short' })), // our own rule
    t.get('/organization/account'), // guard
    t.post('/organization/auth/login', { email: 'a@b.co', password: 'x' }, { Origin: 'https://evil.example' }), // origin
    request(http).get('/v1/nothing'), // unknown address
    request(http).post('/v1/organization/auth/login').set('Content-Type', 'application/json').send('{'), // broken JSON
    request(http).post('/v1/organization/auth/login').send({ email: 'x'.repeat(200_000) }), // too large
  ]);
  expect(failures.map((f) => f.status)).toEqual([400, 400, 401, 403, 404, 400, 413]);
  for (const { body, headers } of failures) {
    expect(body).toEqual({ success: false, message: expect.any(String), code: expect.any(String), errors: expect.any(Array), meta });
    expect(body.meta.requestId).toBe(headers['x-request-id']);
  }
});

it('the public site may call it from its own address', async () => {
  const answer = await t.post('/organization/auth/login', { email: 'a@b.co', password: 'x' }, { Origin: 'http://localhost:3600' });
  expect(answer.status).toBe(401);
  expect(answer.headers['access-control-allow-origin']).toBe('http://localhost:3600');
  expect(answer.headers['access-control-allow-credentials']).toBe('true');
});
