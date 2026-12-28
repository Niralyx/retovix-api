import { randomUUID } from 'node:crypto';
import { TenantDatabases } from '../src/database/tenant-databases.service';
import { Books, MoneyAccount } from '../src/modules/accounts/accounts.schemas';
import type { AccountsView } from '../src/modules/accounts/accounts.dto';
import { type BookEntry, readBook } from '../src/modules/accounts/book';
import type { MoneyCategoryView, MoneyRecordOptionsView, MoneyRecordView } from '../src/modules/money-records/money-records.dto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

/** Accounts begin today with 1,000 in cash and 20,000 in the bank. */
async function earningShop() {
  const shop = await sellingShop(t);
  const { id, call, today, sessionId } = shop;
  await call('post', '/accounts/start', { startDate: today, cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '4821', bankBalance: 20_000 }).expect(201);
  const optionsOf = async (path: string) => (await call('get', `${path}/options`).expect(200)).body.data as MoneyRecordOptionsView;
  const options = await optionsOf('/income');
  const category = (name: string) => options.categories.find((one) => one.name === name)?.id ?? '';
  const interest = { name: 'Interest', categoryId: category('Interest'), date: today, amount: 750.5, branchId: options.stores[0]?.id ?? '', accountId: options.accounts.find(({ name }) => name === 'HDFC Bank')?.id ?? null, sessionId: null, note: '' };
  const add = (changes: object = {}) => call('post', '/income', { ...interest, ...changes }).set('Idempotency-Key', randomUUID());
  const saved = async (changes: object = {}) => (await add(changes).expect(201)).body.data as MoneyRecordView;
  const accounts = async () => ((await call('get', '/accounts').expect(200)).body.data as AccountsView).accounts;
  const become = (role: string) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: { role } });
  const moves = async () => (await call('get', `/register-sessions/${sessionId}`).expect(200)).body.data.moves as { type: string; amount: number; reason: string }[];
  return { ...shop, options, optionsOf, category, interest, add, saved, accounts, become, moves };
}

it('raises its account when approved, goes back when reversed, and has its own numbers', async () => {
  const { id: tenantId, call, saved, accounts, become, interest, optionsOf } = await earningShop();
  await become('manager');
  const { id, number, status } = await saved();
  expect([number, status]).toEqual(['INC-00001', 'pending']);
  await call('post', `/income/${id}/approve`).expect(403);
  expect((await call('put', `/income/${id}`, { ...interest, amount: 800 }).expect(200)).body.data.amount).toBe(800);
  await become('accountant');
  await call('post', `/income/${id}/approve`).expect(200);
  expect((await accounts())[1]).toMatchObject({ moneyIn: 800, moneyOut: 0, balance: 20_800 });

  // An expense is another list, and neither opens under the address of the other.
  const rent = (await optionsOf('/expenses')).categories.find(({ name }) => name === 'Rent')?.id;
  const expense = (await call('post', '/expenses', { ...interest, categoryId: rent, amount: 300 }).set('Idempotency-Key', randomUUID()).expect(201)).body.data;
  expect(expense.number).toBe('EXP-00001');
  await call('post', '/income', { ...interest, categoryId: rent }).set('Idempotency-Key', randomUUID()).expect(400);
  await call('get', `/income/${expense.id}`).expect(404);
  await call('get', `/expenses/${id}`).expect(404);
  expect((await call('get', '/income').expect(200)).body.data).toMatchObject({ total: 1, approvedAmount: 800, items: [{ number }] });
  expect((await call('get', '/income/file').expect(200)).body.data.total).toBe(1);

  await call('post', `/income/${id}/reverse`, { reason: 'Wrong bank' }).expect(200);
  expect((await accounts())[1]).toMatchObject({ moneyIn: 800, moneyOut: 1100, balance: 19_700 });

  let book: BookEntry[] = [];
  const db = await t.app.get(TenantDatabases).open(await t.connection.collection<{ _id: string; dbName: string }>('tenants').findOne({ _id: tenantId }) as never);
  await db.transaction(async (session) => {
    const books = await db.model(Books).findOne({}, null, { session }).orFail().lean();
    book = await readBook(db, books, await db.model(MoneyAccount).find({}, null, { session }).lean(), 'Asia/Kolkata', session);
  });
  const sumOf = (ledger: string) => book.flatMap(({ lines }) => lines).filter(({ account }) => account === ledger).map(({ amountMinor }) => amountMinor);
  expect(sumOf('other_income')).toEqual([-80_000, 80_000]);
  expect(sumOf('expenses')).toEqual([30_000]);
  for (const { lines } of book) expect(lines.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(0);
});

it('puts cash into an open register, and takes it out again only if it is there', async () => {
  const { call, saved, category, sessionId, accounts, moves } = await earningShop();
  // More than the drawer has: money that comes in needs no limit.
  const scrap = await saved({ name: 'Old cartons', categoryId: category('Scrap Sales'), accountId: null, sessionId, amount: 900 });
  expect(scrap).toMatchObject({ account: 'Cash', sessionId, status: 'approved' });
  expect(await moves()).toMatchObject([{ type: 'in', amount: 900, reason: 'INC-00001: Old cartons' }]);
  expect((await accounts())[0]).toMatchObject({ balance: 1900 });

  // The drawer has 500 + 900. After 800 went to the safe, 900 are not there.
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'out', amount: 800, reason: 'To the safe' }).set('Idempotency-Key', randomUUID()).expect(201);
  expect((await call('post', `/income/${scrap.id}/reverse`, { reason: 'Mistake' }).expect(409)).body.code).toBe('REGISTER_CASH_SHORT');
  expect((await call('get', `/income/${scrap.id}`).expect(200)).body.data.status).toBe('approved');
  await call('post', `/register-sessions/${sessionId}/cash`, { type: 'in', amount: 300, reason: 'From the safe' }).set('Idempotency-Key', randomUUID()).expect(201);
  await call('post', `/income/${scrap.id}/reverse`, { reason: 'Mistake' }).expect(200);
  expect((await moves()).at(-1)).toMatchObject({ type: 'out', amount: 900, reason: 'INC-00001 reversed' });
  expect((await accounts())[0]).toMatchObject({ balance: 1000 });
});

it('has its own categories, people and sheets of the data download', async () => {
  const { call, saved, become, category } = await earningShop();
  const names = async (path: string) => ((await call('get', path).expect(200)).body.data.categories as MoneyCategoryView[]).map(({ name }) => name);
  expect(await names('/income-categories')).toHaveLength(10);
  // The same name may be in both lists.
  await call('post', '/income-categories', { name: 'Rent', description: '', active: true }).expect(201);
  expect(await names('/expense-categories')).toHaveLength(17);
  await call('delete', `/expense-categories/${category('Commission')}`).expect(404);
  await call('delete', `/income-categories/${category('Commission')}`).expect(200);

  await saved();
  const lists = (await call('get', '/export').expect(200)).body.data.lists as { id: string; records: number }[];
  expect(Object.fromEntries(lists.filter(({ id }) => /expense|income/.test(id)).map(({ id, records }) => [id, records]))).toEqual({ 'expense-categories': 17, expenses: 0, 'income-categories': 10, income: 1 });
  expect((await call('get', '/export/income').expect(200)).body.data.rows.map((row: unknown[]) => [row[0], row[3], row[5]])).toEqual([['INC-00001', 'Interest', 750.5]]);

  for (const role of ['cashier', 'inventory']) {
    await become(role);
    await call('get', '/income').expect(403);
    await call('get', '/income-categories').expect(403);
  }
});
