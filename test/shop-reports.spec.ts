import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const before = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

async function shop(options?: Parameters<typeof sellingShop>[1]) {
  const all = await sellingShop(t, options);
  const { call, db, line, pay, sessionId, today } = all;
  const report = async (name: string, from = today, to = today, more = '') => (await call('get', `/reports/${name}?from=${from}&to=${to}${more}`).expect(200)).body.data;
  const sell = async (lines: [string, number][], total: number, payments: object[] = [{ method: 'cash', amount: total }]) => (await pay(lines.map(([sku, quantity]) => line(sku, quantity)), payments, total).expect(201)).body.data as { id: string };
  const giveBack = (id: string, sku: string, quantity: number, expectedTotal: number) =>
    call('post', `/sales/${id}/returns`, { sessionId, lines: [{ variantId: line(sku, 1).variantId, quantity, restock: true }], reason: 'Broken', method: 'cash', reference: '', expectedTotal }).set('Idempotency-Key', randomUUID()).expect(201);
  /** As if the bill had been made days ago. */
  const move = async (id: string, days: number) => {
    const data = await db();
    const at = new Date(`${before(today, days)}T06:30:00Z`);
    await data.collection('sales').updateOne({ _id: id as never }, { $set: { date: before(today, days), soldAt: at } });
    await data.collection('payments').updateMany({ saleId: id, returnId: { $exists: false } }, { $set: { receivedAt: at } });
  };
  return { ...all, report, sell, giveBack, move };
}

it('counts bills and returns on their own day, and no cancelled bills', async () => {
  const { call, report, sell, giveBack, move, today } = await shop();
  expect(await report('sales')).toEqual({ totals: { bills: 0, sales: 0, returns: 0, net: 0, tax: 0 }, days: [], payments: [] });
  const old = await sell([['SOAP', 4]], 182);
  await move(old.id, 3);
  await sell([['SOAP', 2], ['RICE', 1]], 181, [{ method: 'upi', amount: 100 }, { method: 'cash', amount: 100 }]);
  const cancelled = await sell([['SOAP', 1]], 45.5);
  await call('post', `/sales/${cancelled.id}/cancel`, { reason: 'Billed twice' }).expect(200);
  await giveBack(old.id, 'SOAP', 1, 45.5);

  const now = await report('sales');
  // Soap: 91.00 has 13.88 tax, rice 90.00 has 4.28; the returned soap had 6.94.
  expect(now.days).toEqual([{ date: today, bills: 1, sales: 181, returns: 45.5, net: 135.5, tax: 11.22 }]);
  expect(now.payments).toEqual([{ method: 'cash', received: 81, refunded: 45.5, net: 35.5 }, { method: 'upi', received: 100, refunded: 0, net: 100 }]);
  const all = await report('sales', before(today, 3));
  expect(all.totals).toEqual({ bills: 2, sales: 363, returns: 45.5, net: 317.5, tax: 38.98 });
  expect(all.days.map(({ date, net }: { date: string; net: number }) => [date, net])).toEqual([[today, 135.5], [before(today, 3), 182]]);
  expect(all.payments.reduce((sum: number, { net }: { net: number }) => sum + net, 0)).toBe(317.5);
  expect((await report('sales', before(today, 3), before(today, 1))).totals).toMatchObject({ bills: 1, returns: 0, net: 182 });
  expect((await report('sales', before(today, 2), before(today, 1))).days).toEqual([]);
});

it('shows which items sell best', async () => {
  const { report, sell, giveBack, move, today } = await shop();
  const old = await sell([['SOAP', 3]], 136.5);
  await move(old.id, 5);
  const sold = await sell([['SOAP', 3], ['RICE', 2.5], ['DELIVERY', 1]], 381.5);
  await giveBack(sold.id, 'SOAP', 1, 45.5);
  const { items, total } = await report('items');
  expect(total).toBe(3);
  expect(items).toMatchObject([{ name: 'Rice', sku: 'RICE', quantity: 2.5, amount: 225 }, { name: 'Soap', quantity: 2, amount: 91 }, { name: 'Delivery', quantity: 1, amount: 20 }]);
  const names = async (from: string, more: string) => (await report('items', from, today, more)).items.map(({ name, quantity }: { name: string; quantity: number }) => [name, quantity]);
  expect(await names(before(today, 5), '&sort=quantity')).toEqual([['Soap', 5], ['Rice', 2.5], ['Delivery', 1]]);
  // More came back than was sold on these days.
  await giveBack(old.id, 'SOAP', 3, 136.5);
  expect((await report('items')).items.at(-1)).toMatchObject({ name: 'Soap', quantity: -1, amount: -45.5 });
});

it('adds up the tax by rate and by HSN code, down to the net sales', async () => {
  const { report, sell, giveBack } = await shop({ rounding: true });
  const sold = await sell([['SOAP', 3], ['RICE', 1], ['DELIVERY', 1]], 247);
  await giveBack(sold.id, 'SOAP', 1, 46);
  const { totals, rounding, rates, hsn } = await report('tax');
  // Two soaps: 91.00 with 13.88 tax. Rice: 90.00 with 4.28.
  expect(rates).toEqual([
    { name: '', ratePercent: 0, taxable: 20, cgst: 0, sgst: 0, tax: 0 },
    { name: '', ratePercent: 5, taxable: 85.72, cgst: 2.14, sgst: 2.14, tax: 4.28 },
    { name: '', ratePercent: 18, taxable: 77.12, cgst: 6.94, sgst: 6.94, tax: 13.88 },
  ]);
  expect(totals).toEqual({ taxable: 182.84, cgst: 9.08, sgst: 9.08, tax: 18.16 });
  expect(hsn.map(({ hsnCode, ratePercent, quantity, tax }: Record<string, unknown>) => [hsnCode, ratePercent, quantity, tax])).toEqual([['', 0, 1, 0], ['', 18, 2, 13.88], ['1006', 5, 1, 4.28]]);
  const { net, tax } = (await report('sales')).totals;
  expect(tax).toBe(totals.tax);
  expect(totals.taxable + totals.tax + rounding).toBeCloseTo(net, 2);
});

it('checks the dates and never mixes up shops', async () => {
  const [mine, other] = [await shop(), await shop()];
  await mine.sell([['SOAP', 1]], 45.5);
  const { stores, today } = await (async () => (await mine.call('get', '/reports/options').expect(200)).body.data)();
  expect({ count: stores.length, today }).toEqual({ count: 1, today: mine.today });
  expect((await other.report('sales')).totals.bills).toBe(0);
  expect((await other.report('sales', mine.today, mine.today, `&branchId=${stores[0].id}`)).totals.bills).toBe(0);
  for (const report of ['sales', 'items', 'tax', 'profit', 'cashiers']) {
    const ask = async (from: string, to: string) => wrong((await mine.call('get', `/reports/${report}?from=${from}&to=${to}`).expect(400)).body);
    expect(await ask('', '2026-02-30')).toEqual({ from: 'Choose a date', to: 'Choose a date' });
    expect(await ask('2026-12-02', '2026-12-01')).toEqual({ to: 'The last day is before the first one' });
    expect(await ask('2025-01-01', '2026-01-02')).toEqual({ to: 'Choose at most one year' });
  }
  await mine.report('sales', '2024-01-01', '2024-12-31');
});
