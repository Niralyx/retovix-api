import { randomUUID } from 'node:crypto';
import { startApp, type TestApp } from './app';
import { sellingShop } from './selling-shop';

let t: TestApp;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

type Row = Record<string, string>;
const FIELDS = ['name', 'phone', 'taxNumber', 'address'].map((key) => ({ key, label: key }));

async function shop() {
  const all = await sellingShop(t);
  const { call, form } = all;
  const run = async (rows: Row[], changes: object = {}) => {
    const { body } = await form('/imports').set('Idempotency-Key', randomUUID())
      .field('details', JSON.stringify({ module: 'customers', fileName: 'customers.csv', duplicates: 'skip', decimal: '.', fields: FIELDS, createNames: [], leftOut: 0, ...changes }))
      .attach('records', Buffer.from(JSON.stringify(rows.map((values, i) => ({ row: i + 2, values })))), 'records.json').expect(202);
    await t.emails();
    return (await call('get', `/imports/${body.data.id}`).expect(200)).body.data;
  };
  const customers = async () => (await call('get', '/customers').expect(200)).body.data.items as { id: string; name: string; phone: string; address: string; taxNumber: string }[];
  return { ...all, run, customers };
}

it('imports customers, skips or overwrites known numbers, and undoes it', async () => {
  const { form, run, customers, call, line, pay } = await shop();
  const first = await run([
    { name: 'Meena', phone: '+919840112233', address: 'Bazaar Street' }, { name: 'Arun' }, { name: 'Bad', phone: '12' }, { name: 'Tax', taxNumber: '33ABC' }, { phone: '+919840112244' },
    { name: 'Meena again', phone: '+919840112233' }, { name: 'Zoya', phone: '+919840112255', taxNumber: '33aabcm1429b1zs' },
  ]);
  expect(first).toMatchObject({ status: 'done', added: 3, skipped: 1, failed: 3, canUndo: true });
  expect(first.problems.map(({ row, message }: { row: number; message: string }) => [row, message])).toEqual([
    [4, 'phone: Enter a valid phone number'], [5, 'taxNumber: Enter a valid 15 digit GSTIN number'], [6, 'name: Enter the name'], [7, 'Meena has this number already'],
  ]);
  expect(await customers()).toMatchObject([{ name: 'Arun', phone: '' }, { name: 'Meena', phone: '+919840112233' }, { name: 'Zoya', taxNumber: '33AABCM1429B1ZS' }]);

  const check = await form('/imports/check').field('module', 'customers').attach('data', Buffer.from(JSON.stringify({ keys: ['+919840112233', '+919840119999'], names: {} })), 'data.json');
  expect(check.body.data).toEqual({ existing: ['+919840112233'], newNames: {} });

  // What the row leaves empty stays.
  expect(await run([{ name: 'Meena Stores', phone: '+919840112233' }], { duplicates: 'overwrite' })).toMatchObject({ updated: 1, added: 0, canUndo: false });
  const [, meena] = await customers();
  expect(meena).toMatchObject({ name: 'Meena Stores', address: 'Bazaar Street' });

  // Who has bought something stays.
  await pay([line('SOAP', 1)], [{ method: 'cash', amount: 45.5 }], 45.5, { customerId: meena?.id ?? null }).expect(201);
  expect((await call('post', `/imports/${first.id}/undo`).expect(200)).body.data.undone).toMatchObject({ removed: 2, kept: 1 });
  expect((await customers()).map(({ name }) => name)).toEqual(['Meena Stores']);
});

it('keeps the paper and the last line of the receipt, for everyone in the shop', async () => {
  const { call, token } = await shop();
  const listed = async () => (await t.get('/organizations', token)).body.data.tenants[0].receipt;
  expect(await listed()).toEqual({ paper: 80, lastLine: 'Thank you. Please visit again.' });
  const save = (changes: object) => call('put', '/billing-settings', { roundTotal: false, ...changes });
  expect((await save({ paper: 58, lastLine: ' No exchange without this bill. ' }).expect(200)).body.data).toMatchObject({ paper: 58, lastLine: 'No exchange without this bill.' });
  // An older app sends neither.
  expect((await save({}).expect(200)).body.data).toMatchObject({ paper: 58, lastLine: 'No exchange without this bill.' });
  await save({ lastLine: '' }).expect(200);
  expect(await listed()).toEqual({ paper: 58, lastLine: '' });
  await save({ paper: 70 }).expect(400);
  await save({ lastLine: 'x'.repeat(121) }).expect(400);
});
