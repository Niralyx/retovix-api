import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const wrong = (body: { errors: { field: string; message: string }[] }) => Object.fromEntries(body.errors.map(({ field, message }) => [field, message]));
const dayAfter = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

async function shop() {
  const all = await sellingShop(t);
  const { call, pay, line, sessionId } = all;
  const giveBack = async (saleId: string, sku: string, method: string, expectedTotal: number) => (await call('post', `/sales/${saleId}/returns`, {
    sessionId, lines: [{ variantId: line(sku, 1).variantId, quantity: 1, restock: true }], reason: 'Broken', method, reference: '', expectedTotal,
  }).set('Idempotency-Key', randomUUID()).expect(201)).body.data as { id: string; number: string };
  const sell = async (sku: string, payments: { method: string; amount: number }[]) => (await pay([line(sku, 1)], payments, payments.reduce((sum, { amount }) => sum + amount, 0)).expect(201)).body.data as { id: string; number: string };
  const numbers = async (path: string, query: string) => {
    const { items, total } = (await call('get', `/${path}?${query}`).expect(200)).body.data as { items: { number: string }[]; total: number };
    expect(total).toBe(items.length);
    return items.map(({ number }) => number);
  };
  return { ...all, giveBack, sell, numbers };
}

it('filters bills and returns by payment, day, cashier and store', async () => {
  const { call, db, sell, giveBack, numbers, today } = await shop();
  const cash = await sell('SOAP', [{ method: 'cash', amount: 45.5 }]);
  const both = await sell('SOAP', [{ method: 'cash', amount: 5.5 }, { method: 'upi', amount: 40 }]);
  const card = await sell('RICE', [{ method: 'card', amount: 90 }]);
  // Sold for card, paid back in cash: the bill stays a card bill.
  const back = await giveBack(card.id, 'RICE', 'cash', 90);
  const other = await giveBack(cash.id, 'SOAP', 'upi', 45.5);

  expect(await numbers('sales', 'method=cash')).toEqual([both.number, cash.number]);
  expect(await numbers('sales', 'method=upi')).toEqual([both.number]);
  expect(await numbers('sales', 'method=card')).toEqual([card.number]);
  expect(await numbers('sales', `method=cash&search=${encodeURIComponent(cash.number)}`)).toEqual([cash.number]);
  expect(await numbers('returns', 'method=cash')).toEqual([back.number]);
  expect(await numbers('returns', 'method=upi')).toEqual([other.number]);
  expect(await numbers('returns', 'method=card')).toEqual([]);
  // A page after the last one still knows how many there are.
  expect((await call('get', '/sales?method=cash&page=2').expect(200)).body.data).toMatchObject({ total: 2, items: [] });

  // One bill of yesterday by somebody else.
  const yesterday = dayAfter(today, -1);
  const sales = (await db()).collection<{ _id: string }>('sales');
  const ravi = randomUUID();
  await (await db()).collection<{ _id: string }>('staff').insertOne({ _id: randomUUID(), userId: ravi, name: 'Ravi', active: false } as never);
  await sales.updateOne({ _id: cash.id }, { $set: { date: yesterday, soldAt: new Date(Date.now() - 86_400_000), cashierId: ravi } });
  expect(await numbers('sales', `from=${yesterday}&to=${yesterday}`)).toEqual([cash.number]);
  expect(await numbers('sales', `from=${today}&to=${today}&method=cash`)).toEqual([both.number]);
  expect(await numbers('sales', `to=${yesterday}`)).toEqual([cash.number]);
  expect(await numbers('sales', `from=${dayAfter(today, 1)}`)).toEqual([]);
  expect(await numbers('sales', `cashierId=${ravi}`)).toEqual([cash.number]);

  const { stores, cashiers, today: day } = (await call('get', '/sale-filters').expect(200)).body.data;
  expect(cashiers).toMatchObject([{ name: 'Asha K' }, { id: ravi, name: 'Ravi' }]);
  expect(stores).toMatchObject([{ name: 'Main Branch' }]);
  expect(day).toBe(today);
  expect(await numbers('sales', `branchId=${stores[0].id}&cashierId=${cashiers[0].id}`)).toEqual([card.number, both.number]);
  expect(await numbers('sales', `branchId=${randomUUID()}`)).toEqual([]);

  expect(wrong((await call('get', `/sales?from=${today}&to=${yesterday}`).expect(400)).body)).toEqual({ to: 'The last day is before the first one' });
  expect(wrong((await call('get', '/returns?from=2026-02-30').expect(400)).body)).toEqual({ from: 'Choose a date' });
  await call('get', '/sales?method=gold').expect(400);
});

it('shows only the stores of the person', async () => {
  const { id, call, db, sell, itemIds, numbers } = await shop();
  await sell('SOAP', [{ method: 'cash', amount: 45.5 }]);
  const main = (await call('get', '/sale-filters').expect(200)).body.data.stores[0].id as string;
  const branches = (await db()).collection<{ _id: string }>('branches');
  const second = randomUUID();
  await branches.insertOne({ ...(await branches.findOne()), _id: second, code: 'TWO', name: 'Second Store' } as never);
  await t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: { role: 'manager', branchIds: [second] } });
  expect((await call('get', '/sale-filters').expect(200)).body.data).toMatchObject({ stores: [{ id: second }], cashiers: [] });
  expect(await numbers('sales', '')).toEqual([]);
  expect(wrong((await call('get', `/sales?branchId=${main}`).expect(400)).body)).toEqual({ branchId: 'Select a store' });
  expect((await call('get', `/stock/history/${itemIds[1]}`).expect(200)).body.data).toMatchObject({ total: 0, onHand: 0, stores: [{ id: second }] });
  expect(wrong((await call('get', `/stock/history/${itemIds[1]}?branchId=${main}`).expect(400)).body)).toEqual({ branchId: 'Select a store' });
});

it('tells every change of the stock of an item, and who made it', async () => {
  const { call, sell, giveBack, line, itemIds, today, id } = await shop();
  const soap = itemIds[1] as string;
  const history = async (query = '') => (await call('get', `/stock/history/${soap}${query}`).expect(200)).body.data;
  const sold = await sell('SOAP', [{ method: 'cash', amount: 45.5 }]);
  const back = await giveBack(sold.id, 'SOAP', 'cash', 45.5);
  const mistake = await sell('SOAP', [{ method: 'cash', amount: 45.5 }]);
  await call('post', `/sales/${mistake.id}/cancel`, { reason: 'Billed twice' }).expect(200);
  const branchId = (await call('get', '/stock/options').expect(200)).body.data.branches[0].id as string;
  const earlier = dayAfter(today, -3);
  const damaged = (await call('post', '/stock/adjustments', { branchId, date: earlier, reason: 'damaged', reference: '', note: '', lines: [{ variantId: line('SOAP', 1).variantId, quantity: -2, unitCost: null }] })
    .set('Idempotency-Key', randomUUID()).expect(201)).body.data as { id: string; number: string };
  await call('post', `/stock/adjustments/${damaged.id}/reverse`).expect(200);

  const all = await history();
  expect(all).toMatchObject({ name: 'Soap', unit: 'Piece', onHand: 10, variants: [], total: 7, page: 1, today });
  const by = 'Asha K';
  expect(all.items).toMatchObject([
    { source: 'adjustment', undone: true, refId: damaged.id, change: 2, after: 10, forDate: null, by },
    { source: 'adjustment', undone: false, number: damaged.number, reason: 'damaged', change: -2, after: 8, forDate: earlier, by },
    { source: 'sale', undone: true, number: mistake.number, reason: 'Billed twice', change: 1, after: 10, by },
    { source: 'sale', undone: false, refId: mistake.id, reason: '', change: -1, after: 9, by },
    { source: 'return', undone: false, refId: back.id, number: back.number, reason: 'Broken', change: 1, after: 10, by },
    { source: 'sale', undone: false, number: sold.number, change: -1, after: 9, by },
    { source: 'adjustment', undone: false, reason: 'opening', change: 10, after: 10, store: 'Main Branch', variant: '', by },
  ]);
  // The business day decides, not the day when it was typed in.
  expect((await history(`?from=${earlier}&to=${earlier}`)).items).toMatchObject([{ number: damaged.number, undone: false }]);
  expect(await history('?page=2')).toMatchObject({ total: 7, items: [] });
  expect(wrong((await call('get', `/stock/history/${soap}?variantId=${line('RICE', 1).variantId}`).expect(400)).body)).toEqual({ variantId: 'Select a variant' });
  await call('get', `/stock/history/${randomUUID()}`).expect(404);

  // No costs, so a cashier may see it. An accountant too.
  await t.connection.collection('memberships').updateOne({ tenantId: id }, { $set: { role: 'cashier' } });
  expect(JSON.stringify(await history())).not.toMatch(/cost|value/i);

  const stranger = await sellingShop(t);
  await stranger.call('get', `/stock/history/${soap}`).expect(404);
});
