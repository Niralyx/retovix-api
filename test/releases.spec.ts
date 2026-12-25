import type { ReleaseDto } from '../src/modules/admin/releases/admin-releases.dto';
import { FIRST_RELEASES } from '../src/modules/releases/first-releases';
import { orderOf } from '../src/modules/releases/releases.schemas';
import { ReleasesService } from '../src/modules/releases/releases.service';
import { startApp, type TestApp } from './app';
import { owner } from './owner';

type Row = ReleaseDto & { id: string };
let t: TestApp;
let us: Awaited<ReturnType<typeof owner>>;
let asha: string;
beforeAll(async () => {
  t = await startApp();
  await t.app.get(ReleasesService).addFirst();
  us = await owner(t);
  asha = (await t.createUser('asha@example.com')).token;
});
afterAll(() => t.stop());

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const seen = async (token = asha) => (await t.get('/releases', token).expect(200)).body.data as { latestId: string | null; unreadId: string | null; items: Row[] };
const plan = (changes: Partial<ReleaseDto> = {}): ReleaseDto => ({
  number: '1.1', name: 'Small fixes', description: 'Better receipts.', status: 'planned', releaseDate: null, expected: 'Early 2027', priority: 'low', visible: true,
  entries: [{ category: 'fix', text: 'Long names fit on the receipt' }], ...changes,
});
const byNumber = async (number: string) => (await seen()).items.find((one) => one.number === number) as Row;
const today = new Date().toISOString().slice(0, 10);

it('starts with ten versions, and none is called released before our team publishes it', async () => {
  await t.app.get(ReleasesService).addFirst();
  const { items, latestId, unreadId } = await seen();
  expect(items.map(({ number }) => number)).toEqual(['10.0', '9.0', '8.0', '7.0', '6.0', '5.0', '4.0', '3.0', '2.0', '1.0']);
  expect(items.at(-1)).toMatchObject({ status: 'testing', releaseDate: null });
  expect({ latestId, unreadId }).toEqual({ latestId: null, unreadId: null });
  expect(items[0]).not.toHaveProperty('priority');
  const texts = FIRST_RELEASES.flatMap(({ entries }) => entries.map(({ text }) => text.toLowerCase()));
  expect(new Set(texts).size).toBe(texts.length);
  expect(orderOf('2.10')).toBeGreaterThan(orderOf('2.9.9'));
});

it('announces a published version once to people who were here before', async () => {
  const { id } = await byNumber('1.0');
  await t.post(`/releases/${id}/read`, {}, bearer(asha)).expect(404);
  expect((await us.call('post', `/releases/${id}/publish`, { releaseDate: '2999-01-01' }).expect(400)).body.errors).toEqual([{ field: 'releaseDate', message: 'Choose today or an earlier day' }]);
  expect((await us.call('post', `/releases/${id}/publish`, { releaseDate: today }).expect(200)).body.data).toMatchObject({ status: 'released', releaseDate: today });
  await us.call('post', `/releases/${id}/publish`, { releaseDate: today }).expect(409);
  expect(await seen()).toMatchObject({ latestId: id, unreadId: id });

  const late = (await t.createUser('late@example.com')).token;
  expect(await seen(late)).toMatchObject({ latestId: id, unreadId: null });

  await Promise.all([1, 2, 3].map(() => t.post(`/releases/${id}/read`, {}, bearer(asha)).expect(200)));
  expect(await seen()).toMatchObject({ latestId: id, unreadId: null });
  expect(await t.connection.collection('release_reads').countDocuments()).toBe(1);
  // The same person on another device.
  const again = (await t.login({ email: 'asha@example.com', password: 'Mango-river-42' })).token;
  expect((await seen(again)).unreadId).toBeNull();
});

it('plans, hides, changes and deletes a version, and writes it down', async () => {
  const saved = (await us.call('post', '/releases', plan({ visible: false })).expect(201)).body.data as Row;
  expect(await byNumber('1.1')).toBeUndefined();
  expect((await us.call('put', `/releases/${saved.id}`, plan({ status: 'in_progress', entries: [{ category: 'breaking', text: 'Old links stop working' }] })).expect(200)).body.data).toMatchObject({ visible: true, status: 'in_progress' });
  expect(await byNumber('1.1')).toMatchObject({ expected: 'Early 2027', entries: [{ category: 'breaking', text: 'Old links stop working' }] });
  await us.call('delete', `/releases/${saved.id}`).expect(200);
  await us.call('get', `/releases/${saved.id}`).expect(404);
  const log = (await us.call('get', '/audit-logs').expect(200)).body.data.items as { action: string; details: string }[];
  expect(log.slice(0, 3)).toMatchObject([{ action: 'release_deleted', details: '1.1 Small fixes' }, { action: 'release_saved' }, { action: 'release_saved' }]);
});

it('a released version can be corrected or hidden, but not taken back', async () => {
  const { id } = await byNumber('1.0');
  const text = plan({ number: '1.0', status: 'released', releaseDate: today });
  await us.call('delete', `/releases/${id}`).expect(409);
  expect((await us.call('put', `/releases/${id}`, { ...text, status: 'planned' }).expect(400)).body.errors[0].field).toBe('status');
  await us.call('put', `/releases/${id}`, { ...text, visible: false }).expect(200);
  expect(await seen()).toMatchObject({ latestId: null });
  await us.call('put', `/releases/${id}`, text).expect(200);
  expect((await seen()).latestId).toBe(id);
});

it.each<[string, object, string]>([
  ['a number that exists', { number: '2.0.0' }, 'number'], ['a wrong number', { number: 'two' }, 'number'], ['no name', { name: ' ' }, 'name'],
  ['publishing through save', { status: 'released', releaseDate: today }, 'status'], ['an empty change', { entries: [{ category: 'fix', text: '' }] }, 'entries.0.text'],
])('refuses %s', async (_name, changes, field) => {
  const { body } = await us.call('post', '/releases', { ...plan({ number: '1.2' }), ...changes }).expect(400);
  expect((body.errors as { field: string }[]).map((one) => one.field)).toEqual([field]);
});

it('is closed for shops and for people who are not signed in', async () => {
  await t.get('/releases').expect(401);
  await t.get('/admin/releases', asha).expect(401);
});

it('publishes nothing without a single change', async () => {
  const { id } = (await us.call('post', '/releases', plan({ entries: [] })).expect(201)).body.data as Row;
  expect((await us.call('post', `/releases/${id}/publish`, { releaseDate: today }).expect(400)).body.errors[0].message).toBe('Write down at least one change first');
});
