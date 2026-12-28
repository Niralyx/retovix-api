import { randomUUID } from 'node:crypto';
import type { CashFlowView, StatementView } from '../src/modules/accounts/account-reports.dto';
import type { AccountsView } from '../src/modules/accounts/accounts.dto';
import type { MoneyRecordOptionsView } from '../src/modules/money-records/money-records.dto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const dayBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** Accounts begin ten days ago with 1,000 in cash and 20,000 in the bank. Cash of bills goes to the first, UPI and card to the second. */
async function flowShop() {
  const shop = await sellingShop(t);
  const { id, call, today } = shop;
  const { accounts: [cash, bank] } = (await call('post', '/accounts/start', { startDate: dayBefore(today, 10), cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '4821', bankBalance: 20_000 }).expect(201)).body.data as AccountsView;
  if (!cash || !bank) throw new Error('No accounts');
  const post = async (path: string, body: object) => (await call('post', path, body).set('Idempotency-Key', randomUUID()).expect(201)).body.data as { id: string; number: string };
  const record = async (path: '/expenses' | '/income', category: string, changes: object) => {
    const { categories, stores } = (await call('get', `${path}/options`).expect(200)).body.data as MoneyRecordOptionsView;
    return post(path, { name: category, categoryId: categories.find(({ name }) => name === category)?.id, date: today, amount: 100, branchId: stores[0]?.id, accountId: bank.id, sessionId: null, note: '', ...changes });
  };
  const transfer = (changes: object) => post('/transfers', { kind: 'transfer', date: today, amount: 100, fromId: cash.id, toId: bank.id, sessionId: null, note: '', ...changes });
  const range = (from = dayBefore(today, 10), to = today) => `from=${from}&to=${to}`;
  const statement = async (account: string, query = range()) => (await call('get', `/accounts/${account}/statement?${query}`).expect(200)).body.data as StatementView;
  const flow = async (query = range()) => (await call('get', `/accounts/cash-flow?${query}`).expect(200)).body.data as CashFlowView;
  const accounts = async () => (await call('get', '/accounts').expect(200)).body.data as AccountsView;
  const become = (changes: object) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: changes });
  return { ...shop, cash: cash.id, bank: bank.id, record, transfer, range, statement, flow, accounts, become };
}

it('shows every movement of an account with the balance after it', async () => {
  const { call, today, cash, bank, record, transfer, range, statement, accounts, line, pay } = await flowShop();
  const rent = await record('/expenses', 'Rent', { amount: 8000, date: dayBefore(today, 6), name: 'Shop rent' });
  await transfer({ amount: 600, date: dayBefore(today, 4), note: 'Slip 44' });
  await transfer({ kind: 'owner_in', amount: 5000, fromId: null, date: dayBefore(today, 3) });
  await pay([line('SOAP', 2)], [{ method: 'cash', amount: 41 }, { method: 'upi', amount: 50 }], 91).expect(201);
  await pay([line('RICE', 1)], [{ method: 'card', amount: 90 }], 90).expect(201);
  await pay([line('RICE', 1)], [{ method: 'upi', amount: 90 }], 90).expect(201);
  await call('post', `/expenses/${rent.id}/reverse`, { reason: 'Wrong bank' }).expect(200);

  const all = await statement(bank);
  expect(all).toMatchObject({ account: { name: 'HDFC Bank', kind: 'bank', last4: '4821' }, from: dayBefore(today, 10), to: today, opening: 20_000, moneyIn: 13_830, moneyOut: 8000, closing: 25_830, total: 6 });
  expect(all.items.map(({ source, method, number, text, other, isBack, moneyIn, moneyOut, balance }) => [source, method, number, text, other, isBack, moneyIn, moneyOut, balance])).toEqual([
    ['expenses', null, 'EXP-00001', 'Shop rent', '', false, 0, 8000, 12_000],
    ['transfers', null, 'TRF-00001', 'Slip 44', 'Cash', false, 600, 0, 12_600],
    ['transfers', null, 'TRF-00002', '', '', false, 5000, 0, 17_600],
    ['bills', 'card', '', '', '', false, 90, 0, 17_690],
    ['bills', 'upi', '', '', '', false, 140, 0, 17_830],
    ['expenses', null, 'EXP-00001', 'Shop rent', '', true, 8000, 0, 25_830],
  ]);
  expect(all.items[0]?.recordId).toBe(rent.id);
  // The same money as on the page of the accounts.
  const { accounts: found } = await accounts();
  expect(found.map(({ balance }) => balance)).toEqual([(await statement(cash)).closing, all.closing]);

  // Days before are in the start balance.
  expect(await statement(bank, range(dayBefore(today, 4), dayBefore(today, 3)))).toMatchObject({ opening: 12_000, moneyIn: 5600, moneyOut: 0, closing: 17_600, total: 2 });
  expect(await statement(bank, `${range()}&page=2`)).toMatchObject({ items: [], total: 6, page: 2, pageSize: 25, closing: 25_830 });
  await call('get', `/accounts/${randomUUID()}/statement?${range()}`).expect(404);
});

it('begins the statement when the account began', async () => {
  const { call, today, range, statement, flow } = await flowShop();
  const { accounts } = (await call('post', '/accounts', { name: 'Paytm', kind: 'upi', last4: '', openingBalance: 100, openedOn: dayBefore(today, 5) }).expect(201)).body.data as AccountsView;
  const paytm = accounts.find(({ name }) => name === 'Paytm')?.id ?? '';
  expect(await statement(paytm)).toMatchObject({ from: dayBefore(today, 5), opening: 100, closing: 100, total: 0 });
  expect(await statement(paytm, range(dayBefore(today, 9), dayBefore(today, 8)))).toMatchObject({ opening: 0, closing: 0 });
  // Its money was not there before, so it came in on that day.
  expect(await flow()).toMatchObject({ opening: 21_000, moneyIn: 100, closing: 21_100, comesFrom: [{ group: 'new_accounts', amount: 100 }] });
  expect(await flow(range(dayBefore(today, 5)))).toMatchObject({ opening: 21_100, moneyIn: 0, comesFrom: [] });
  expect(await flow(range(dayBefore(today, 20), dayBefore(today, 15)))).toMatchObject({ opening: 0, closing: 0, days: [] });
});

it('says where the money came from and went to, without money between accounts', async () => {
  const { call, today, cash, bank, record, transfer, range, flow, accounts, line, pay, sessionId } = await flowShop();
  await record('/expenses', 'Rent', { amount: 8000, date: dayBefore(today, 6) });
  await record('/expenses', 'Stock Purchase', { amount: 2500 });
  await record('/income', 'Interest', { amount: 750.5 });
  const twice = await record('/expenses', 'Electricity', { amount: 900, date: dayBefore(today, 2) });
  await call('post', `/expenses/${twice.id}/reverse`, { reason: 'Entered twice' }).expect(200);
  await transfer({ amount: 600 });
  await transfer({ kind: 'owner_in', amount: 5000, fromId: null, date: dayBefore(today, 3) });
  await transfer({ kind: 'owner_out', amount: 250, toId: null });
  const wrongOne = await transfer({ kind: 'owner_out', amount: 70, toId: null });
  await call('post', `/transfers/${wrongOne.id}/reverse`, { reason: 'Mistake' }).expect(200);
  const { id } = (await pay([line('SOAP', 2)], [{ method: 'cash', amount: 41 }, { method: 'upi', amount: 50 }], 91).expect(201)).body.data;
  await call('post', `/sales/${id}/returns`, { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method: 'cash', reference: '', expectedTotal: 45.5 }).set('Idempotency-Key', randomUUID()).expect(201);
  // 500 + 41 - 45.50 = 495.50 should be there.
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 490, note: '' }).expect(200);

  const found = await flow();
  expect(found.comesFrom).toEqual([
    { group: 'sales', method: 'cash', name: '', amount: 41 }, { group: 'sales', method: 'upi', name: '', amount: 50 },
    { group: 'income', method: null, name: 'Interest', amount: 750.5 }, { group: 'owner', method: null, name: '', amount: 5000 },
  ]);
  expect(found.goesTo).toEqual([
    { group: 'refunds', method: 'cash', name: '', amount: 45.5 }, { group: 'expenses', method: null, name: 'Rent', amount: 8000 }, { group: 'expenses', method: null, name: 'Stock Purchase', amount: 2500 },
    { group: 'owner', method: null, name: '', amount: 250 }, { group: 'cash_difference', method: null, name: '', amount: 5.5 },
  ]);
  const { total, accounts: balances } = await accounts();
  expect(found).toMatchObject({ opening: 21_000, moneyIn: 5841.5, moneyOut: 10_801, closing: total });
  expect(found.accounts).toMatchObject([
    { id: cash, opening: 1000, moneyIn: 41, moneyOut: 301, moved: -600, closing: balances[0]?.balance },
    { id: bank, opening: 20_000, moneyIn: 5800.5, moneyOut: 10_500, moved: 600, closing: balances[1]?.balance },
  ]);
  // The mistake is taken off on the day it was reversed.
  expect(found.days).toEqual([
    { date: today, moneyIn: 841.5, moneyOut: 1901, closing: total }, { date: dayBefore(today, 2), moneyIn: 0, moneyOut: 900, closing: 17_100 },
    { date: dayBefore(today, 3), moneyIn: 5000, moneyOut: 0, closing: 18_000 }, { date: dayBefore(today, 6), moneyIn: 0, moneyOut: 8000, closing: 13_000 },
  ]);
  expect((await flow(range(today))).goesTo).toContainEqual({ group: 'expenses', method: null, name: 'Electricity', amount: -900 });
});

it('checks the days, and is only for the owner and accountant with all stores', async () => {
  const shop = await sellingShop(t);
  expect((await shop.call('get', `/accounts/cash-flow?from=${shop.today}&to=${shop.today}`).expect(409)).body.code).toBe('ACCOUNTS_NOT_STARTED');
  const { call, today, bank, range, become } = await flowShop();
  const paths = ['/accounts/cash-flow', `/accounts/${bank}/statement`];
  for (const path of paths) {
    expect(wrong((await call('get', path).expect(400)).body)).toEqual({ from: 'Choose a date', to: 'Choose a date' });
    expect(wrong((await call('get', `${path}?${range(today, dayBefore(today, 1))}`).expect(400)).body)).toEqual({ to: 'The last day is before the first one' });
    expect(wrong((await call('get', `${path}?${range(dayBefore(today, 366))}`).expect(400)).body)).toEqual({ to: 'Choose at most 366 days' });
    await call('get', `${path}?${range(dayBefore(today, 365))}`).expect(200);
  }
  for (const [role, branchIds, status] of [['accountant', null, 200], ['accountant', ['another'], 403], ['manager', null, 403], ['cashier', null, 403]] as const) {
    await become({ role, branchIds });
    for (const path of paths) await call('get', `${path}?${range()}`).expect(status);
  }
});
