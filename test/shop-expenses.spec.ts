import { randomUUID } from 'node:crypto';
import type { AccountsView } from '../src/modules/accounts/accounts.dto';
import type { MoneyCategoryView, MoneyRecordOptionsView, MoneyRecordPageView, MoneyRecordView } from '../src/modules/money-records/money-records.dto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const dayBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** Accounts begin ten days ago with 1,000 in cash and 20,000 in the bank. */
async function spendingShop({ started = true } = {}) {
  const shop = await sellingShop(t);
  const { id, call, today } = shop;
  if (started) await call('post', '/accounts/start', { startDate: dayBefore(today, 10), cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '4821', bankBalance: 20_000 }).expect(201);
  const options = (await call('get', '/expenses/options').expect(200)).body.data as MoneyRecordOptionsView;
  const category = (name: string) => options.categories.find((one) => one.name === name)?.id ?? '';
  const account = (name: string) => options.accounts.find((one) => one.name === name)?.id ?? '';
  const rent = { name: 'Rent December', categoryId: category('Rent'), date: today, amount: 5000, branchId: options.stores[0]?.id ?? '', accountId: account('HDFC Bank') as string | null, sessionId: null as string | null, note: '' };
  const add = (changes: object = {}, key: string = randomUUID()) => call('post', '/expenses', { ...rent, ...changes }).set('Idempotency-Key', key);
  const saved = async (changes: object = {}) => (await add(changes).expect(201)).body.data as MoneyRecordView;
  const list = async (query = '') => (await call('get', `/expenses${query}`).expect(200)).body.data as MoneyRecordPageView;
  const accounts = async () => (await call('get', '/accounts').expect(200)).body.data as AccountsView;
  const become = (changes: object) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: changes });
  const drawer = async () => (await call('get', `/register-sessions/${shop.sessionId}`).expect(200)).body.data as { expectedCash: number | null; moves: { type: string; amount: number; reason: string }[] };
  return { ...shop, options, category, account, rent, add, saved, list, accounts, become, drawer };
}

it('saves an expense of the owner as approved, takes it from its account and saves it only once', async () => {
  const { add, accounts, call, list, today } = await spendingShop();
  const key = randomUUID();
  const [one, two] = await Promise.all([add({}, key), add({}, key)]);
  expect(one.body.data).toMatchObject({ number: 'EXP-00001', name: 'Rent December', category: 'Rent', stock: false, amount: 5000, date: today, account: 'HDFC Bank', register: '', status: 'approved', reversal: null });
  expect(two.body.data.id).toBe(one.body.data.id);
  expect(await accounts()).toMatchObject({ total: 16_000, accounts: [{ name: 'Cash', balance: 1000 }, { name: 'HDFC Bank', moneyIn: 0, moneyOut: 5000, balance: 15_000, used: true }] });

  const { id } = one.body.data as MoneyRecordView;
  expect((await call('delete', `/expenses/${id}`).expect(409)).body.code).toBe('MONEY_RECORD_FIXED');
  expect(wrong((await call('post', `/expenses/${id}/reverse`, { reason: ' ' }).expect(400)).body)).toEqual({ reason: 'Write down the reason' });
  const reverse = () => call('post', `/expenses/${id}/reverse`, { reason: 'Entered twice' }).expect(200);
  await Promise.all([reverse(), reverse()]);
  expect(await list()).toMatchObject({ total: 1, approvedAmount: 0, items: [{ status: 'reversed', reversal: { reason: 'Entered twice' } }] });
  expect((await accounts()).accounts[1]).toMatchObject({ moneyIn: 5000, moneyOut: 5000, balance: 20_000 });
  expect((await call('post', `/expenses/${id}/approve`).expect(409)).body.code).toBe('MONEY_RECORD_FIXED');
});

it('keeps what a manager adds pending until the owner or accountant approves it', async () => {
  const { saved, accounts, call, become, rent, list } = await spendingShop();
  await become({ role: 'manager' });
  const { id } = await saved();
  const other = await saved({ name: 'Wrong one', amount: 10 });
  expect(await list()).toMatchObject({ total: 2, approvedAmount: 0, pendingAmount: 5010, items: [{ name: 'Wrong one' }, { status: 'pending', approvedBy: '', approvedAt: null }] });
  await call('post', `/expenses/${id}/approve`).expect(403);
  await call('post', `/expenses/${id}/reverse`, { reason: 'No' }).expect(403);
  await call('get', '/accounts').expect(403);
  expect((await call('put', `/expenses/${id}`, { ...rent, amount: 5200.5, note: 'With water' }).expect(200)).body.data).toMatchObject({ number: 'EXP-00001', amount: 5200.5, note: 'With water', status: 'pending' });
  await call('delete', `/expenses/${other.id}`).expect(200);
  await call('get', `/expenses/${other.id}`).expect(404);

  await become({ role: 'accountant' });
  expect((await accounts()).accounts[1]).toMatchObject({ balance: 20_000, used: true });
  expect((await call('post', `/expenses/${id}/reverse`, { reason: 'No' }).expect(409)).body.code).toBe('MONEY_RECORD_PENDING');
  expect((await call('post', `/expenses/${id}/approve`).expect(200)).body.data).toMatchObject({ status: 'approved' });
  await call('post', `/expenses/${id}/approve`).expect(200);
  expect((await accounts()).accounts[1]).toMatchObject({ balance: 14_799.5 });
  expect((await call('put', `/expenses/${id}`, rent).expect(409)).body.code).toBe('MONEY_RECORD_FIXED');

  for (const role of ['cashier', 'inventory']) {
    await become({ role });
    await call('get', '/expenses').expect(403);
  }
});

it('takes the cash out of an open register at once, and puts it back', async () => {
  const { saved, add, options, become, call, drawer, accounts, rent, sessionId, today } = await spendingShop();
  expect(options.registers).toMatchObject([{ sessionId }]);
  // The drawer was opened with this.
  const before = 500;
  expect(wrong((await add({ accountId: null, sessionId, amount: before + 1 }).expect(400)).body)).toEqual({ amount: 'There is not that much cash in the register' });
  await become({ role: 'manager' });
  const tea = await saved({ name: 'Tea', accountId: null, sessionId, amount: 40, date: dayBefore(today, 3) });
  expect(tea).toMatchObject({ number: 'EXP-00001', date: today, account: 'Cash', sessionId, status: 'pending' });
  expect(tea.register).not.toBe('');
  expect(await drawer()).toMatchObject({ moves: [{ type: 'out', amount: 40, reason: 'EXP-00001: Tea' }] });

  const change = (changes: object) => call('put', `/expenses/${tea.id}`, { ...rent, accountId: null, sessionId, name: 'Tea and milk', amount: 40, ...changes });
  expect(wrong((await change({ amount: 50 }).expect(400)).body)).toHaveProperty('amount');
  expect(wrong((await change({ sessionId: null, accountId: rent.accountId }).expect(400)).body)).toHaveProperty('accountId');
  expect((await change({}).expect(200)).body.data).toMatchObject({ name: 'Tea and milk', amount: 40 });
  await call('delete', `/expenses/${tea.id}`).expect(200);
  expect((await drawer()).moves).toMatchObject([{ type: 'out', amount: 40 }, { type: 'in', amount: 40, reason: 'EXP-00001 deleted' }]);

  await become({ role: 'owner' });
  const milk = await saved({ name: 'Milk', accountId: null, sessionId, amount: 60 });
  expect((await accounts()).accounts[0]).toMatchObject({ balance: 940 });
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: before - 60, note: '' }).expect(200);
  // Counted already: the cash is back in the account, not in the drawer.
  await call('post', `/expenses/${milk.id}/reverse`, { reason: 'Private' }).expect(200);
  expect((await drawer()).expectedCash).toBe(before - 60);
  expect((await accounts()).accounts[0]).toMatchObject({ balance: 1000 });
  expect((await add({ accountId: null, sessionId }).expect(409)).body.code).toBe('REGISTER_NOT_OPEN');
});

it('checks what is entered, and accounts respect the expenses', async () => {
  const { add, saved, call, today, account, options } = await spendingShop();
  expect(wrong((await add({ name: ' ', categoryId: '', amount: 0, accountId: null }).expect(400)).body)).toEqual({ name: 'Enter the name', categoryId: 'Choose a category', amount: 'Enter the amount', accountId: 'Choose an account' });
  expect(wrong((await add({ categoryId: randomUUID(), date: '2999-01-01', amount: 1.005, branchId: randomUUID(), accountId: randomUUID() }).expect(400)).body)).toEqual({
    categoryId: 'Choose a category', date: 'This day has not come yet', amount: 'Use at most 2 digits after the point', branchId: 'Select a store', accountId: 'Choose an account',
  });
  expect(wrong((await add({ date: dayBefore(today, 11) }).expect(400)).body).date).toMatch(/already in its start balance/);
  await call('post', '/expenses', {}).expect(400);

  await saved({ date: dayBefore(today, 4) });
  expect(wrong((await call('put', '/accounts/start-date', { startDate: dayBefore(today, 3) }).expect(400)).body).startDate).toMatch(/expenses, income or transfers before/);
  await call('post', '/accounts', { name: 'Savings', kind: 'bank', last4: '', openingBalance: 100, openedOn: dayBefore(today, 8) }).expect(201);
  const savings = ((await call('get', '/expenses/options').expect(200)).body.data as MoneyRecordOptionsView).accounts.find(({ name }) => name === 'Savings')?.id ?? '';
  await saved({ accountId: savings, date: dayBefore(today, 2) });
  expect((await call('delete', `/accounts/${savings}`).expect(409)).body.code).toBe('ACCOUNT_IN_USE');
  expect(wrong((await call('put', `/accounts/${savings}`, { name: 'Savings', last4: '', openingBalance: 100, openedOn: today }).expect(400)).body)).toEqual({ openedOn: 'Expenses, income or transfers used this account before this day' });
  await call('patch', `/accounts/${savings}/status`, { active: false }).expect(200);
  expect(wrong((await add({ accountId: savings }).expect(400)).body)).toEqual({ accountId: 'Choose an account' });
  expect(options.accounts.map(({ id }) => id)).toContain(account('Cash'));
});

it('finds expenses by text, days, category, status and store', async () => {
  const { saved, list, category, call, today, become, options } = await spendingShop();
  await saved({ date: dayBefore(today, 5) });
  await saved({ name: 'Current bill', categoryId: category('Electricity'), amount: 800.25, note: 'Meter (12)' });
  await become({ role: 'manager' });
  await saved({ name: 'Flour', categoryId: category('Stock Purchase'), amount: 300 });
  const names = async (query: string) => (await list(query)).items.map(({ name }) => name);
  expect(await list()).toMatchObject({ total: 3, approvedAmount: 5800.25, pendingAmount: 300, page: 1, pageSize: 25, items: [{ name: 'Flour', stock: true }, { name: 'Current bill' }, { name: 'Rent December' }] });
  expect(await names('?search=METER (')).toEqual(['Current bill']);
  expect(await names('?search=00003')).toEqual(['Flour']);
  expect(await names(`?to=${dayBefore(today, 1)}`)).toEqual(['Rent December']);
  expect(await names(`?categoryId=${category('Electricity')}`)).toEqual(['Current bill']);
  expect(await names('?status=pending')).toEqual(['Flour']);
  expect(await names(`?branchId=${options.stores[0]?.id}`)).toHaveLength(3);
  expect((await call('get', '/expenses/file?status=approved').expect(200)).body.data).toMatchObject({ total: 2, items: [{ name: 'Current bill' }, { name: 'Rent December' }] });
  await call('get', '/expenses?status=paid').expect(400);

  // Someone of another store.
  await become({ branchIds: ['another'] });
  expect(await list()).toMatchObject({ total: 0, pendingAmount: 0 });
  await call('get', `/expenses?branchId=${options.stores[0]?.id}`).expect(400);
  expect((await call('get', '/expenses/options').expect(200)).body.data).toMatchObject({ stores: [], registers: [] });
});

it('has the usual categories, which can be changed, and deleted while they are not used', async () => {
  const { call, saved, category, add } = await spendingShop();
  const all = async () => (await call('get', '/expense-categories').expect(200)).body.data.categories as MoneyCategoryView[];
  const [first, again] = await Promise.all([all(), all()]);
  expect(again).toEqual(first);
  expect(first).toHaveLength(17);
  expect(first.filter(({ tax }) => tax)).toMatchObject([{ name: 'GST Payment' }]);
  expect(first.filter(({ stock }) => stock)).toMatchObject([{ name: 'Stock Purchase', records: 0 }]);
  await saved();

  const input = { name: 'Pooja', description: 'Flowers', active: true };
  expect(wrong((await call('post', '/expense-categories', { ...input, name: 'rent' }).expect(400)).body)).toEqual({ name: 'This name is already in the list' });
  const added = (await call('post', '/expense-categories', input).expect(201)).body.data.categories as MoneyCategoryView[];
  const pooja = added.find(({ name }) => name === 'Pooja')?.id ?? '';
  await call('put', `/expense-categories/${pooja}`, { ...input, active: false }).expect(200);
  expect(wrong((await add({ categoryId: pooja }).expect(400)).body)).toEqual({ categoryId: 'Choose a category' });
  await call('delete', `/expense-categories/${pooja}`).expect(200);
  expect((await call('delete', `/expense-categories/${category('Rent')}`).expect(409)).body.code).toBe('MONEY_CATEGORY_IN_USE');
  expect((await call('put', `/expense-categories/${category('Stock Purchase')}`, input).expect(409)).body.code).toBe('MONEY_CATEGORY_FIXED');
  expect((await call('delete', `/expense-categories/${category('Stock Purchase')}`).expect(409)).body.code).toBe('MONEY_CATEGORY_FIXED');
  await call('put', `/expense-categories/${category('Rent')}`, { name: 'Shop Rent', description: '', active: true }).expect(200);
  expect((await call('get', '/expenses').expect(200)).body.data.items[0].category).toBe('Shop Rent');
});

it('needs the accounts first', async () => {
  const { options, add } = await spendingShop({ started: false });
  expect(options).toMatchObject({ ready: false, accounts: [] });
  expect((await add({ accountId: randomUUID() }).expect(409)).body.code).toBe('ACCOUNTS_NOT_STARTED');
});
