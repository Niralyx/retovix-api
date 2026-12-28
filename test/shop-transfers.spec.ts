import { randomUUID } from 'node:crypto';
import { TenantDatabases } from '../src/database/tenant-databases.service';
import { Books, MoneyAccount } from '../src/modules/accounts/accounts.schemas';
import type { AccountsView } from '../src/modules/accounts/accounts.dto';
import { type BookEntry, readBook } from '../src/modules/accounts/book';
import type { MoneyTransferPageView, MoneyTransferView } from '../src/modules/money-transfers/money-transfers.dto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const dayBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** Accounts begin ten days ago with 1,000 in cash and 20,000 in the bank. */
async function movingShop() {
  const shop = await sellingShop(t);
  const { id, call, today, sessionId } = shop;
  const { accounts: [cash, bank] } = (await call('post', '/accounts/start', { startDate: dayBefore(today, 10), cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '4821', bankBalance: 20_000 }).expect(201)).body.data as AccountsView;
  const deposit = { kind: 'transfer', date: today, amount: 600, fromId: cash?.id ?? null, toId: bank?.id ?? null, sessionId: null, note: 'Slip (44)' };
  const add = (changes: object = {}, key: string = randomUUID()) => call('post', '/transfers', { ...deposit, ...changes }).set('Idempotency-Key', key);
  const saved = async (changes: object = {}) => (await add(changes).expect(201)).body.data as MoneyTransferView;
  const list = async (query = '') => (await call('get', `/transfers${query}`).expect(200)).body.data as MoneyTransferPageView;
  const balances = async () => ((await call('get', '/accounts').expect(200)).body.data as AccountsView).accounts.map(({ balance }) => balance);
  const reverse = (transfer: string) => call('post', `/transfers/${transfer}/reverse`, { reason: 'Mistake' });
  const moves = async () => (await call('get', `/register-sessions/${sessionId}`).expect(200)).body.data.moves as { type: string; amount: number; reason: string }[];
  const become = (changes: object) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: changes });
  return { ...shop, cash: cash?.id ?? '', bank: bank?.id ?? '', deposit, add, saved, list, balances, reverse, moves, become };
}

it('moves money between accounts once, and back when it is reversed', async () => {
  const { add, balances, reverse, list, call } = await movingShop();
  const key = randomUUID();
  const [one, two] = await Promise.all([add({}, key), add({}, key)]);
  expect(one.body.data).toMatchObject({ number: 'TRF-00001', kind: 'transfer', amount: 600, from: 'Cash', to: 'HDFC Bank', register: '', registerSide: null, note: 'Slip (44)', reversal: null });
  expect(two.body.data.id).toBe(one.body.data.id);
  expect(await balances()).toEqual([400, 20_600]);
  await call('post', `/transfers/${one.body.data.id}/reverse`, { reason: '' }).expect(400);
  await Promise.all([reverse(one.body.data.id).expect(200), reverse(one.body.data.id).expect(200)]);
  expect(await balances()).toEqual([1000, 20_000]);
  expect(await list()).toMatchObject({ total: 1, items: [{ reversal: { reason: 'Mistake' } }] });
});

it('takes money of the owner in and out, which is no income and no expense', async () => {
  const { id, saved, balances, list, bank, cash, reverse, today } = await movingShop();
  // The owner has no account, whatever is sent.
  expect(await saved({ kind: 'owner_in', amount: 5000, fromId: cash, toId: bank })).toMatchObject({ from: '', to: 'HDFC Bank' });
  await saved({ kind: 'owner_out', amount: 250.5, fromId: cash, toId: null, note: 'Home' });
  const mistake = await saved({ kind: 'owner_out', amount: 100, fromId: bank, toId: null, date: dayBefore(today, 3) });
  expect(await balances()).toEqual([749.5, 24_900]);
  await reverse(mistake.id).expect(200);
  expect(await list()).toMatchObject({ total: 3, ownerIn: 5000, ownerOut: 250.5 });

  let book: BookEntry[] = [];
  const db = await t.app.get(TenantDatabases).open(await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: id }) as never);
  await db.transaction(async (session) => {
    const books = await db.model(Books).findOne({}, null, { session }).orFail().lean();
    book = await readBook(db, books, await db.model(MoneyAccount).find({}, null, { session }).lean(), 'Asia/Kolkata', session);
  });
  const moved = book.filter(({ source }) => source === 'transfers');
  expect(moved).toHaveLength(4);
  expect(moved.flatMap(({ lines }) => lines).filter(({ account }) => typeof account === 'string')).toMatchObject(Array.from({ length: 4 }, () => ({ account: 'owners_money' })));
  for (const { lines } of book) expect(lines.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(0);
});

it('uses the cash of an open register, on either side', async () => {
  const { add, saved, balances, moves, reverse, call, sessionId, bank, today, cash } = await movingShop();
  expect((await call('get', '/transfers/options').expect(200)).body.data.registers).toMatchObject([{ sessionId }]);
  const fromDrawer = { fromId: null, sessionId };
  // It was opened with 500.
  expect(wrong((await add({ ...fromDrawer, amount: 501 }).expect(400)).body)).toEqual({ amount: 'There is not that much cash in the register' });
  expect(wrong((await add({ ...fromDrawer, toId: cash }).expect(400)).body).toId).toMatch(/Cash In or Cash Out/);
  const deposit = await saved({ ...fromDrawer, amount: 300, date: dayBefore(today, 2) });
  expect(deposit).toMatchObject({ date: today, from: 'Cash', registerSide: 'from' });
  const change = await saved({ fromId: bank, toId: null, sessionId, amount: 100 });
  expect(change).toMatchObject({ to: 'Cash', registerSide: 'to' });
  await saved({ kind: 'owner_in', fromId: null, toId: null, sessionId, amount: 50 });
  expect(await moves()).toMatchObject([{ type: 'out', amount: 300, reason: 'TRF-00001: To HDFC Bank' }, { type: 'in', amount: 100, reason: 'TRF-00002: From HDFC Bank' }, { type: 'in', amount: 50, reason: 'TRF-00003: From the owner' }]);
  expect(await balances()).toEqual([850, 20_200]);

  // 350 are in the drawer. After 300 went to the safe, 100 cannot go back.
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'out', amount: 300, reason: 'To the safe' }).set('Idempotency-Key', randomUUID()).expect(201);
  expect((await reverse(change.id).expect(409)).body.code).toBe('REGISTER_CASH_SHORT');
  await reverse(deposit.id).expect(200);
  expect((await moves()).at(-1)).toMatchObject({ type: 'in', amount: 300, reason: 'TRF-00001 reversed' });
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 350, note: '' }).expect(200);
  await reverse(change.id).expect(200);
  expect((await add(fromDrawer).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');
});

it('checks what is entered, and accounts respect their transfers', async () => {
  const { add, saved, call, cash, bank, today } = await movingShop();
  expect(wrong((await add({ kind: 'gift', amount: 0, fromId: 'x', date: '' }).expect(400)).body)).toMatchObject({ amount: 'Enter the amount', fromId: 'Choose an account', date: 'Choose a date' });
  expect(wrong((await add({ amount: 1.005, toId: null, date: '2999-01-01' }).expect(400)).body)).toEqual({ amount: 'Use at most 2 digits after the point', toId: 'Choose an account', date: 'This day has not come yet' });
  expect(wrong((await add({ toId: cash }).expect(400)).body)).toEqual({ toId: 'Choose another account' });
  expect(wrong((await add({ kind: 'owner_out', fromId: null }).expect(400)).body)).toEqual({ fromId: 'Choose an account' });

  const { accounts } = (await call('post', '/accounts', { name: 'Paytm', kind: 'upi', last4: '', openingBalance: 100, openedOn: dayBefore(today, 5) }).expect(201)).body.data as AccountsView;
  const paytm = accounts.find(({ name }) => name === 'Paytm')?.id ?? '';
  expect(wrong((await add({ fromId: paytm, date: dayBefore(today, 6) }).expect(400)).body).date).toMatch(/^Paytm begins on/);
  await saved({ fromId: paytm, toId: bank, amount: 90, date: dayBefore(today, 4) });
  expect((await call('delete', `/accounts/${paytm}`).expect(409)).body.code).toBe('ACCOUNT_IN_USE');
  expect(wrong((await call('put', `/accounts/${paytm}`, { name: 'Paytm', last4: '', openingBalance: 100, openedOn: today }).expect(400)).body).openedOn).toMatch(/transfers used this account/);
  await call('patch', `/accounts/${paytm}/status`, { active: false }).expect(200);
  expect(wrong((await add({ fromId: paytm }).expect(400)).body)).toEqual({ fromId: 'Choose an account' });
});

it('finds transfers, and is only for the owner and accountant with all stores', async () => {
  const { saved, list, call, cash, bank, today, become } = await movingShop();
  await saved({ date: dayBefore(today, 4) });
  await saved({ kind: 'owner_in', fromId: null, note: '' });
  const numbers = async (query: string) => (await list(query)).items.map(({ number }) => number);
  expect(await numbers('')).toEqual(['TRF-00002', 'TRF-00001']);
  expect(await numbers('?search=slip (')).toEqual(['TRF-00001']);
  expect(await numbers('?kind=owner_in')).toEqual(['TRF-00002']);
  expect(await numbers(`?accountId=${cash}`)).toEqual(['TRF-00001']);
  expect(await numbers(`?accountId=${bank}&search=TRF`)).toHaveLength(2);
  expect(await numbers(`?from=${today}`)).toEqual(['TRF-00002']);
  expect((await call('get', '/transfers/file?kind=transfer').expect(200)).body.data).toMatchObject({ total: 1, items: [{ number: 'TRF-00001' }] });
  expect((await call('get', '/export/transfers').expect(200)).body.data.rows.map((row: unknown[]) => row.slice(2, 5))).toEqual([['Cash', 'HDFC Bank', 600], ['Owner', 'HDFC Bank', 600]]);

  await become({ role: 'accountant' });
  await saved();
  await become({ branchIds: ['another'] });
  expect((await call('get', '/transfers').expect(403)).body.code).toBe('ACCOUNTS_ALL_STORES');
  await become({ role: 'manager', branchIds: null });
  await call('get', '/transfers').expect(403);
});
