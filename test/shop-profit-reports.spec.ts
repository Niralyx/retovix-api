import { randomUUID } from 'node:crypto';
import type { MoneyRecordOptionsView } from '../src/modules/money-records/money-records.dto';
import type { CashierReportView, ProfitReportView, StockReportView } from '../src/modules/reports/shop-reports.dto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const before = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** Rice 90 (costs 60) with 5% tax inside, Soap 45.50 (costs 30) with 18%, and Delivery 20 without a cost. */
async function shop() {
  const all = await sellingShop(t);
  const { id, call, line, pay, sessionId, today } = all;
  const get = async <T>(path: string) => (await call('get', `/reports/${path}`).expect(200)).body.data as T;
  const profit = (from = today, more = '') => get<ProfitReportView>(`profit?from=${from}&to=${today}${more}`);
  const cashiers = () => get<CashierReportView>(`cashiers?from=${today}&to=${today}`);
  const stock = (date = today, more = '') => get<StockReportView>(`stock?date=${date}${more}`);
  const sell = async (lines: [string, number][], total: number) => (await pay(lines.map(([sku, quantity]) => line(sku, quantity)), [{ method: 'cash', amount: total }], total).expect(201)).body.data as { id: string };
  const giveBack = (sale: string, sku: string, expectedTotal: number, restock: boolean | null = true) =>
    call('post', `/sales/${sale}/returns`, { sessionId, lines: [{ variantId: line(sku, 1).variantId, quantity: 1, restock }], reason: 'Broken', method: 'cash', reference: '', expectedTotal }).set('Idempotency-Key', randomUUID()).expect(201);
  const branchId = (await call('get', '/stock/options').expect(200)).body.data.branches[0].id as string;
  const adjust = async (reason: string, sku: string, quantity: number, unitCost: number | null, date = today) =>
    (await call('post', '/stock/adjustments', { branchId, date, reason, reference: '', note: 'Test', lines: [{ variantId: line(sku, 1).variantId, quantity, unitCost }] }).set('Idempotency-Key', randomUUID()).expect(201)).body.data as { id: string };
  const become = (changes: object) => t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: changes });
  return { ...all, profit, cashiers, stock, sell, giveBack, branchId, adjust, become };
}

it('takes the cost of the goods, lost goods and expenses off the sales', async () => {
  const { call, today, profit, sell, giveBack, adjust, branchId } = await shop();
  expect(await profit()).toEqual({ totals: { sales: 0, cost: 0, grossProfit: 0, lostGoods: 0, expenses: 0, income: 0, result: 0 }, days: [], items: [], total: 0, withoutCost: 0 });
  // Without tax: rice 85.72, two soaps 77.12, delivery 20.
  const sold = await sell([['RICE', 1], ['SOAP', 2], ['DELIVERY', 1]], 201);
  let now = await profit();
  expect(now.totals).toEqual({ sales: 182.84, cost: 120, grossProfit: 62.84, lostGoods: 0, expenses: 0, income: 0, result: 62.84 });
  expect(now.days).toEqual([{ date: today, sales: 182.84, cost: 120, profit: 62.84 }]);
  expect(now.items.map(({ name, sales, cost, profit: left }) => [name, sales, cost, left])).toEqual([['Rice', 85.72, 60, 25.72], ['Delivery', 20, 0, 20], ['Soap', 77.12, 60, 17.12]]);
  expect(now).toMatchObject({ total: 3, withoutCost: 1 });

  // One soap is back in stock, the other one is damaged: its cost stays.
  await giveBack(sold.id, 'SOAP', 45.5);
  expect((await profit()).items.at(-1)).toMatchObject({ name: 'Soap', sales: 38.56, cost: 30, profit: 8.56 });
  await giveBack(sold.id, 'SOAP', 45.5, false);
  now = await profit();
  expect(now.items.at(-1)).toMatchObject({ name: 'Soap', sales: 0, cost: 30, profit: -30 });
  expect(now.totals.grossProfit).toBe(15.72);

  await adjust('expired', 'RICE', -2, null);
  const mistake = await adjust('damaged', 'SOAP', -1, null);
  await call('post', `/stock/adjustments/${mistake.id}/reverse`).expect(200);
  await adjust('found', 'SOAP', 1, 30);
  for (const reason of ['received', 'made', 'opening']) await adjust(reason, 'SOAP', 5, 30);
  expect((await profit()).totals).toMatchObject({ lostGoods: 90, result: -74.28 });
  // Goods that came in for another reason are no profit; the ones that went out are lost.
  await adjust('other', 'SOAP', 10, 30);
  expect((await profit()).totals.lostGoods).toBe(90);
  await adjust('other', 'SOAP', -1, null);
  expect((await profit()).totals).toMatchObject({ lostGoods: 120, result: -104.28 });

  // Only what is approved, and neither goods nor GST.
  await call('post', '/accounts/start', { startDate: before(today, 5), cashBalance: 1000, bankName: 'HDFC Bank', bankLast4: '', bankBalance: 20_000 }).expect(201);
  const record = async (path: '/expenses' | '/income', category: string, amount: number, date = today) => {
    const { categories, accounts } = (await call('get', `${path}/options`).expect(200)).body.data as MoneyRecordOptionsView;
    return (await call('post', path, { name: category, categoryId: categories.find(({ name }) => name === category)?.id, date, amount, branchId, accountId: accounts[0]?.id, sessionId: null, note: '' }).set('Idempotency-Key', randomUUID()).expect(201)).body.data.id as string;
  };
  await record('/expenses', 'Rent', 500);
  await record('/expenses', 'Stock Purchase', 300);
  await record('/expenses', 'GST Payment', 40);
  await record('/income', 'Interest', 120);
  const twice = await record('/expenses', 'Water', 70, before(today, 2));
  await call('post', `/expenses/${twice}/reverse`, { reason: 'Twice' }).expect(200);
  // On its own day it counts, and today it is taken off again.
  expect((await profit()).totals).toMatchObject({ expenses: 430, income: 120, result: -414.28 });
  expect((await profit(before(today, 2))).totals).toMatchObject({ expenses: 500, result: -484.28 });
  expect((await profit(today, `&branchId=${branchId}`)).totals.expenses).toBe(430);
});

it('shows what each cashier billed, and cash differences of the registers', async () => {
  const { id, call, cashiers, sell, giveBack, pay, line, sessionId, db, become, today } = await shop();
  const first = await sell([['SOAP', 2]], 91);
  await pay([line('RICE', 1, { type: 'amount', value: 10 })], [{ method: 'cash', amount: 80 }], 80).expect(201);
  const cancelled = await sell([['RICE', 1]], 90);
  await call('post', `/sales/${cancelled.id}/cancel`, { reason: 'Billed twice' }).expect(200);
  await giveBack(first.id, 'SOAP', 45.5);
  // The first bill as if someone else had made it, who is not in the team any more.
  await (await db()).collection('sales').updateOne({ _id: first.id as never }, { $set: { cashierId: 'gone', cashierName: 'Ravi' } });
  await call('post', `/register-sessions/${sessionId}/close`, { countedCash: 620, note: '' }).expect(200);

  const found = await cashiers();
  expect(found.totals).toEqual({ bills: 2, sales: 171, returns: 45.5, net: 125.5, discounts: 10, cancelledBills: 1, cancelledAmount: 90 });
  expect(found.cashiers).toMatchObject([
    { id: 'gone', name: 'Ravi', bills: 1, sales: 91, returns: 0, net: 91, discounts: 0, cancelledBills: 0 }, { name: 'Asha K', bills: 1, sales: 80, returns: 45.5, net: 34.5, discounts: 10, cancelledBills: 1, cancelledAmount: 90 },
  ]);
  // 500 + 171 - 45.50 = 625.50 should be there.
  expect(found.registers).toMatchObject([{ register: 'Counter 1', closings: 1, over: 0, short: 5.5 }]);

  const paths = [`profit?from=${today}&to=${today}`, `stock?date=${today}`, `cashiers?from=${today}&to=${today}`];
  for (const [role, status] of [['accountant', 200], ['manager', 200], ['cashier', 403], ['inventory', 403]] as const) {
    await become({ role });
    for (const path of paths) await call('get', `/reports/${path}`).expect(status);
  }
  await become({ role: 'manager', branchIds: ['another'] });
  expect((await cashiers()).cashiers).toEqual([]);
  expect(await t.connection.collection('memberships').countDocuments({ tenantId: id })).toBe(1);
});

it('values the stock now and on earlier days', async () => {
  const { call, stock, sell, adjust, today, branchId, profit } = await shop();
  await adjust('opening', 'RICE', 5, 66, before(today, 3));
  await sell([['SOAP', 2]], 91);
  // 15 rice for 930, 8 soap for 240.
  const now = await stock();
  expect(now).toMatchObject({ value: 1170, total: 2, withoutCost: 0, stores: [{ items: 2, value: 1170 }], categories: [{ name: 'Food', items: 1, value: 930 }, { name: '', items: 1, value: 240 }] });
  expect(now.items).toMatchObject([{ name: 'Rice', sku: 'RICE', quantity: 15, unitCost: 62, value: 930 }, { name: 'Soap', quantity: 8, unitCost: 30, value: 240 }]);
  expect(await stock(before(today, 1))).toMatchObject({ value: 330, items: [{ name: 'Rice', quantity: 5, unitCost: 66 }] });
  expect(await stock(before(today, 9))).toEqual({ value: 0, stores: [], categories: [], items: [], total: 0, withoutCost: 0 });
  expect((await stock(today, `&branchId=${branchId}`)).value).toBe(1170);

  expect(wrong((await call('get', '/reports/stock?date=2999-01-01').expect(400)).body)).toEqual({ date: 'This day has not come yet' });
  expect(wrong((await call('get', '/reports/stock').expect(400)).body)).toEqual({ date: 'Choose a date' });
  // The same cost as in the profit report.
  expect((await profit()).totals.cost).toBe(60);
});
