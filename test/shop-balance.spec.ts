import { randomUUID } from 'node:crypto';
import type { AccountsView } from '../src/modules/accounts/accounts.dto';
import type { BalanceSheetView, TrialBalanceView } from '../src/modules/accounts/balance-reports.dto';
import type { MoneyCategoryView, MoneyRecordOptionsView } from '../src/modules/money-records/money-records.dto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const dayBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/**
 * Accounts begin ten days ago with 1,000 in cash and 20,000 in the bank.
 * Today 10 Rice (60 each) and 10 Soap (30 each) are entered as opening stock: 900.
 */
async function balancedShop() {
  const shop = await sellingShop(t);
  const { id, call, today, line } = shop;
  const { accounts: [cash, bank] } = (await call('post', '/accounts/start', { startDate: dayBefore(today, 10), cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '4821', bankBalance: 20_000 }).expect(201)).body.data as AccountsView;
  if (!cash || !bank) throw new Error('No accounts');
  const post = async (path: string, body: object) => (await call('post', path, body).set('Idempotency-Key', randomUUID()).expect(201)).body.data as { id: string };
  const optionsOf = async (path: string) => (await call('get', `${path}/options`).expect(200)).body.data as MoneyRecordOptionsView;
  const branchId = (await optionsOf('/expenses')).stores[0]?.id ?? '';
  const record = async (path: '/expenses' | '/income', category: string, amount: number, date = today) =>
    post(path, { name: category, categoryId: (await optionsOf(path)).categories.find(({ name }) => name === category)?.id, date, amount, branchId, accountId: bank.id, sessionId: null, note: '' });
  const owner = (kind: 'owner_in' | 'owner_out', amount: number, date = today) => post('/transfers', { kind, date, amount, fromId: bank.id, toId: bank.id, sessionId: null, note: '' });
  const stock = (reason: string, sku: string, quantity: number, unitCost: number | null, date = today) => post('/stock/adjustments', { branchId, date, reason, reference: '', note: 'Test', lines: [{ variantId: line(sku, 1).variantId, quantity, unitCost }] });
  const trial = async (date = today) => (await call('get', `/accounts/trial-balance?date=${date}`).expect(200)).body.data as TrialBalanceView;
  const sheet = async (date = today) => {
    const found = (await call('get', `/accounts/balance-sheet?date=${date}`).expect(200)).body.data as BalanceSheetView;
    // Both sides are always equal, and both pages come from the same numbers.
    expect(found.hasTotal).toBeCloseTo(found.owesTotal + found.shareTotal, 2);
    const { rows, total } = await trial(date);
    for (const side of ['debit', 'credit'] as const) expect(rows.reduce((sum, row) => sum + row[side], 0)).toBeCloseTo(total, 2);
    return found;
  };
  const become = (changes: object) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: changes });
  return { ...shop, bank: bank.id, post, record, owner, stock, trial, sheet, become, branchId };
}

it('begins with the money and stock of the owner, and no profit', async () => {
  const { sheet, today, trial } = await balancedShop();
  expect(await sheet()).toMatchObject({
    startDate: dayBefore(today, 10), date: today, hasTotal: 21_900, owes: [], owesTotal: 0, shareTotal: 21_900, share: { start: 21_900, putIn: 0, tookOut: 0, profit: 0 },
    has: [{ row: 'account', name: 'Cash', amount: 1000 }, { row: 'account', name: 'HDFC Bank ··4821', amount: 20_000 }, { row: 'stock', amount: 900 }], profit: { goodsCost: 0, stockStart: 900, stockNow: 900 },
  });
  // The day before, the stock was not entered yet.
  expect(await sheet(dayBefore(today, 1))).toMatchObject({ hasTotal: 21_000, share: { start: 21_000, profit: 0 } });
  expect(await trial()).toEqual({
    startDate: dayBefore(today, 10), date: today, total: 21_900, stock: 900,
    rows: [{ row: 'account', name: 'Cash', debit: 1000, credit: 0 }, { row: 'account', name: 'HDFC Bank ··4821', debit: 20_000, credit: 0 }, { row: 'stock_start', name: '', debit: 900, credit: 0 }, { row: 'owner_start', name: '', debit: 0, credit: 21_900 }],
  });
});

it('works out the profit from bills, goods, expenses and income, and keeps GST apart', async () => {
  const { call, line, pay, record, owner, sheet, trial, sessionId, today } = await balancedShop();
  // 2 Soap: 91 with 18% tax inside or on top. The answer of the bill says how much is tax.
  const bill = (await pay([line('SOAP', 2)], [{ method: 'upi', amount: 91 }], 91).expect(201)).body.data as { id: string };
  const gst = (await call('get', `/reports/tax?from=${today}&to=${today}`).expect(200)).body.data.totals.tax as number;
  expect(gst).toBeGreaterThan(0);
  const sales = Number((91 - gst).toFixed(2));
  // Two Soap cost 60.
  let now = await sheet();
  expect(now.profit).toMatchObject({ sales, returns: 0, goodsCost: 60, stockNow: 840 });
  expect(now.share.profit).toBeCloseTo(sales - 60, 2);
  expect(now.owes).toEqual([{ row: 'tax', name: '', amount: gst }]);

  await record('/expenses', 'Rent', 500);
  const twice = await record('/expenses', 'Water', 70);
  await call('post', `/expenses/${twice.id}/reverse`, { reason: 'Twice' }).expect(200);
  await record('/income', 'Interest', 120);
  await owner('owner_in', 3000);
  await owner('owner_out', 250);
  const mistake = await owner('owner_out', 40);
  await call('post', `/transfers/${mistake.id}/reverse`, { reason: 'Mistake' }).expect(200);
  now = await sheet();
  expect(now.share).toMatchObject({ putIn: 3000, tookOut: 250 });
  expect(now.share.profit).toBeCloseTo(sales - 60 - 500 + 120, 2);
  const { rows } = await trial();
  expect(rows).toContainEqual({ row: 'expense', name: 'Rent', debit: 500, credit: 0 });
  expect(rows).toContainEqual({ row: 'income', name: 'Interest', debit: 0, credit: 120 });
  expect(rows).toContainEqual({ row: 'owner_in', name: '', debit: 0, credit: 3000 });
  expect(rows).toContainEqual({ row: 'owner_out', name: '', debit: 250, credit: 0 });
  expect(rows.some(({ name }) => name === 'Water')).toBe(false);

  // Paying the GST is no expense. Paid too much, it is money that the shop still has.
  const { profit } = now.share;
  await record('/expenses', 'GST Payment', Number((gst + 10).toFixed(2)));
  now = await sheet();
  expect(now.share.profit).toBe(profit);
  expect(now.owes).toEqual([]);
  expect(now.has.at(-1)).toEqual({ row: 'tax', name: '', amount: 10 });

  // Goods that came back are stock again.
  await call('post', `/sales/${bill.id}/returns`, { sessionId, lines: [{ variantId: line('SOAP', 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method: 'cash', reference: '', expectedTotal: 45.5 }).set('Idempotency-Key', randomUUID()).expect(201);
  now = await sheet();
  expect(now.profit).toMatchObject({ goodsCost: 30, stockNow: 870 });
  expect(now.profit.returns).toBeCloseTo(sales / 2, 1);

  // 7 are missing in the drawer: 500 - 45.50 = 454.50.
  const before = now.share.profit;
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 447.5, note: '' }).expect(200);
  now = await sheet();
  expect(now.share.profit).toBeCloseTo(before - 7, 2);
  expect(now.profit.differences).toBe(-7);
});

it('owes goods until they are paid, and lost goods are a cost', async () => {
  const { call, record, stock, sheet, today } = await balancedShop();
  const goods = await stock('received', 'RICE', 5, 60);
  let now = await sheet();
  expect(now).toMatchObject({ hasTotal: 22_200, owes: [{ row: 'goods_unpaid', amount: 300 }], share: { profit: 0 }, profit: { purchases: 300, goodsCost: 0 } });
  await record('/expenses', 'Stock Purchase', 100);
  expect(await sheet()).toMatchObject({ owes: [{ row: 'goods_unpaid', amount: 200 }], share: { profit: 0 } });
  // More than what was received: flour, for example. It is a cost at once.
  await record('/expenses', 'Stock Purchase', 250);
  expect(await sheet()).toMatchObject({ owes: [], share: { profit: -50 }, profit: { purchases: 350, goodsCost: 50 } });
  await stock('damaged', 'SOAP', -1, null);
  expect((await sheet()).share.profit).toBe(-80);
  await call('post', `/stock/adjustments/${goods.id}/reverse`).expect(200);
  now = await sheet();
  expect(now).toMatchObject({ owes: [], share: { profit: -380 }, profit: { purchases: 350, stockNow: 870 } });

  // Goods of the time before the accounts belong to the start.
  await stock('received', 'RICE', 1, 60, dayBefore(today, 12));
  expect(await sheet()).toMatchObject({ owes: [], share: { start: 21_960, profit: -380 } });
});

it('shows an overdrawn account as owed, checks the day, and is only for the owner and accountant', async () => {
  const { call, record, sheet, today, become, db } = await balancedShop();
  await record('/expenses', 'Rent', 20_500, dayBefore(today, 2));
  expect(await sheet()).toMatchObject({ owes: [{ row: 'account', name: 'HDFC Bank ··4821', amount: 500 }], has: [{ name: 'Cash' }, { row: 'stock' }], shareTotal: 1400 });
  expect((await sheet(dayBefore(today, 3))).owes).toEqual([]);

  const paths = ['/accounts/trial-balance', '/accounts/balance-sheet'];
  for (const path of paths) {
    expect(wrong((await call('get', path).expect(400)).body)).toEqual({ date: 'Choose a date' });
    expect(wrong((await call('get', `${path}?date=2999-01-01`).expect(400)).body)).toEqual({ date: 'This day has not come yet' });
    expect(wrong((await call('get', `${path}?date=${dayBefore(today, 11)}`).expect(400)).body).date).toMatch(/^Your accounts begin on/);
  }
  // A shop from before there was a category for GST gets it on the next visit, also when it made one with this name.
  const own = async () => ((await call('get', '/expense-categories').expect(200)).body.data as { categories: MoneyCategoryView[] }).categories.filter(({ name }) => /^gst payment$/i.test(name));
  const categories = (await db())?.collection('money_categories');
  await categories?.deleteOne({ tax: true });
  expect(await own()).toMatchObject([{ name: 'GST Payment', tax: true }]);
  await categories?.updateOne({ tax: true }, { $set: { name: 'gst payment' }, $unset: { tax: '' } });
  const both = await Promise.all([own(), own()]);
  for (const found of both) expect(found).toMatchObject([{ name: 'gst payment', tax: true }]);

  for (const [role, branchIds, status] of [['accountant', null, 200], ['accountant', ['another'], 403], ['manager', null, 403]] as const) {
    await become({ role, branchIds });
    for (const path of paths) await call('get', `${path}?date=${today}`).expect(status);
  }
});
