'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const P = require('../public/programme');
const { emptyDb, startServer, organizer } = require('./helpers');

let db, srv, org;
before(async () => { db = await emptyDb(); srv = await startServer(db); org = await organizer(srv); });
after(() => srv.close());
const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
const state = () => ok(org.get('/api/studio'));
const tournament = (event_date) => ok(org.post('/api/studio/tournaments', { name: 'Cup', event_date }));

test('birth years are those of WDSF Rule E.2 and move on 1 January', () => {
  const years = (id, year) => P.yearsOf(P.agesOf(id), year);
  const in2026 = { juv1: [2017, null], juv2: [2015, 2016], jun1: [2013, 2014], jun2: [2011, 2012], youth: [2008, 2010], u21: [2006, 2010],
    adult: [null, 2007], sen1: [null, 1991], sen5: [null, 1956], juv12: [2015, null], jun12: [2011, 2014], jun2plus: [null, 2012], youthadult: [null, 2010] };
  for (const [id, expected] of Object.entries(in2026)) {
    assert.deepStrictEqual(years(id, 2026), expected, id);
    assert.deepStrictEqual(years(id, 2027), expected.map((y) => y && y + 1), id);
  }
  assert.strictEqual(P.yearOf('2026-12-31') + 1, P.yearOf('2027-01-01'));
});

test('in a couple the older partner counts, and seniors have a limit for the other one', () => {
  const group = (id) => ({ age_group: id, ...P.agesOf(id) });
  assert.ok(P.fits(group('jun1'), [12, 8]));
  assert.ok(!P.fits(group('jun1'), [14, 12]));
  assert.ok(P.fits(group('sen1'), [35, 30]));
  assert.ok(!P.fits(group('sen1'), [35, 29]));
  assert.ok(P.fits(group('sen1'), [35]), 'a solo dancer has no partner');
  assert.ok(!P.fits(group('sen5'), [71, 69]));
  assert.ok(P.fits({ min_age: 0, max_age: 99 }, [101]));
});

test('the ready-made programme has its own names and lands in the right sections', () => {
  assert.strictEqual(new Set(P.TEMPLATE.map((c) => c.name)).size, P.TEMPLATE.length);
  const section = (name) => P.sectionOf(P.TEMPLATE.find((c) => c.name === name));
  assert.strictEqual(section('Solo 1-Dance Beginners Juvenile 1'), 'solo_basic');
  assert.strictEqual(section('Solo 6-Dance Junior 1'), 'solo_combination');
  assert.strictEqual(section('Solo 4-Dance Juvenile 1+2 Latin'), 'solo_latin');
  assert.strictEqual(section('Youth Standard'), 'couple_standard');
  assert.strictEqual(section('10-Dance Junior 1+2'), 'couple_combination');
  assert.strictEqual(section('Pro-Am Samba'), 'proam');
  assert.ok(!P.groupName('constructor') && !P.agesOf('toString'));
});

test('the registration page shortens names and names the group of a dancer', () => {
  const short = (name) => P.shortName(P.TEMPLATE.find((c) => c.name === name));
  assert.strictEqual(short('Solo 1-Dance Beginners Juvenile 1'), '1-Dance Beginners');
  assert.strictEqual(short('Solo 4-Dance Juvenile 1+2 Latin'), '4-Dance Latin');
  assert.strictEqual(short('Rising Stars Latin'), 'Latin');
  assert.strictEqual(P.shortName({ name: 'Batumi prize', participants: 'solo', age_group: 'jun1' }), 'Batumi prize');
  assert.strictEqual(P.shortName({ name: 'Solo Juvenile 1', participants: 'solo', age_group: 'juv1' }), 'Solo Juvenile 1');
  assert.deepStrictEqual([[9], [10], [13, 8], [15], [18], [19], [36, 31], [36, 29], [72, 70]].map((a) => P.groupOf(a)),
    ['juv1', 'juv2', 'jun1', 'jun2', 'youth', 'adult', 'sen1', 'adult', 'sen5']);
});

test('a whole programme is created at once, or not at all', async () => {
  await tournament('2026-12-19');
  const pick = P.TEMPLATE.filter((c) => !c.off);
  await ok(org.post('/api/studio/categories/batch', { categories: pick }));
  const { categories } = await state();
  assert.strictEqual(categories.length, pick.length);
  const c = categories.find((x) => x.name === 'Solo 2-Dance Junior 1');
  assert.deepStrictEqual([c.age_group, c.min_age, c.max_age, c.participants, c.dances], ['jun1', 12, 13, 'solo', ['W', 'CC']]);
  const bad = await org.post('/api/studio/categories/batch', { categories: [pick[0], { ...pick[1], age_group: 'nobody' }] });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await state()).categories.length, pick.length);
});

test('times and fees are saved, checked and printed', async () => {
  const [a, b] = (await state()).categories;
  await ok(org.put('/api/studio/programme', { rows: [{ id: a.id, day: '2026-12-19', time: '13:30', fee: '40' }, { id: b.id, day: '2026-12-20', time: '', fee: '12,5' }] }));
  const now = (await state()).categories;
  assert.deepStrictEqual([now[0].starts_on, now[0].session_time, Number(now[0].entry_fee)], ['2026-12-19', '13:30', 40]);
  assert.deepStrictEqual([now[1].starts_on, now[1].session_time, Number(now[1].entry_fee)], [null, null, 12.5]);
  assert.strictEqual((await org.put('/api/studio/programme', { rows: [{ id: a.id, time: '25:00' }] })).body.error, 'st_bad_time');
  assert.strictEqual((await org.put('/api/studio/programme', { rows: [{ id: a.id, fee: 'free' }] })).body.error, 'st_bad_fee');
  const other = await organizer(srv, 'other@example.com');
  await ok(other.post('/api/studio/tournaments', { name: 'Other', event_date: '2026-12-19' }));
  await other.put('/api/studio/programme', { rows: [{ id: a.id, time: '09:00', fee: 1 }] });
  assert.strictEqual((await state()).categories[0].session_time, '13:30', 'another tournament is out of reach');
});

test('a group is replaced, removed, and dropped when its ages are changed elsewhere', async () => {
  const { id } = (await state()).categories[0];
  const now = async () => { const c = (await state()).categories.find((x) => x.id === id); return [c.age_group, c.min_age, c.max_age]; };
  const put = (body) => ok(org.put(`/api/studio/categories/${id}`, body));
  await put({ age_group: 'youth' });
  assert.deepStrictEqual(await now(), ['youth', 16, 18]);
  await put({ name: 'Renamed' });
  assert.deepStrictEqual(await now(), ['youth', 16, 18]);
  await put({ max_age: 20 });
  assert.deepStrictEqual(await now(), [null, 16, 20]);
  await put({ age_group: '', min_age: 0, max_age: 99 });
  assert.deepStrictEqual(await now(), [null, 0, 99]);
});

test('registration follows the group: the younger senior partner is checked too', async () => {
  await tournament('2027-03-01');
  const { id } = await ok(org.post('/api/studio/categories', { name: 'Senior', dances: ['W'], participants: 'couple', age_group: 'sen1' }));
  await ok(org.post('/api/studio/registration/open'));
  const slug = (await state()).competition.public_slug;
  const send = (y1, y2) => srv.call('POST', `/api/register/${slug}`, { consent: true, studio: 'Star', categoryIds: [id],
    people: [{ first: 'A', last: `B${y1}`, birth_year: y1 }, { first: 'C', last: `D${y2}`, birth_year: y2 }] });
  assert.strictEqual((await send(1992, 1998)).body.error, 'error_rg_age');
  assert.strictEqual((await send(1993, 1993)).body.error, 'error_rg_age');
  assert.strictEqual((await send(1992, 1997)).status, 201);
  const page = (await srv.call('GET', `/api/register/${slug}`)).body;
  assert.strictEqual(page.categories[0].age_group, 'sen1');
});
