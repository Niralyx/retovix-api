import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { TestApp } from './app';

let count = 0;

/** A new open shop with its owner, and everything a test needs to use it. */
export async function openShop(t: TestApp, changes: Record<string, unknown> = {}) {
  const { token } = await t.createUser(`shop${++count}@example.com`);
  const auth = (value: string) => ({ Authorization: `Bearer ${value}` });
  const { body } = await t.post('/organizations', {
    vertical: 'retail', businessName: 'Siva Mart', phone: '+919840112233', businessType: 'grocery', country: 'IN', state: 'Tamil Nadu',
    timezone: 'Asia/Kolkata', currency: 'INR', inventoryStartDate: '2026-04-01', ...changes,
  }, { ...auth(token), 'Idempotency-Key': randomUUID() }).expect(202);
  await t.emails();
  const id = body.data.tenantId as string;
  const opened = (await t.post('/organization/auth/select-tenant', { tenantId: id }, auth(token)).expect(200)).body.data.accessToken as string;
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, data?: object) => request(t.app.getHttpServer())[method](`/v1/tenant${path}`).set(auth(opened)).send(data);
  const form = (path: string) => request(t.app.getHttpServer()).post(`/v1/tenant${path}`).set(auth(opened));
  const db = async () => t.connection.useDb((await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: id }))?.dbName ?? '');
  return { id, token, call, form, db };
}
