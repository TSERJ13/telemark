'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { emptyDb, startServer, organizer } = require('./helpers');

let db, srv, org, coach, other;
before(async () => {
  db = await emptyDb();
  srv = await startServer(db);
  [org, coach, other] = [await organizer(srv), await organizer(srv, 'coach@example.com'), await organizer(srv, 'other@example.com')];
});
after(() => srv.close());

const ok = async (p) => { const r = await p; assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
const refused = async (p, error, who) => { const r = await p; assert.strictEqual(r.body.error, error); if (who) assert.strictEqual(r.body.who, who); };

async function cup(fields) {
  await ok(org.post('/api/studio/tournaments', { name: 'Cup', event_date: '2027-05-01', location: 'Tbilisi', registration: { fields } }));
  const add = async (body) => (await ok(org.post('/api/studio/categories', body))).id;
  const kids = await add({ name: 'Kids', dances: ['W'], participants: 'solo', min_age: 6, max_age: 12 });
  const pairs = await add({ name: 'Pairs', dances: ['T'], participants: 'couple' });
  await ok(org.post('/api/studio/registration/open'));
  return { kids, pairs, slug: (await ok(org.get('/api/studio'))).competition.public_slug };
}

test('a studio types its dancers once and picks them for a tournament', async () => {
  assert.strictEqual(await ok(coach.get('/api/club')), null);
  await refused(coach.post('/api/club/dancers', { dancers: [{ first: 'Ana', last: 'B' }] }), 'error_cl_none');
  await refused(coach.put('/api/club', { name: ' ' }), 'error_cl_name');
  await ok(coach.put('/api/club', { name: 'Star', phone: '555' }));
  const added = await ok(coach.post('/api/club/dancers', { dancers: [{ first: 'Ana', last: 'Beridze', birth_year: 2017 }, { first: 'Gio', last: 'Dolidze', birth_year: 2001 }, { first: 'ana', last: 'beridze', birth_year: 2017 }] }));
  assert.strictEqual(added.added, 2);
  const [ana, gio] = added.ids;
  await refused(coach.post('/api/club/dancers', { dancers: [{ first: 'Ana', last: 'Beridze', birth_year: 2017 }] }), 'error_cl_twice');

  const c = await cup({ phone: 'required' });
  const url = `/api/club/entries/${c.slug}`;
  const send = (items, consent = true) => coach.post(url, { items, consent });
  await refused(send([{ dancers: [ana], categoryIds: [c.kids] }], false), 'error_rg_consent');
  // one wrong entry stops all of them, and the coach is told whose it is
  await refused(send([{ dancers: [ana], categoryIds: [c.kids] }, { dancers: [gio], categoryIds: [c.kids] }]), 'error_rg_age', 'Gio Dolidze');
  assert.deepStrictEqual(await ok(coach.get(url)), []);
  await ok(send([{ dancers: [ana], categoryIds: [c.kids] }, { dancers: [gio, ana], categoryIds: [c.pairs] }]));
  await refused(send([{ dancers: [ana, gio], categoryIds: [c.pairs] }]), 'error_rg_twice');

  const sent = await ok(coach.get(url));
  assert.deepStrictEqual(sent.map((e) => [e.name1, e.name2, e.category]), [['Ana Beridze', null, 'Kids'], ['Gio Dolidze', 'Ana Beridze', 'Pairs']]);
  assert.strictEqual((await ok(coach.get('/api/club'))).dancers.find((d) => d.id === ana).partner_id, gio);
  assert.strictEqual((await ok(org.get('/api/studio'))).categories[0].dancers[0].studio_name, 'Star');

  // another studio sees and changes nothing of this one
  await ok(other.put('/api/club', { name: 'Moon' }));
  assert.deepStrictEqual(await ok(other.get(url)), []);
  assert.strictEqual((await other.delete(`${url}/${sent[0].id}`)).status, 404);
  assert.strictEqual((await other.put(`/api/club/dancers/${ana}`, { first: 'X' })).status, 404);
  assert.strictEqual((await other.delete(`/api/club/dancers/${ana}`)).status, 404);
  await refused(other.post(url, { items: [{ dancers: [ana], categoryIds: [c.kids] }], consent: true }), 'error_rg_name');

  await ok(coach.delete(`${url}/${sent[0].id}`));
  assert.strictEqual((await ok(coach.get(url))).length, 1);
  await ok(coach.put(`/api/club/dancers/${gio}`, { last: 'Doli', birth_year: 2002 }));
  await ok(coach.delete(`/api/club/dancers/${ana}`)); // what was sent to the tournament stays
  assert.deepStrictEqual((await ok(coach.get('/api/club'))).dancers.map((d) => [d.first, d.last, d.birth_year]), [['Gio', 'Doli', 2002]]);
  assert.strictEqual((await ok(coach.get(url))).length, 1);

  await ok(org.post('/api/studio/registration/close'));
  await refused(coach.delete(`${url}/${sent[1].id}`), 'error_rg_closed');
  await refused(send([{ dancers: [gio], categoryIds: [c.pairs] }]), 'error_rg_closed');
});

test('what the organizer requires is required from a studio too', async () => {
  const c = await cup({ coach: 'required', licence: 'required' });
  const { ids: [eka] } = await ok(other.post('/api/club/dancers', { dancers: [{ first: 'Eka', last: 'L', birth_year: '2018' }] }));
  const send = () => other.post(`/api/club/entries/${c.slug}`, { items: [{ dancers: [eka], categoryIds: [c.kids] }], consent: true });
  await refused(send(), 'error_rg_required', 'Eka L');
  await ok(other.put('/api/club', { coach: 'Nino' }));
  await refused(send(), 'error_rg_required');
  await ok(other.put(`/api/club/dancers/${eka}`, { licence: '77' }));
  await ok(send());
  assert.strictEqual((await srv.call('GET', '/api/club')).status, 401);
});

test('a studio signs up in one form, or not at all', async () => {
  const send = (body) => srv.call('POST', '/api/auth/register', { email: 'new@example.com', password: 'long enough password', display_name: 'Nino', ...body });
  await refused(send({ studio: { name: ' ' } }), 'error_cl_name');
  const { token } = await ok(send({ studio: { name: 'Sun', city: 'Batumi' } })); // the first try left no account behind
  const club = (await srv.call('GET', '/api/club', null, token)).body;
  assert.deepStrictEqual([club.name, club.city, club.listed, club.dancers], ['Sun', 'Batumi', false, []]);
});

test('results come to the studio when the organizer shows them, and strangers see only those', async () => {
  const team = await organizer(srv, 'team@example.com');
  await ok(team.put('/api/club', { name: 'Comet', city: 'Kutaisi', phone: '555 0000', about: 'Since 1999' }));
  const { ids: [ana, gio] } = await ok(team.post('/api/club/dancers', { dancers: [{ first: 'Lia', last: 'K', birth_year: 2017 }, { first: 'Beka', last: 'K', birth_year: 2016 }] }));
  const c = await cup({});
  await ok(team.post(`/api/club/entries/${c.slug}`, { consent: true, items: [{ dancers: [ana], categoryIds: [c.kids] }, { dancers: [ana, gio], categoryIds: [c.pairs] }] }));
  const mine = async () => (await ok(team.get('/api/club/competitions')))[0];
  assert.deepStrictEqual((await mine()).entries.map((e) => [e.name1, e.category, e.place, e.dancers]), [['Lia K', 'Kids', null, [ana]], ['Lia K', 'Pairs', null, [ana, gio]]]);

  const { slug } = await ok(team.get('/api/club'));
  assert.strictEqual((await srv.call('GET', `/api/studios/${slug}`)).status, 404); // hidden until the studio turns it on
  assert.deepStrictEqual(await ok(srv.call('GET', '/api/studios')), []);
  await ok(team.put('/api/club', { listed: true }));
  assert.deepStrictEqual((await ok(srv.call('GET', '/api/studios'))).map((s) => [s.name, s.city, s.tournaments]), [['Comet', 'Kutaisi', 0]]);

  const { id: comp } = await db.prepare('UPDATE competition SET listed=true WHERE public_slug=? RETURNING id').run(c.slug);
  const { id: entry } = await db.prepare('SELECT id FROM entry WHERE category_id=?').get(c.kids);
  await db.prepare("INSERT INTO round (category_id, kind, ordinal, status) VALUES (?,'final',1,'closed')").run(c.kids);
  await db.prepare('INSERT INTO category_placing (category_id, entry_id, place) VALUES (?,?,1)').run(c.kids, entry);
  const open = async () => ok(srv.call('GET', `/api/studios/${slug}`));
  assert.strictEqual((await mine()).entries[0].place, null); // the organizer has not shown results yet
  assert.deepStrictEqual((await open()).tournaments.map((t) => [t.count, t.entries]), [[2, []]]);
  await db.prepare('UPDATE competition SET results_public=true WHERE id=?').run(comp);
  assert.strictEqual((await mine()).entries[0].place, 1);
  const page = await open();
  assert.deepStrictEqual(page.tournaments[0].entries.map((e) => [e.name1, e.category, e.place]), [['Lia K', 'Kids', 1]]);
  assert.ok(!JSON.stringify(page).match(/555 0000|2017|team@example/), 'no contacts or birth years');
});
