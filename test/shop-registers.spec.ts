import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { openShop } from './shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

async function shop() {
  const { call } = await openShop(t);
  const branchId = (await call('get', '/registers').expect(200)).body.data.branches[0].id as string;
  const counter = (n: number, changes: object = {}) => ({ name: `Counter ${n}`, code: `C${n}`, branchId, active: true, ...changes });
  const add = async (n: number) => (await call('post', '/registers', counter(n)).expect(201)).body.data.registers.at(-1).id as string;
  const open = (id: string, openingCash: unknown = 500) => call('post', `/registers/${id}/open`, { openingCash });
  const cash = (id: string, type: string, amount: number, key: string = randomUUID()) => call('post', `/register-sessions/${id}/cash`, { type, amount, reason: 'Change' }).set('Idempotency-Key', key);
  return { call, counter, add, open, cash };
}
const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));

it('adds, changes and deletes registers, and finishes the setup step', async () => {
  const { call, counter, add } = await shop();
  const { body } = await call('post', '/registers', counter(1, { code: ' c1 ' })).expect(201);
  expect(body.data.registers).toMatchObject([{ name: 'Counter 1', code: 'C1', branch: 'Main Branch', active: true, used: false, session: null }]);
  expect((await call('get', '/onboarding')).body.data.completedSteps).toEqual([6]);
  const second = await add(2);
  expect(wrong((await call('put', `/registers/${second}`, counter(1, { name: 'counter 1' })).expect(400)).body)).toEqual({ name: 'Another register of this store has this name', code: 'Another register of this store has this code' });
  expect(wrong((await call('post', '/registers', { name: ' ', code: 'A-1', branchId: 'x', active: true }).expect(400)).body)).toEqual({ name: 'Enter the register name', code: 'Use 1 to 6 letters or numbers', branchId: 'Select a store' });
  expect(wrong((await call('post', '/registers', counter(3, { branchId: randomUUID() })).expect(400)).body)).toEqual({ branchId: 'Select a store' });
  expect((await call('put', `/registers/${second}`, counter(2, { name: 'Express', active: false })).expect(200)).body.data.registers[1]).toMatchObject({ name: 'Express', active: false });
  expect((await call('delete', `/registers/${second}`).expect(200)).body.data.registers).toHaveLength(1);
  await call('delete', `/registers/${second}`).expect(404);
  const both = await Promise.all([call('post', '/registers', counter(4)), call('post', '/registers', counter(4, { name: 'Other' }))]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 400]);
});

it('opens once, counts before it tells what is expected, and closes with the difference', async () => {
  const { call, counter, add, open, cash } = await shop();
  const id = await add(1);
  const answers = await Promise.all([open(id), open(id)]);
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(answers.find(({ status }) => status === 409)?.body.code).toBe('REGISTER_ALREADY_OPEN');
  const session = answers.find(({ status }) => status === 201)?.body.data;
  expect(session).toMatchObject({ register: 'Counter 1', branch: 'Main Branch', status: 'open', openingCash: 500, openedBy: 'Asha K', expectedCash: null, countedCash: null, difference: null, moves: [] });

  const key = randomUUID();
  await Promise.all([cash(session.id, 'in', 100.5, key).expect(201), cash(session.id, 'in', 100.5, key).expect(201)]);
  expect((await cash(session.id, 'out', 50).expect(201)).body.data).toMatchObject({ expectedCash: null, moves: [{ type: 'in', amount: 100.5, reason: 'Change', by: 'Asha K' }, { type: 'out', amount: 50 }] });
  expect(wrong((await cash(session.id, 'out', 551).expect(400)).body)).toEqual({ amount: 'There is not that much cash in the register' });
  expect(wrong((await cash(session.id, 'in', 0).expect(400)).body)).toEqual({ amount: 'Enter the amount' });
  expect(wrong((await cash(session.id, 'in', 1.005).expect(400)).body)).toEqual({ amount: 'Use at most 2 digits after the point' });

  expect(wrong((await call('put', `/registers/${id}`, counter(1, { active: false })).expect(400)).body)).toEqual({ active: 'Close this register first' });
  expect((await call('delete', `/registers/${id}`).expect(409)).body.code).toBe('REGISTER_IN_USE');
  expect((await call('get', '/registers')).body.data.registers[0]).toMatchObject({ used: true, session: { id: session.id, openedBy: 'Asha K' } });

  const close = (countedCash: unknown) => call('post', `/register-sessions/${session.id}/close`, { countedCash, note: 'Coins missing' });
  expect(wrong((await close(null).expect(400)).body)).toEqual({ countedCash: 'Enter the counted cash' });
  expect((await close(540).expect(200)).body.data).toMatchObject({ status: 'closed', expectedCash: 550.5, countedCash: 540, difference: -10.5, closedBy: 'Asha K', note: 'Coins missing' });
  expect((await close(550.5).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');
  expect((await cash(session.id, 'in', 1).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');

  await call('put', `/registers/${id}`, counter(1, { active: false })).expect(200);
  expect((await open(id).expect(409)).body.code).toBe('REGISTER_INACTIVE');
  await call('put', `/registers/${id}`, counter(1)).expect(200);
  await open(id, 0).expect(201);
  expect((await call('get', '/register-sessions').expect(200)).body.data).toMatchObject({ total: 2, items: [{ status: 'open', openingCash: 0 }, { status: 'closed', difference: -10.5 }] });
  expect((await call('get', `/register-sessions?status=closed&registerId=${id}`).expect(200)).body.data).toMatchObject({ total: 1, items: [{ id: session.id }] });
});

it('never mixes up shops', async () => {
  const [mine, other] = [await shop(), await shop()];
  const id = await mine.add(1);
  const session = (await mine.open(id).expect(201)).body.data.id as string;
  await other.open(id).expect(404);
  await other.call('delete', `/registers/${id}`).expect(404);
  await other.call('get', `/register-sessions/${session}`).expect(404);
  await other.cash(session, 'out', 1).expect(404);
  await other.call('post', `/register-sessions/${session}/close`, { countedCash: 0, note: '' }).expect(404);
});
