import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadEnv } from '../src/config/env';
import { HeartbeatService } from '../src/modules/alerts/heartbeat.service';
import { JobsService } from '../src/modules/jobs/jobs.service';
import { ENV, type Env } from '../src/config/env';
import { startApp, type TestApp } from './app';

let t: TestApp;
let env: Env;
beforeAll(async () => {
  t = await startApp();
  env = t.app.get<Env>(ENV);
  env.alertEmail = 'team@example.com';
});
afterAll(() => t.stop());
const jobs = () => t.connection.collection('jobs');
beforeEach(async () => { await jobs().deleteMany({}); });
const email = { type: 'email', payload: { template: 'verify-email', to: 'a@b.co', name: 'A', code: '123456' } };

it('writes one email for many server errors, without private details', async () => {
  const add = jest.spyOn(t.app.get(JobsService), 'add');
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    add.mockRejectedValueOnce(new TypeError('secret of a customer'));
    const answer = await t.post('/organization/auth/forgot-password', { email: 'x@example.com' }).expect(500);
    ids.push((answer.body as { meta: { requestId: string } }).meta.requestId);
  }
  add.mockRestore();
  const sent = await t.emails();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: 'team@example.com', subject: 'Retovix: the server had an error' });
  expect(sent[0]?.text).toContain('TypeError at POST /v1/organization/auth/forgot-password');
  expect(sent[0]?.text).toContain(ids[0]);
  expect(sent[0]?.text).not.toContain('secret');
});

it('calls the outside address only while background work is healthy', async () => {
  let calls = 0;
  const outside = createServer((_request, response) => { calls++; response.end(); });
  await new Promise<void>((resolve) => { outside.listen(0, '127.0.0.1', resolve); });
  env.heartbeatUrl = `http://127.0.0.1:${(outside.address() as AddressInfo).port}/`;
  const heartbeat = t.app.get(HeartbeatService);
  const service = t.app.get(JobsService);
  expect(await heartbeat.beat()).toBe(true);

  await service.add(email);
  expect(await heartbeat.beat()).toBe(true);
  await jobs().updateOne({}, { $set: { runAt: new Date(Date.now() - 11 * 60_000) } });
  expect(await heartbeat.beat()).toBe(false);

  await jobs().updateOne({}, { $set: { type: 'prepare', status: 'failed' } });
  expect(await service.problems()).toEqual(['a job failed for good']);

  // One wrong address is not our problem; three without a success are.
  await jobs().deleteMany({});
  for (let i = 0; i < 3; i++) {
    expect(await service.problems()).toEqual([]);
    await service.add(email);
    await jobs().updateMany({}, { $set: { lastError: 'Error 535' } });
  }
  expect(await service.problems()).toEqual(['no email gets through']);
  await service.add(email);
  await jobs().updateOne({ lastError: null }, { $set: { status: 'done' } });
  expect(await service.problems()).toEqual([]);
  expect(calls).toBe(2);
  outside.close();
  env.heartbeatUrl = '';
});

it('does not start in production without an address for alerts', () => {
  expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow('ALERT_EMAIL is missing');
  expect(() => loadEnv({ HEARTBEAT_URL: 'nonsense' })).toThrow('HEARTBEAT_URL must be a web address');
});
