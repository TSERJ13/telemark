'use strict';
/**
 * Pictures of the organizer's screen for the home page, one per language.
 *   DATA_DIR=/tmp/desk PORT=4600 node index.js      (a throwaway database)
 *   node scripts/desk-pictures.js http://127.0.0.1:4600 public/img
 * Writes desk-<lang>.png; the page uses them as .webp.
 */
const { chromium } = require('playwright');

const [, , base, out] = process.argv;
const PEOPLE = {
  en: { name: 'Spring Cup', place: 'Riverside Hall', judges: ['Claire Hart', 'Tom Weller', 'Ida Bloom', 'Paul Rhodes', 'Nora Finch'], first: ['Anna', 'Leo', 'Mia', 'Noah', 'Ella', 'Max', 'Lily', 'Ben'], last: ['Reed', 'Marsh', 'Stone', 'Clarke', 'Hayes', 'Ford', 'Lane', 'Wood'] },
  ka: { name: 'გაზაფხულის თასი', place: 'სპორტის დარბაზი', judges: ['ეკა ლომიძე', 'დათო კაპანაძე', 'თეა ხარაძე', 'ლევან ჯაფარიძე', 'ნინო დოლიძე'], first: ['ანა', 'ლუკა', 'ნია', 'საბა', 'ელენე', 'გიორგი', 'მარი', 'ნიკა'], last: ['ბერიძე', 'მაისურაძე', 'გელაშვილი', 'კობახიძე', 'წიკლაური', 'ლომიძე', 'ხარაძე', 'დოლიძე'] },
  ru: { name: 'Весенний кубок', place: 'Дворец спорта', judges: ['Ольга Лебедева', 'Павел Зимин', 'Ирина Котова', 'Антон Громов', 'Вера Орлова'], first: ['Анна', 'Лев', 'Мия', 'Марк', 'Алиса', 'Макс', 'Ева', 'Илья'], last: ['Белова', 'Чайка', 'Мороз', 'Гончар', 'Ткач', 'Вербицкая', 'Шевчук', 'Бондарь'] },
};
const day = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);

(async () => {
  const browser = await chromium.launch();
  await Promise.all(Object.entries(PEOPLE).map(async ([lang, x]) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 750 }, deviceScaleFactor: 2 })).newPage();
    const call = async (method, path, body, token) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { 'x-auth-token': token }) }, body: body && JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
      return data;
    };
    const { token } = await call('POST', '/api/auth/register', { email: `desk-${lang}-${Date.now()}@example.com`, password: 'long-password-1', display_name: x.name });
    const org = (method, path, body) => call(method, path, body, token);
    await org('POST', '/api/studio/tournaments', { name: x.name, event_date: day, location: x.place, judges: x.judges });
    const dancers = (n, from) => Array.from({ length: n }, (_, i) => `${x.first[(i + from) % 8]} ${x.last[(i * 3 + from) % 8]}`);
    const LIST = [['Solo Juvenile 1', ['CC'], 6], ['Solo Juvenile 2 Latin', ['S', 'CC', 'J'], 7], ['Solo Junior 1 Standard', ['W', 'T', 'Q'], 6], ['Breaking 1 vs 1 Kids', ['BR'], 8], ['Breaking 1 vs 1 16+', ['BR'], 8], ['Hip-Hop Solo', ['HH'], 5]];
    for (const [i, [name, dances, n]] of LIST.entries()) {
      await org('POST', '/api/studio/categories', { name, dances, participants: 'solo', judging_system: dances[0] === 'BR' ? 'battle' : 'skating', dancers: dancers(n, i) });
    }
    let state = await org('GET', '/api/studio');
    await org('PUT', '/api/studio/programme', { rows: state.categories.map((c) => ({ id: c.id, day, time: `${10 + Math.floor(LIST.findIndex((l) => l[0] === c.name) / 2)}:${LIST.findIndex((l) => l[0] === c.name) % 2 ? '30' : '00'}`, fee: '' })) });
    const juv = state.categories.find((c) => c.name === LIST[0][0]);
    await org('POST', `/api/studio/categories/${juv.id}/start`);
    state = await org('GET', '/api/studio');
    const round = state.categories.find((c) => c.id === juv.id).rounds[0];
    for (const [k, j] of state.judges.entries()) {
      const me = await call('POST', '/api/judges/login', { tournament: state.competition.join_code, official_id: j.id, code: j.pin });
      const [d] = (await call('GET', `/api/judge/${me.id}/active-round`, null, me.token)).dances;
      const url = `/api/judge/${me.id}/dance/${d.id}`;
      const entries = Object.values((await call('GET', url, null, me.token)).heats).flat();
      for (const [i, e] of entries.entries()) await call('POST', `${url}/place`, { entryId: e.entry_id, place: ((i + (k % 2)) % entries.length) + 1 }, me.token);
      await call('POST', `${url}/confirm`, {}, me.token);
    }
    await org('POST', `/api/studio/rounds/${round.id}/finish`);
    const kids = state.categories.find((c) => c.name === 'Breaking 1 vs 1 Kids');
    await org('POST', `/api/studio/categories/${kids.id}/start`);
    for (const j of state.judges.slice(0, 3)) {
      const me = await call('POST', '/api/judges/login', { tournament: state.competition.join_code, official_id: j.id, code: j.pin });
      const [d] = (await call('GET', `/api/judge/${me.id}/active-round`, null, me.token)).dances;
      const url = `/api/judge/${me.id}/dance/${d.id}`;
      for (const pair of Object.values((await call('GET', url, null, me.token)).heats)) await call('POST', `${url}/cross`, { entryId: pair[0].entry_id, value: true }, me.token);
      await call('POST', `${url}/confirm`, {}, me.token);
    }
    await page.addInitScript(([l, tok]) => { localStorage.setItem('tm_lang', l); window.__token = tok; }, [lang, token]);
    await page.goto(base);
    await page.evaluate((tok) => TMSession.set('organizer', tok), token);
    await page.goto(`${base}/studio.html#run`);
    await page.waitForSelector('.floor');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/desk-${lang}.png` });
  }));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
