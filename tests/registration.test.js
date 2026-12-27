'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, organizer } = require('./helpers');

let db, srv, org;
before(async () => { db = await emptyDb(); srv = await startServer(db); org = await organizer(srv); });
after(() => srv.close());

const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
const state = () => ok(org.get('/api/studio'));
const ana = { first: 'Ana', last: 'Beridze', birth_year: '2015' };
const gio = { first: 'Gio', last: 'Dolidze', birth_year: 2010 };

/** A tournament with a solo category for ages 6-12 and a couple category for everyone. */
async function setup(registration = {}, open = true) {
  await ok(org.post('/api/studio/tournaments', { name: 'Open Cup', event_date: '2027-05-01', location: 'Tbilisi', registration }));
  const solo = (await ok(org.post('/api/studio/categories', { name: 'Kids solo', dances: ['W'], participants: 'solo', min_age: 6, max_age: 12 }))).id;
  const couple = (await ok(org.post('/api/studio/categories', { name: 'Couples', dances: ['T'], participants: 'couple' }))).id;
  const any = (await ok(org.post('/api/studio/categories', { name: 'Any', dances: ['T'] }))).id;
  if (open) await ok(org.post('/api/studio/registration/open'));
  const slug = (await state()).competition.public_slug;
  const send = (body) => srv.call('POST', `/api/register/${slug}`, { consent: true, studio: 'Star', people: [ana], categoryIds: [solo], ...body });
  return { solo, couple, any, slug, send, page: () => srv.call('GET', `/api/register/${slug}`) };
}
const refused = async (p, error, status) => {
  const r = await p;
  assert.strictEqual(r.body.error, error);
  if (status) assert.strictEqual(r.status, status);
};

test('from the link to the floor', async () => {
  const s = await setup();
  await ok(s.send({ categoryIds: [s.solo, s.any] }));
  await ok(s.send({ people: [{ ...ana, first: 'Eka' }] }));
  await ok(s.send({ people: [ana, gio], categoryIds: [s.couple] }));
  let st = await state();
  assert.deepStrictEqual(st.categories.map((c) => c.dancers.map((d) => [d.name1, d.name2, d.start_number])), [
    [['Ana Beridze', null, null], ['Eka Beridze', null, null]],
    [['Ana Beridze', 'Gio Dolidze', null]],
    [['Ana Beridze', null, null]],
  ]);
  assert.strictEqual(st.categories[0].dancers[0].answers.people[0].birth_year, 2015);
  assert.strictEqual(st.categories[0].dancers[0].answers.studio, 'Star');

  await ok(org.post('/api/studio/judges', { names: 'Judge' }));
  await refused(org.post(`/api/studio/categories/${s.solo}/start`), 'error_rg_still_open', 409);
  await ok(org.post('/api/studio/registration/close'));
  await refused(s.send({ people: [gio], categoryIds: [s.any] }), 'error_rg_closed', 409);
  st = await state();
  // one dancer keeps one number in every category
  assert.deepStrictEqual(st.categories.map((c) => c.dancers.map((d) => d.start_number)), [[1, 2], [3], [1]]);
  await ok(org.post(`/api/studio/categories/${s.solo}/start`));

  // opened again for a late dancer: earlier numbers stay, a started category is closed
  await ok(org.post('/api/studio/registration/open'));
  await refused(s.send({ people: [{ ...ana, first: 'Late' }] }), 'error_rg_started', 409);
  await ok(s.send({ people: [gio], categoryIds: [s.any] }));
  await ok(org.post('/api/studio/registration/close'));
  assert.deepStrictEqual((await state()).categories[2].dancers.map((d) => d.start_number), [1, 4]);
});

test('the form asks what the organizer chose', async () => {
  const s = await setup({ fields: { studio: 'optional', email: 'required', country: 'optional', licence: 'required', hacked: 'required' } });
  const { body } = await s.page();
  // the age limit of a category adds the birth year
  assert.deepStrictEqual(body.fields, { birth_year: 'required', studio: 'optional', email: 'required', country: 'optional', licence: 'required' });
  const people = [{ ...ana, licence: 'A-1' }];
  await refused(s.send({ people }), 'error_rg_required', 400);
  await refused(s.send({ people, email: 'nonsense' }), 'st_bad_email');
  await refused(s.send({ email: 'a@example.com' }), 'error_rg_required');
  await ok(s.send({ people, email: 'a@example.com', studio: '', phone: 'not asked' }));
  const { answers } = (await state()).categories[0].dancers[0];
  assert.strictEqual(answers.email, 'a@example.com');
  assert.strictEqual(answers.people[0].licence, 'A-1');
  assert.strictEqual(answers.phone, null);
});

test('wrong forms are refused and leave nothing behind', async () => {
  const s = await setup();
  await refused(s.send({ people: [] }), 'error_rg_name');
  await refused(s.send({ people: [{ first: 'Ana', last: ' ', birth_year: 2015 }] }), 'error_rg_name');
  for (const birth_year of ['', '15', 'abcd', 1800, 2030]) await refused(s.send({ people: [{ ...ana, birth_year }] }), 'error_rg_birth_year');
  await refused(s.send({ consent: false }), 'error_rg_consent');
  await refused(s.send({ categoryIds: [] }), 'error_rg_category');
  await refused(s.send({ categoryIds: [999999] }), 'error_rg_category');
  await refused(s.send({ people: [gio] }), 'error_rg_age');
  await refused(s.send({ people: [ana, gio] }), 'error_rg_type');
  await refused(s.send({ categoryIds: [s.any, s.couple] }), 'error_rg_type');
  assert.strictEqual((await state()).categories.flatMap((c) => c.dancers).length, 0);
  await ok(s.send({}));
  await refused(s.send({ people: [{ ...ana, first: 'ANA' }] }), 'error_rg_twice', 409);
});

test('the public page shows names only when allowed, and never private details', async () => {
  const s = await setup({}, false);
  assert.strictEqual((await s.page()).status, 404); // not opened yet
  await ok(org.post('/api/studio/registration/open'));
  await ok(s.send({}));
  let r = await s.page();
  assert.strictEqual(r.body.categories[0].count, 1);
  assert.ok(!JSON.stringify(r.body).includes('Beridze'));
  await ok(org.put('/api/studio/registration', { list_public: true }));
  r = await s.page();
  assert.deepStrictEqual(r.body.categories[0].dancers, [{ name1: 'Ana Beridze', name2: null, studio: 'Star' }]);
  assert.ok(!JSON.stringify(r.body).includes('2015'));
});

test('registration closes by itself after the last day', async () => {
  const s = await setup({ deadline: '2027-04-20' });
  await ok(s.send({}));
  assert.strictEqual((await state()).registration.deadline, '2027-04-20');
  await ok(org.put('/api/studio/registration', { deadline: '2020-01-01' }));
  await refused(s.send({ people: [{ ...ana, first: 'Late' }] }), 'error_rg_closed');
  assert.strictEqual((await s.page()).body.open, false);
  const st = await state();
  assert.strictEqual(st.registration.open, false);
  assert.strictEqual(st.categories[0].dancers[0].start_number, 1);
  await refused(org.post('/api/studio/registration/open'), 'error_rg_deadline');
  await ok(org.put('/api/studio/registration', { deadline: null }));
  await ok(org.post('/api/studio/registration/open'));
});

test('categories can be changed until they start; removing a dancer removes the answers', async () => {
  const s = await setup();
  await ok(s.send({}));
  await ok(org.put(`/api/studio/categories/${s.solo}`, { name: 'Juniors', max_age: 15 }));
  const [c] = (await state()).categories;
  assert.deepStrictEqual([c.name, c.participants, c.min_age, c.max_age, c.dances], ['Juniors', 'solo', 6, 15, ['W']]);
  await ok(org.delete(`/api/entries/${c.dancers[0].id}`));
  const { n } = await db.prepare('SELECT COUNT(*) n FROM registration WHERE category_id=?').get(s.solo);
  assert.strictEqual(n, 0);
});

test('nobody else can open, close or change registration', async () => {
  await setup();
  const evil = await organizer(srv, 'evil@example.com');
  assert.strictEqual((await evil.post('/api/studio/registration/close')).status, 400); // has no tournament open
  assert.strictEqual((await state()).registration.open, true);
});

test('the chairman is added by name and signs in with a code', async () => {
  await setup();
  await ok(org.post('/api/judges', { full_name: 'Boss', role: 'chairman' }));
  const st = await state();
  assert.strictEqual(st.judges.length, 0);
  assert.strictEqual(st.chairmen[0].name, 'Boss');
  assert.strictEqual((await ok(srv.call('POST', '/api/judges/login', { code: st.chairmen[0].passcode }))).role, 'chairman');
});

test('a shared link shows the tournament to messengers only once it is public', async () => {
  const s = await setup({}, false);
  const page = async (path) => (await fetch(srv.base + path)).text(); // redirects are followed, as messengers do
  assert.doesNotMatch(await page(`/r/${s.slug}`), /Open Cup/);
  await ok(org.post('/api/studio/registration/open'));
  assert.match(await page(`/r/${s.slug}`), /og:title" content="Open Cup"[^]*og:description" content="1 May 2027, Tbilisi"[^]*og:image" content="https:\/\/telemark\.one\/share\.png"/);
  assert.match(await page(`/t/${s.slug}?lang=ka`), /1 მაისი, 2027, Tbilisi/);
  await db.prepare('UPDATE competition SET name=? WHERE public_slug=?').run('"><script>$1', s.slug);
  assert.match(await page(`/t/${s.slug}`), /og:title" content="&quot;&gt;&lt;script&gt;\$1"/);
  assert.match(await page('/tournament.html'), /og:title" content="Telemark Judging"/);
  for (const f of ['favicon.ico', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'share.png']) assert.strictEqual((await fetch(`${srv.base}/${f}`)).status, 200, f);
});
