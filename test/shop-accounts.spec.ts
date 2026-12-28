import { randomUUID } from 'node:crypto';
import { Books, MoneyAccount } from '../src/modules/accounts/accounts.schemas';
import type { AccountsView } from '../src/modules/accounts/accounts.dto';
import { type BookEntry, readBook } from '../src/modules/accounts/book';
import { TenantDatabases } from '../src/database/tenant-databases.service';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const dayBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

async function accountShop() {
  const shop = await sellingShop(t);
  const { call, today } = shop;
  const open = { startDate: today, cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '4821', bankBalance: 20_000 };
  const start = (changes: object = {}) => call('post', '/accounts/start', { ...open, ...changes });
  const view = async () => (await call('get', '/accounts').expect(200)).body.data as AccountsView;
  const named = async (name: string) => {
    const found = (await view()).accounts.find((one) => one.name === name);
    if (!found) throw new Error(`No account ${name}`);
    return found;
  };
  return { ...shop, start, view, named };
}
type Shop = Awaited<ReturnType<typeof accountShop>>;
const giveBack = ({ call, line, sessionId }: Shop, saleId: string, method: string, expectedTotal: number) =>
  call('post', `/sales/${saleId}/returns`, { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method, reference: '', expectedTotal }).set('Idempotency-Key', randomUUID()).expect(201);

it('fills the accounts from bills, returns, cancelled bills and closings, also those from before', async () => {
  const shop = await accountShop();
  const { id, call, line, pay, sessionId, today, start, view } = shop;
  expect(await view()).toEqual({ today, startDate: null, sales: null, accounts: [], total: 0 });
  await call('post', '/accounts', { name: 'Paytm', kind: 'upi', last4: '', openingBalance: 0, openedOn: today }).expect(409);

  const first = (await pay([line('SOAP', 2)], [{ method: 'cash', amount: 50 }, { method: 'upi', amount: 60 }], 91).expect(201)).body.data;
  expect((await start().expect(201)).body.data).toMatchObject({
    startDate: today, total: 21_091,
    accounts: [
      { name: 'Cash', kind: 'cash', last4: '', openedOn: today, openingBalance: 1000, moneyIn: 31, moneyOut: 0, balance: 1031, active: true, used: true },
      { name: 'HDFC Bank', kind: 'bank', last4: '4821', openingBalance: 20_000, moneyIn: 60, moneyOut: 0, balance: 20_060, used: true },
    ],
  });
  expect((await start().expect(409)).body.code).toBe('ACCOUNTS_STARTED');

  await pay([line('RICE', 1)], [{ method: 'card', amount: 90 }], 90).expect(201);
  const mistake = (await pay([line('RICE', 2)], [{ method: 'cash', amount: 180 }], 180).expect(201)).body.data;
  await call('post', `/sales/${mistake.id}/cancel`, { reason: 'Billed twice' }).expect(200);
  await giveBack(shop, first.id, 'cash', 45.5);
  // Cash that leaves the drawer is still cash of the shop.
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'out', amount: 100, reason: 'To the safe' }).set('Idempotency-Key', randomUUID()).expect(201);
  // 500 + 31 - 45.50 - 100 = 385.50 should be there.
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 380, note: '' }).expect(200);

  const { accounts, total } = await view();
  expect(accounts).toMatchObject([{ moneyIn: 31, moneyOut: 51, balance: 980 }, { moneyIn: 150, moneyOut: 0, balance: 20_150 }]);
  expect(total).toBe(21_130);

  let book: BookEntry[] = [];
  const db = await t.app.get(TenantDatabases).open(await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: id }) as never);
  await db.transaction(async (session) => {
    const books = await db.model(Books).findOne({}, null, { session }).orFail().lean();
    book = await readBook(db, books, await db.model(MoneyAccount).find({}, null, { session }).lean(), 'Asia/Kolkata', session);
  });
  expect(book.map(({ source }) => source).sort()).toEqual(['bills', 'closings', 'opening', 'opening', 'returns']);
  for (const { lines } of book) expect(lines.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(0);
});

it('keeps balances exact when bills are rounded', async () => {
  const { line, pay, start, view, call } = await accountShop();
  await call('put', '/billing-settings', { roundTotal: true }).expect(200);
  await pay([line('SOAP', 1)], [{ method: 'cash', amount: 46 }], 46).expect(201);
  await start({ cashBalance: 0 }).expect(201);
  expect((await view()).accounts[0]).toMatchObject({ moneyIn: 46, balance: 46 });
});

it('sends card and UPI to other accounts from a day on, and older days keep theirs', async () => {
  const { db, call, line, pay, today, start, view, named } = await accountShop();
  const [yesterday, before] = [dayBefore(today, 1), dayBefore(today, 5)];
  const old = (await pay([line('SOAP', 2)], [{ method: 'upi', amount: 91 }], 91).expect(201)).body.data;
  const tenant = await db();
  const moment = new Date(Date.now() - 86_400_000);
  await tenant.collection<{ _id: string }>('sales').updateOne({ _id: old.id }, { $set: { soldAt: moment, date: yesterday } });
  await tenant.collection<{ saleId: string }>('payments').updateOne({ saleId: old.id }, { $set: { receivedAt: moment } });
  await pay([line('RICE', 1)], [{ method: 'upi', amount: 90 }], 90).expect(201);

  await start({ startDate: before }).expect(201);
  const add = (changes: object = {}) => call('post', '/accounts', { name: 'Paytm', kind: 'upi', last4: '', openingBalance: 5, openedOn: yesterday, ...changes });
  expect(wrong((await add({ name: 'hdfc bank', openedOn: dayBefore(before, 1), openingBalance: 1.005 }).expect(400)).body)).toEqual({
    name: 'Another account has this name', openedOn: 'This is before the start date of your accounts', openingBalance: 'Use at most 2 digits after the point',
  });
  expect(wrong((await add({ kind: 'cash', openingBalance: -1 }).expect(400)).body)).toEqual({ openingBalance: 'Cash cannot be less than 0' });
  await add().expect(201);
  const [cash, bank, paytm] = [await named('Cash'), await named('HDFC Bank'), await named('Paytm')];
  const sales = (from: string, changes: object = {}) => call('put', '/accounts/sales', { from, cash: cash.id, upi: paytm.id, card: bank.id, ...changes });
  expect(wrong((await sales(before, { cash: bank.id, card: cash.id }).expect(400)).body)).toEqual({ cash: 'Choose a cash account', upi: `This account begins later, on ${yesterday}`, card: 'Choose an account that is not cash' });
  await sales(dayBefore(before, 1)).expect(400);

  expect((await sales(today).expect(200)).body.data.sales).toEqual({ from: today, cash: cash.id, upi: paytm.id, card: bank.id });
  expect((await view()).accounts).toMatchObject([{ name: 'Cash' }, { name: 'HDFC Bank', moneyIn: 91 }, { name: 'Paytm', moneyIn: 90, balance: 95 }]);
  // The same choice, one day earlier.
  await sales(yesterday).expect(200);
  expect((await view()).accounts).toMatchObject([{ name: 'Cash' }, { name: 'HDFC Bank', moneyIn: 0 }, { name: 'Paytm', moneyIn: 181 }]);

  // Later than the change is not possible; the accounts of the first day move with it.
  expect(wrong((await call('put', '/accounts/start-date', { startDate: today }).expect(400)).body).startDate).toMatch(/other accounts before this day/);
  const moved = (await call('put', '/accounts/start-date', { startDate: dayBefore(before, 3) }).expect(200)).body.data as AccountsView;
  expect(moved.accounts.map(({ openedOn }) => openedOn)).toEqual([dayBefore(before, 3), dayBefore(before, 3), yesterday]);
  expect(wrong((await call('put', `/accounts/${paytm.id}`, { name: 'Paytm', last4: '', openingBalance: 5, openedOn: today }).expect(400)).body)).toEqual({ openedOn: 'Bills went to this account before this day' });

  expect((await call('patch', `/accounts/${paytm.id}/status`, { active: false }).expect(409)).body.code).toBe('ACCOUNT_GETS_SALES');
  expect((await call('delete', `/accounts/${paytm.id}`).expect(409)).body.code).toBe('ACCOUNT_IN_USE');
  await sales(today, { upi: bank.id }).expect(200);
  await call('patch', `/accounts/${paytm.id}/status`, { active: false }).expect(200);
  expect(wrong((await sales(today).expect(400)).body)).toEqual({ upi: 'Choose an account' });
  expect(await named('Paytm')).toMatchObject({ active: false, moneyIn: 91 });
  await add({ name: 'Old card machine', kind: 'card' }).expect(201);
  await call('delete', `/accounts/${(await named('Old card machine')).id}`).expect(200);
  expect((await view()).accounts).toHaveLength(3);
});

it('starts only once when two people do it at the same moment, and checks what they enter', async () => {
  const { start, today, view } = await accountShop();
  expect(wrong((await start({ startDate: '2999-01-01', bankName: 'cash', bankLast4: '48', cashBalance: -1 }).expect(400)).body)).toMatchObject({ bankLast4: 'Enter the last 4 digits', cashBalance: 'Cash cannot be less than 0' });
  expect(wrong((await start({ startDate: '2999-01-01', bankName: 'cash' }).expect(400)).body)).toEqual({ startDate: 'This day has not come yet', bankName: 'Enter the name of the bank' });
  const answers = await Promise.all([start(), start()]);
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(await view()).toMatchObject({ startDate: today, accounts: [{ name: 'Cash' }, { name: 'HDFC Bank' }] });
});

it('is for the owner and the accountant, and only with all stores', async () => {
  const { id, call, start } = await accountShop();
  await start().expect(201);
  const become = (changes: object) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: changes });
  for (const role of ['manager', 'cashier', 'inventory']) {
    await become({ role });
    await call('get', '/accounts').expect(403);
  }
  await become({ role: 'accountant' });
  await call('get', '/accounts').expect(200);
  await become({ branchIds: ['another'] });
  expect((await call('get', '/accounts').expect(403)).body.code).toBe('ACCOUNTS_ALL_STORES');
});
