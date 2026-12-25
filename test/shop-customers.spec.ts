import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const meena = { name: 'Meena Stores', phone: '+919840112233', taxNumber: '33AABCM1429B1ZS', address: '12 Bazaar Street, Madurai' };
const unnamed = { phone: '', taxNumber: '', address: '' };

async function shop() {
  const all = await sellingShop(t);
  const { call } = all;
  const add = (changes: object = {}) => call('post', '/customers', { ...meena, ...changes });
  const find = async (search = '') => (await call('get', `/customers?search=${encodeURIComponent(search)}`).expect(200)).body.data.items.map(({ name }: { name: string }) => name) as string[];
  return { ...all, add, find };
}

it('adds, finds, changes and deletes customers', async () => {
  const { call, add, find } = await shop();
  const { data } = (await add({ phone: '+91 98401-12233', taxNumber: '33aabcm1429b1zs' }).expect(201)).body;
  expect(data).toEqual({ id: data.id, ...meena, bills: 0, spent: 0, lastBillAt: null });
  await add({ ...unnamed, name: 'arun' }).expect(201);
  await add({ ...unnamed, name: 'Zoya' }).expect(201);
  expect(await find()).toEqual(['arun', 'Meena Stores', 'Zoya']);
  expect([await find('meena'), await find('98401 122'), await find('AABCM'), await find('(')]).toEqual([['Meena Stores'], ['Meena Stores'], ['Meena Stores'], []]);

  expect(wrong((await add({ name: ' ', phone: '12' }).expect(400)).body)).toEqual({ name: 'Enter the name', phone: 'Enter a valid phone number' });
  expect(wrong((await add({ phone: '', taxNumber: '33ABC' }).expect(400)).body)).toEqual({ taxNumber: 'Enter a valid 15 digit GSTIN number' });
  expect(wrong((await add({ name: 'Other' }).expect(400)).body)).toEqual({ phone: 'Meena Stores has this number already' });
  const both = await Promise.all([add({ phone: '+919840112244' }), add({ phone: '+919840112244' })]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 400]);

  expect((await call('put', `/customers/${data.id}`, { ...meena, name: 'Meena & Sons' }).expect(200)).body.data).toMatchObject({ name: 'Meena & Sons', phone: meena.phone });
  expect(wrong((await call('put', `/customers/${data.id}`, { ...meena, phone: '+919840112244' }).expect(400)).body)).toEqual({ phone: 'Meena Stores has this number already' });
  await call('put', '/customers/x', { ...unnamed, name: 'X' }).expect(404);
  await call('delete', `/customers/${data.id}`).expect(200);
  await call('delete', `/customers/${data.id}`).expect(404);
  await call('get', `/customers/${data.id}`).expect(404);
});

it('bills to a customer, and keeps the bill as it was', async () => {
  const { call, add, line, pay, sessionId } = await shop();
  const { id } = (await add().expect(201)).body.data;
  const sell = async (customerId: string | null) => (await pay([line('SOAP', 2)], [{ method: 'cash', amount: 91 }], 91, { customerId }).expect(201)).body.data;
  const [first, second] = [await sell(id), await sell(id)];
  const walkIn = await sell(null);
  expect(first.customer).toEqual(meena);
  expect(walkIn.customer).toBeNull();
  const note = (await call('post', `/sales/${first.id}/returns`, { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method: 'cash', reference: '', expectedTotal: 45.5 }).set('Idempotency-Key', randomUUID()).expect(201)).body.data;
  expect(note.customer).toEqual(meena);
  await call('post', `/sales/${second.id}/cancel`, { reason: 'Billed twice' }).expect(200);
  // 91.00 − 45.50; the cancelled one does not count.
  expect((await call('get', `/customers/${id}`)).body.data).toMatchObject({ bills: 1, spent: 45.5, lastBillAt: first.soldAt });

  const bills = async (query: string) => (await call('get', `/sales?${query}`).expect(200)).body.data.items.map(({ number }: { number: string }) => number);
  expect(await bills(`customerId=${id}`)).toEqual([second.number, first.number]);
  expect(await bills('search=meena')).toEqual([second.number, first.number]);
  expect(await bills('search=9840112233')).toEqual([second.number, first.number]);
  expect(await bills('search=00003')).toEqual([walkIn.number]);

  await call('put', `/customers/${id}`, { ...meena, name: 'New Name' }).expect(200);
  await call('delete', `/customers/${id}`).expect(200);
  expect((await call('get', `/sales/${first.id}`)).body.data.customer).toEqual(meena);
  expect((await call('get', '/sales')).body.data.items.map(({ customer }: { customer: string }) => customer)).toEqual(['', 'Meena Stores', 'Meena Stores']);
  expect(wrong((await pay([line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5, { customerId: id }).expect(400)).body)).toEqual({ customerId: 'This customer was deleted. Choose another one' });
});

it('never hides another customer behind the same bill, and keeps the customer of a held one', async () => {
  const { call, add, line, pay, sessionId } = await shop();
  const { id } = (await add().expect(201)).body.data;
  const key = randomUUID();
  const soap = (customerId: string | null) => pay([line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5, { key, customerId });
  await soap(id).expect(201);
  await soap(id).expect(201);
  expect((await soap(null).expect(409)).body.code).toBe('SALE_ALREADY_SAVED');

  const hold = async () => (await call('post', '/pos/held', { sessionId, lines: [line('SOAP', 1)], discount: null, name: '', customerId: id }).set('Idempotency-Key', randomUUID()).expect(201)).body.data.id as string;
  const resume = async (held: string) => (await call('post', `/pos/held/${held}/resume`).set('Idempotency-Key', randomUUID()).expect(200)).body.data.customer;
  const [one, two] = [await hold(), await hold()];
  expect(await resume(one)).toEqual({ id, name: meena.name, phone: meena.phone });
  await call('delete', `/customers/${id}`).expect(200);
  expect(await resume(two)).toBeNull();
});

it('never mixes up shops', async () => {
  const [mine, other] = [await shop(), await shop()];
  const { id } = (await mine.add().expect(201)).body.data;
  await other.call('get', `/customers/${id}`).expect(404);
  await other.call('put', `/customers/${id}`, meena).expect(404);
  await other.call('delete', `/customers/${id}`).expect(404);
  await other.pay([other.line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5, { customerId: id }).expect(400);
  await other.add().expect(201);
});
