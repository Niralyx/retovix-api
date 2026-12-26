import request from 'supertest';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

interface List { id: string; name: string; columns: string[]; records: number }

it('gives the owner every list with readable values', async () => {
  const { call, line, pay, db } = await sellingShop(t);
  const customerId = (await call('post', '/customers', { name: 'Asha', phone: '+919840112244', taxNumber: '', address: '' }).expect(201)).body.data.id as string;
  const sale = (await pay([line('SOAP', 2)], [{ method: 'upi', amount: 91, reference: 'U-1' }], 91, { customerId }).expect(201)).body.data;
  const { lists, businessName, today } = (await call('get', '/export').expect(200)).body.data as { lists: List[]; businessName: string; today: string };
  expect([businessName, today]).toEqual(['Siva Mart', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
  /** Rows with the names of their columns. */
  const read = async (id: string) => {
    const { rows, next } = (await call('get', `/export/${id}`).expect(200)).body.data as { rows: (string | number | null)[][]; next: string | null };
    const columns = lists.find((one) => one.id === id)?.columns ?? [];
    expect(next).toBeNull();
    for (const row of rows) expect(row).toHaveLength(columns.length);
    return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
  };
  for (const { id } of lists) await read(id);
  expect(await read('items')).toEqual(expect.arrayContaining([expect.objectContaining({ Item: 'Rice', SKU: 'RICE', Category: 'Food', Unit: 'Kilogram', 'Selling price': 90, 'Cost price': 30, 'HSN code': '1006' })]));
  expect(await read('stock')).toEqual(expect.arrayContaining([expect.objectContaining({ Item: 'Soap', 'In stock': 8, 'Value at cost': 240 })]));
  expect(await read('customers')).toMatchObject([{ Name: 'Asha', Phone: '+919840112244' }]);
  expect(await read('bills')).toMatchObject([{ Number: sale.number, Customer: 'Asha', Total: 91, Cancelled: '', Time: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/) }]);
  expect(await read('bill-items')).toMatchObject([{ Bill: sale.number, Item: 'Soap', Quantity: 2, Price: 45.5, 'Tax rate %': 18 }]);
  expect(await read('payments')).toMatchObject([{ Bill: sale.number, Method: 'upi', Amount: 91, Reference: 'U-1' }]);
  expect(await read('stock-history')).toEqual(expect.arrayContaining([expect.objectContaining({ Kind: 'sale', Document: sale.number, Change: -2, 'In stock after': 8 }), expect.objectContaining({ Reason: 'opening', Change: 10 })]));
  expect(await read('closings')).toMatchObject([{ Register: 'Counter 1', 'Opening cash': 500, Counted: null }]);

  // Longer lists come in parts, without a gap or a repeated record.
  const one = await (await db()).collection('customers').findOne();
  await (await db()).collection('customers').insertMany(Array.from({ length: 1200 }, (_, i) => ({ ...one, _id: `00000000-0000-7000-8000-${String(i).padStart(12, '0')}` as never, phone: '', name: `C${i}` })));
  const first = (await call('get', '/export/customers').expect(200)).body.data;
  const second = (await call('get', `/export/customers?after=${first.next}`).expect(200)).body.data;
  expect([first.records, second.records, second.next]).toEqual([1000, 201, null]);
  expect(new Set([...first.rows, ...second.rows].map(([name]: string[]) => name)).size).toBe(1201);
});

it('refuses unknown lists and everyone but the owner', async () => {
  const { call } = await sellingShop(t);
  await call('get', '/export/passwords').expect(404);
  await call('get', '/export/items?after=x').expect(400);
  await request(t.app.getHttpServer()).get('/v1/tenant/export').expect(401);
});
