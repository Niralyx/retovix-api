import request from 'supertest';
import { RETRY_DELAYS, JobsService } from '../src/modules/jobs/jobs.service';
import { startApp, type TestApp } from './app';

let t: TestApp;
beforeAll(async () => { t = await startApp({ authRateLimit: 3 }); });
afterAll(() => t.stop());
const jobs = () => t.connection.collection('jobs');
beforeEach(async () => { await jobs().deleteMany({}); });

const email = { type: 'email', payload: { template: 'verify-email', to: 'a@b.co', name: 'A', code: '123456' } };

it('health works without sign-in; everything else needs it', async () => {
  const http = t.app.getHttpServer();
  await request(http).get('/health/live').expect(200);
  await request(http).get('/health/ready').expect(200);
  for (const path of ['/organization/account', '/organization/auth/sessions', '/organization/auth/login-history']) await t.get(path).expect(401);
  const missing = await request(http).get('/v1/nothing').expect(404);
  expect(missing.body.code).toBe('NOT_FOUND');
});

it('limits attempts per minute', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) statuses.push((await t.post('/organization/auth/forgot-password', { email: 'x@example.com' })).status);
  expect(statuses).toEqual([202, 202, 202, 429]);
});

it('stores job details encrypted and removes them when done', async () => {
  await t.app.get(JobsService).add(email);
  expect(JSON.stringify(await jobs().findOne())).not.toContain('123456');
  const [sent] = await t.emails();
  expect(sent).toMatchObject({ from: 'test@example.com', to: 'a@b.co' });
  expect(sent?.text).toContain('123456');
  const done = await jobs().findOne();
  expect(done).toMatchObject({ status: 'done', attempts: 1 });
  expect(done).not.toHaveProperty('payload');
});

it('two workers never take the same job', async () => {
  const service = t.app.get(JobsService);
  await service.add(email);
  const claimed = await Promise.all([1, 2, 3, 4].map(() => service.claim()));
  expect(claimed.filter(Boolean)).toHaveLength(1);
});

it('takes over the job of a stopped worker, which can then not change it', async () => {
  const service = t.app.get(JobsService);
  await service.add(email);
  const old = await service.claim();
  await jobs().updateOne({}, { $set: { leaseUntil: new Date(0) } });
  const taken = await service.claim();
  expect(taken?._id).toEqual(old?._id);
  if (old) await service.done(old);
  expect(await jobs().findOne()).toMatchObject({ status: 'running' });
});

it('retries later, then gives up', async () => {
  t.smtp.send.mockRejectedValue(new Error('secret server answer'));
  await t.app.get(JobsService).add(email);
  for (let i = 0; i <= RETRY_DELAYS.length; i++) {
    expect(await t.runner.runOne()).toBe(true);
    const job = await jobs().findOne();
    expect(job?.lastError).toBe('Error');
    expect(job?.status).toBe(i < RETRY_DELAYS.length ? 'queued' : 'failed');
    await jobs().updateOne({}, { $set: { runAt: new Date(0) } });
  }
  expect(await t.runner.runOne()).toBe(false);
  t.smtp.send.mockResolvedValue(undefined);
});

it('does not send an email that is too late', async () => {
  t.smtp.send.mockClear();
  await t.app.get(JobsService).add({ ...email, giveUpAt: new Date(Date.now() - 1000) });
  await t.runner.runOne();
  expect(t.smtp.send).not.toHaveBeenCalled();
  expect(await jobs().findOne()).toMatchObject({ status: 'failed' });
});
