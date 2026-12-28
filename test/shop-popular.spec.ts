import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { item, sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

const cash = (amount: number) => [{ method: 'cash', amount }];
const names = (items: { name: string }[]) => items.map(({ name }) => name);

it('shows what is on the most bills first, from the days before today', async () => {
  const { call, db, items, line, pay, sessionId } = await sellingShop(t);
  const start = async () => (await call('get', `/pos/sessions/${sessionId}`).expect(200)).body.data;
  const daysAgo = async (id: string, days: number) => {
    const soldAt = new Date(Date.now() - days * 86_400_000);
    await (await db()).collection<{ _id: string }>('sales').updateOne({ _id: id }, { $set: { soldAt, date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(soldAt) } });
  };
  const sell = async (lines: object[], total: number) => (await pay(lines, cash(total), total).expect(201)).body.data.id as string;
  // Many pieces on one bill are still one bill.
  const many = await sell([line('SOAP', 5)], 227.5);
  expect(await start()).toMatchObject({ popular: false, categories: [{ name: 'Food', color: 0 }] });
  expect(await items('&popular=true')).toEqual([]);
  const rice = [await sell([line('RICE', 1)], 90), await sell([line('RICE', 1), line('DELIVERY', 1)], 110)];
  await daysAgo(many, 1);
  for (const id of rice) await daysAgo(id, 2);
  expect(await start()).toMatchObject({ popular: true });
  const all = await items('&popular=true');
  expect(all[0]).toMatchObject({ name: 'Rice' });
  expect(names(all).sort()).toEqual(['Delivery', 'Rice', 'Soap']);

  // Older than 30 days, or cancelled: it does not count.
  await daysAgo(many, 40);
  expect(names(await items('&popular=true'))).toEqual(['Rice', 'Delivery']);
  await (await db()).collection('sales').updateMany({}, { $set: { cancelled: { at: new Date(), byId: 'x', byName: '', reason: 'Test' } } });
  expect(await start()).toMatchObject({ popular: false });
});

it('puts what is sold out last, and groups variants', async () => {
  const { call, items, line, pay } = await sellingShop(t);
  const shirt = { ...item('Aaa Shirt'), sku: '', attributes: [{ name: 'Size', options: ['S', 'M'] }] };
  const variant = (option: string, sellingPrice: number | null) => ({ options: [option], sku: `A-${option}`, sellingPrice, costPrice: null, identifiers: { ean: '', upc: '', isbn: '', mpn: '' } });
  await call('post', '/items', { ...shirt, variants: [variant('S', null), variant('M', 60)] }).expect(201);
  // No stock of the shirt: last, although it is first by name.
  const all = await items();
  expect(names(all)).toEqual(['Delivery', 'Rice', 'Soap', 'Aaa Shirt (S)', 'Aaa Shirt (M)']);
  const [small, medium] = all.slice(3);
  expect(small).toMatchObject({ productName: 'Aaa Shirt', option: 'S', price: 45.5, onHand: 0, low: true });
  expect(medium).toMatchObject({ option: 'M', price: 60, productId: (small as unknown as { productId: string }).productId });
  expect(all[0]).toMatchObject({ onHand: null, low: false, option: '' });
  expect(all[2]).toMatchObject({ onHand: 10, low: false });

  const { branches, today } = (await call('get', '/stock/options')).body.data;
  await call('post', '/stock/adjustments', { branchId: branches[0].id, date: today, reason: 'found', reference: '', note: '', lines: [{ variantId: medium?.variantId, quantity: 3, unitCost: 1 }] }).set('Idempotency-Key', randomUUID()).expect(201);
  await pay([line('SOAP', 10)], cash(455), 455).expect(201);
  expect(names(await items())).toEqual(['Aaa Shirt (S)', 'Aaa Shirt (M)', 'Delivery', 'Rice', 'Soap']);
  expect(names(await items('&search=s'))).toEqual(['Aaa Shirt (S)', 'Aaa Shirt (M)', 'Soap']);
});

it('keeps sold-out items last over several pages, each once', async () => {
  const { call, sessionId } = await sellingShop(t);
  for (let i = 0; i < 28; i++) await call('post', '/items', item(`Bun ${String(i).padStart(2, '0')}`, i % 2 ? { tracked: false } : {})).expect(201);
  const page = async (n: number) => (await call('get', `/pos/items?sessionId=${sessionId}&page=${n}`).expect(200)).body.data as { total: number; items: { name: string; onHand: number | null }[] };
  const [first, second, third] = [await page(1), await page(2), await page(3)];
  expect([first.total, first.items.length, second.items.length, third.items.length]).toEqual([31, 24, 7, 0]);
  const all = [...first.items, ...second.items];
  expect(new Set(names(all)).size).toBe(31);
  // 14 buns without stock keeping, Delivery, Rice and Soap; then the 14 that are gone.
  expect(all.findIndex(({ onHand }) => onHand === 0)).toBe(17);
  expect(all.slice(17).every(({ onHand }) => onHand === 0)).toBe(true);
});
