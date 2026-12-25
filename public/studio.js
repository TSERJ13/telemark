/**
 * Studio page: a small tournament on one screen.
 *   #      the open tournament: judges, categories, results
 *   #new   the form that creates one
 *   #list  all tournaments of this account
 * The server says what the next step is; every category shows one button for it.
 */
(() => {
  'use strict';
  const main = document.getElementById('main');
  const h = escapeHtml;
  const DANCES = [['st_standard', ['W', 'T', 'VW', 'F', 'Q']], ['st_latin', ['SB', 'CC', 'RU', 'PD', 'JI']]];
  const SYSTEMS = [['skating', 'st_skating'], ['js3.0', 'st_ajs'], ['grading', 'st_grading']];

  let state = null;
  let shown = '';               // html on screen, so an unchanged refresh touches nothing
  const opened = new Set();     // <details> the organizer has open
  const results = new Map();    // round id -> rows of a closed round

  async function api(path, method = 'GET', body) {
    const res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || t('st_offline_msg'));
    return data;
  }
  const fail = (e) => showToast(e.message, 'error');
  const nameOf = (d) => [d.name1, d.name2].filter(Boolean).join(' & ');

  // ── Forms ─────────────────────────────────────────────────────────────
  const input = (name, label, attrs = '', hint = '') => `
    <label class="field"><span>${h(t(label))}</span>${hint ? `<small>${h(t(hint))}</small>` : ''}
      <input type="text" name="${name}" maxlength="120" ${attrs} /></label>`;
  const area = (name, label, hint, rows, sample) => `
    <label class="field"><span>${h(t(label))}</span><small>${h(t(hint))}</small>
      <textarea name="${name}" rows="${rows}" placeholder="${h(sample)}"></textarea></label>`;

  const categoryFields = () => `
    ${input('category', 'st_category_name', `placeholder="${h(t('st_category_example'))}"`)}
    <fieldset><legend>${h(t('st_dances'))}</legend>
      ${DANCES.map(([group, codes]) => `<p class="muted" style="margin-top:8px">${h(t(group))}</p><div class="chips">
        ${codes.map((c) => `<label class="chip"><input type="checkbox" name="dances" value="${c}" /><span>${danceName(c)}</span></label>`).join('')}</div>`).join('')}
    </fieldset>
    <fieldset><legend>${h(t('st_system'))}</legend>
      ${SYSTEMS.map(([id, key], i) => `<label class="option"><input type="radio" name="system" value="${id}" ${i ? '' : 'checked'} />
        <b>${h(t(key))}</b><span class="muted">${h(t(`${key}_hint`))}</span></label>`).join('')}
    </fieldset>
    ${area('dancers', 'st_dancers', 'st_dancers_hint', 6, currentLang === 'en' ? 'Nino & George\nAnna' : currentLang === 'ka' ? 'ნინო & გიორგი\nანა' : 'Нино & Георгий\nАнна')}`;

  const readCategory = (f) => ({
    name: f.get('category').trim(), dances: f.getAll('dances'), judging_system: f.get('system'), dancers: f.get('dancers'),
  });
  function checkCategory(c) {
    if (!c.name) throw new Error(`${t('st_category_name')}: ${t('st_need_name')}`);
    if (!c.dances.length) throw new Error(t('st_need_dance'));
    if (!c.dancers.trim()) throw new Error(t('st_need_dancers'));
    return c;
  }

  /** Run `save` on submit; an error stays under the form and keeps what was typed. */
  function onSubmit(form, save) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type=submit]');
      const error = form.querySelector('.error');
      button.disabled = true;
      error.textContent = '';
      try { await save(new FormData(form)); } catch (err) { error.textContent = err.message; }
      button.disabled = false;
    };
  }

  function dialog(html) {
    const d = document.createElement('dialog');
    d.innerHTML = html;
    d.onclose = () => d.remove();
    d.onclick = (e) => { if (e.target.closest('[data-close]')) d.close(); };
    document.body.append(d);
    d.showModal();
    return d;
  }
  function formDialog(title, fields, save) {
    const d = dialog(`<form><h2 style="margin-bottom:20px">${h(title)}</h2>${fields}
      <p class="error" role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-close>${h(t('st_back'))}</button>
      <button type="submit" class="btn main">${h(t('st_add'))}</button></div></form>`);
    onSubmit(d.querySelector('form'), async (f) => { await save(f); d.close(); await refresh(); });
  }

  // ── New tournament ────────────────────────────────────────────────────
  function showNew() {
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    main.innerHTML = `<div class="narrow"><h1>${h(t('st_create'))}</h1><form>
      <section class="card"><h2 style="margin-bottom:16px">1. ${h(t('st_step_what'))}</h2>
        ${input('name', 'tournament_name', `placeholder="${h(t('st_name_example'))}"`)}
        <label class="field"><span>${h(t('event_date'))}</span><input type="date" name="date" value="${today}" /></label></section>
      <section class="card"><h2 style="margin-bottom:16px">2. ${h(t('st_step_category'))}</h2>${categoryFields()}</section>
      <section class="card"><h2 style="margin-bottom:16px">3. ${h(t('st_step_judges'))}</h2>
        ${area('judges', 'st_judges', 'st_judges_hint', 3, '')}</section>
      <p class="error" role="alert"></p>
      <button type="submit" class="btn main big" style="margin-top:16px">${h(t('st_create'))}</button></form></div>`;
    onSubmit(main.querySelector('form'), async (f) => {
      const name = f.get('name').trim();
      if (!name) throw new Error(`${t('tournament_name')}: ${t('st_need_name')}`);
      await api('/api/studio/tournaments', 'POST', {
        name, event_date: f.get('date'), judges: f.get('judges'), category: checkCategory(readCategory(f)),
      });
      connect();
      location.hash = '';
    });
  }

  // ── All tournaments ───────────────────────────────────────────────────
  async function showList() {
    const all = await api('/api/competitions');
    if (location.hash !== '#list') return;
    main.innerHTML = `<div class="narrow"><h1>${h(t('st_tournaments'))}</h1>
      ${all.length ? '' : `<p class="muted" style="margin-top:8px">${h(t('st_none'))}</p>`}
      <a class="btn main big" href="#new" style="margin:20px 0 32px">${h(t('st_create'))}</a>
      ${all.map((c) => `<button class="tour" data-open="${c.id}"><span><h3>${h(c.name)}</h3><span class="muted">${h(c.event_date || '')}</span></span>
        <span>${h(t('st_open'))}</span></button>`).join('')}</div>`;
    main.querySelectorAll('[data-open]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api('/api/active-competition', 'POST', { id: +b.dataset.open });
          connect();
          location.hash = '';
        } catch (e) { fail(e); }
      };
    });
  }

  // ── The open tournament ───────────────────────────────────────────────
  const judgeRow = (j) => `<li>
    <div style="font-size:18px"><b>${h(j.letter || '')}</b> ${h(j.name)}<br><span class="state ${j.online ? 'on' : ''}">${h(t(j.online ? 'st_online' : 'st_offline'))}</span></div>
    <div class="row" style="flex:none;gap:4px"><button class="bib-paper judge-code" data-do="invite" data-id="${j.id}">${showPasscode(j.passcode)}</button>
    <button class="btn x" data-do="drop-judge" data-id="${j.id}" aria-label="${h(`${t('delete')}: ${j.name}`)}">✕</button></div></li>`;

  function resultList(round) {
    const r = results.get(round.id);
    if (!r) return '';
    if (r.kind === 'recall') {
      return `<p style="margin-top:12px;font-weight:600">${h(t('st_goes_on'))}</p><ul class="list">
        ${r.rows.filter((x) => x.recalled).map((x) => `<li><span class="entry"><span class="num bib-paper">${x.number}</span>${h(nameOf(x))}</span></li>`).join('')}</ul>`;
    }
    const mark = (x) => (r.kind === 'grading' ? (x.grade ? t(`st_medal_${x.grade}`) : '—') : x.place);
    return `<ul class="list">${r.rows.map((x) => `<li><span class="entry"><span class="place ${x.place === 1 || x.grade === 'I' ? 'first' : ''}" ${r.kind === 'grading' ? 'style="font-size:16px;min-width:5.5em"' : ''}>${h(mark(x))}</span>${h(nameOf(x))}</span>
      <span class="num bib-paper">${x.number}</span></li>`).join('')}</ul>`;
  }

  const firstRound = (c) => (c.judging_system === 'grading' ? 'grading'
    : c.dancers.length <= 8 ? 'final' : c.dancers.length <= 12 ? 'semifinal' : c.dancers.length <= 24 ? 'quarterfinal' : null);

  function categoryCard(c, busy) {
    const round = c.rounds.at(-1);
    const closed = round?.status === 'closed';
    const running = round && !closed;
    const finished = closed && ['final', 'grading'].includes(round.kind);
    const [status, cls] = finished ? ['st_finished', 'done'] : round ? ['st_judging', 'now'] : ['st_waiting', ''];
    const step = (action, label, why) => `<button class="btn main big" style="margin-top:16px" data-do="${action}" data-id="${round && action !== 'start' ? round.id : c.id}" ${why ? 'disabled' : ''}>${h(label)}</button>
      ${why ? `<p class="muted" style="margin-top:8px">${h(why)}</p>` : ''}`;
    const blocked = busy && busy !== c ? tf('st_busy', { name: busy.name }) : state.judges.length ? '' : t('st_need_judge');

    let body = '';
    if (!round) {
      const first = firstRound(c);
      body = (first ? `<p class="muted" style="margin-top:8px">${h(tf('st_starts_with', { round: roundName(first) }))}</p>` : '')
        + step('start', t('st_start'), c.dancers.length ? blocked : t('st_need_dancers'));
    } else if (running) {
      const judges = c.progress.judges;
      const late = judges.filter((j) => j.done < j.total);
      const recall = !['final', 'grading'].includes(round.kind);
      body = `<div class="progress">${judges.map((j) => `<span class="${j.done === j.total ? 'on' : ''}">${h(j.name)} ${j.done === j.total ? '✓' : `${j.done}/${j.total}`}</span>`).join('')}</div>
        ${step('finish', t(recall ? 'st_finish_recall' : 'st_finish_final'),
          !judges.length ? t('st_need_judge') : late.length ? tf('st_waiting_for', { names: late.map((j) => j.name).join(', ') }) : '')}`;
    } else {
      body = resultList(round);
      if (!finished) {
        const n = (results.get(round.id)?.rows || []).filter((x) => x.recalled).length;
        body += step('next', tf('st_next', { round: roundName(n <= 6 || round.kind === 'semifinal' ? 'final' : n <= 12 || round.kind === 'quarterfinal' ? 'semifinal' : 'quarterfinal') }), blocked);
      }
    }
    return `<section class="card"><div class="row"><div>
        <h3>${h(c.name)}</h3><p class="muted">${h(c.dances.map(danceName).join(', '))}</p></div>
        <button class="btn x" data-do="drop-category" data-id="${c.id}" aria-label="${h(`${t('delete')}: ${c.name}`)}">✕</button></div>
      <p class="state ${cls}" style="margin-top:8px">${h(t(status))}${running ? `: ${h(roundName(round.kind))}` : ''}</p>
      ${body}
      <details data-key="dancers-${c.id}" ${opened.has(`dancers-${c.id}`) ? 'open' : ''}><summary>${h(tf('st_count', { n: c.dancers.length }))}</summary>
        <ul class="list" style="margin-top:0">${c.dancers.map((d) => `<li><span class="entry"><span class="num bib-paper">${d.start_number ?? ''}</span>${h(nameOf(d))}</span>
          ${round ? '' : `<button class="btn x" data-do="drop-dancer" data-id="${d.id}" aria-label="${h(`${t('delete')}: ${nameOf(d)}`)}">✕</button>`}</li>`).join('')}</ul>
        ${round ? '' : `<button class="btn" style="margin-top:12px" data-do="add-dancers" data-id="${c.id}">${h(t('st_add_dancers'))}</button>`}
      </details></section>`;
  }

  const resultsUrl = () => `${TMSession.server()}/results.html?t=${encodeURIComponent(state.competition.public_slug)}`;

  /** iPad and iPhone never offer to install; say how. */
  const installHint = () => (/iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
    && !navigator.standalone && !window.Capacitor && !localStorage.getItem('tm_install_hint')
    ? `<div class="install"><span>${h(t('st_install'))}</span><button class="btn x" data-do="hide-install" aria-label="${h(t('st_back'))}">✕</button></div>` : '';

  function render() {
    const c = state.competition;
    const busy = state.categories.find((x) => x.rounds.length && x.rounds.at(-1).status !== 'closed');
    const html = `<h1>${h(c.name)}</h1><p class="muted">${h(c.event_date || '')}</p>${installHint()}
      <div class="board"><section class="people"><div class="card"><h2>${h(t('st_judges'))}</h2>
        ${state.judges.length ? `<ul class="list">${state.judges.map(judgeRow).join('')}</ul>` : `<p class="muted" style="margin-top:4px">${h(t('st_judges_empty'))}</p>`}
        <button class="btn" style="margin-top:12px" data-do="add-judges">${h(t('st_add_judge'))}</button></div></section>
      <section class="work">${state.categories.map((x) => categoryCard(x, busy)).join('')}
        <button class="btn big" style="margin-top:16px" data-do="add-category">${h(t('st_add_category'))}</button>
        <div class="card" style="margin-top:40px"><label class="switch"><input type="checkbox" data-do="public" ${c.results_public ? 'checked' : ''} />
        <span><b>${h(t('st_public'))}</b><br><span class="muted">${h(t('st_public_hint'))}</span></span></label>
        ${c.results_public ? `<div class="actions"><a class="btn" target="_blank" rel="noopener" href="${h(resultsUrl())}">${h(t('st_open'))}</a>
          <button class="btn main" data-do="share-results">${h(t('st_share'))}</button></div>` : ''}
        <p style="margin-top:20px"><a class="btn link" style="padding-left:0" href="/scrutineer.html">${h(t('st_advanced'))}</a></p></div></section></div>`;
    if (html === shown && main.dataset.view === 'open') return;
    shown = html;
    main.dataset.view = 'open';
    main.innerHTML = html;
  }

  main.addEventListener('toggle', (e) => {
    const key = e.target.dataset?.key;
    if (key) e.target.open ? opened.add(key) : opened.delete(key);
  }, true);

  async function share(text, url) {
    if (navigator.share) {
      try { await navigator.share({ text, ...(url ? { url } : {}) }); } catch (e) { if (e.name !== 'AbortError') fail(e); }
      return;
    }
    try {
      await navigator.clipboard.writeText(url || text);
      showToast(t('copied'), 'success');
    } catch { dialog(`<p style="overflow-wrap:anywhere;user-select:all">${h(url || text)}</p><div class="actions"><button class="btn" data-close>${h(t('st_back'))}</button></div>`); }
  }

  function invite(j) {
    const site = new URL(TMSession.server()).host;
    const d = dialog(`<h2>${h(j.name)}</h2><p class="muted">${h(tf('st_scan', { site }))}</p><img alt="QR" width="260" height="260" hidden />
      <div class="bib-paper judge-code">${showPasscode(j.passcode)}</div>
      <div class="actions"><button class="btn" data-close>${h(t('st_back'))}</button><button class="btn main" data-share>${h(t('st_share'))}</button></div>`);
    api(`/api/judges/${j.id}/qr?lang=${currentLang}`).then(({ src }) => {
      const img = d.querySelector('img');
      img.src = src;
      img.hidden = false;
    }, fail);
    d.querySelector('[data-share]').onclick = () => share(tf('st_invite', {
      name: j.name, tournament: state.competition.name, link: judgeLink(j.passcode, TMSession.server()),
    }));
  }

  const find = {
    judge: (id) => state.judges.find((j) => j.id === id),
    category: (id) => state.categories.find((c) => c.id === id),
    dancer: (id) => state.categories.flatMap((c) => c.dancers).find((d) => d.id === id),
  };
  const ACTIONS = {
    'hide-install': () => localStorage.setItem('tm_install_hint', '1'),
    invite: (id) => invite(find.judge(id)),
    'add-judges': () => formDialog(t('st_add_judge'), area('judges', 'st_judges', 'st_judges_hint', 4, ''), (f) => {
      if (!f.get('judges').trim()) throw new Error(t('st_need_name'));
      return api('/api/studio/judges', 'POST', { names: f.get('judges') });
    }),
    'add-category': () => formDialog(t('st_new_category'), categoryFields(), (f) => api('/api/studio/categories', 'POST', checkCategory(readCategory(f)))),
    'add-dancers': (id) => formDialog(t('st_add_dancers'), area('dancers', 'st_dancers', 'st_dancers_hint', 6, ''), (f) => {
      if (!f.get('dancers').trim()) throw new Error(t('st_need_dancers'));
      return api(`/api/studio/categories/${id}/dancers`, 'POST', { dancers: f.get('dancers') });
    }),
    'drop-judge': async (id) => { if (await asyncConfirm(tf('st_remove_judge', { name: find.judge(id).name }))) await api(`/api/judges/${id}`, 'DELETE'); },
    'drop-category': async (id) => { if (await asyncConfirm(tf('st_delete_category', { name: find.category(id).name }))) await api(`/api/categories/${id}`, 'DELETE'); },
    'drop-dancer': async (id) => { if (await asyncConfirm(tf('st_remove_dancer', { name: nameOf(find.dancer(id)) }))) await api(`/api/entries/${id}`, 'DELETE'); },
    start: (id) => api(`/api/studio/categories/${id}/start`, 'POST', {}),
    finish: (id) => api(`/api/studio/rounds/${id}/finish`, 'POST', {}),
    next: (id) => api(`/api/studio/rounds/${id}/next`, 'POST', {}),
    public: (_, el) => api('/api/studio/results-public', 'PUT', { on: el.checked }),
    'share-results': () => share(`${state.competition.name}. ${t('st_results')}: ${resultsUrl()}`),
  };
  main.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-do]');
    if (!el || el.disabled) return;
    if (el.tagName === 'BUTTON') el.disabled = true; // one tap, one action
    try { await ACTIONS[el.dataset.do](+el.dataset.id, el); } catch (err) { fail(err); shown = ''; }
    if (el.tagName === 'BUTTON') el.disabled = false;
    await refresh();
  });

  // ── Keeping up to date ────────────────────────────────────────────────
  async function load() {
    const next = await api('/api/studio');
    for (const round of (next?.categories || []).map((c) => c.rounds.at(-1))) {
      if (round?.status === 'closed' && !results.has(round.id)) results.set(round.id, await api(`/api/scrutineer/round/${round.id}/results`));
    }
    return next;
  }
  let turn = 0;
  async function refresh() {
    if (location.hash && location.hash !== '#') return;
    const mine = ++turn;
    try {
      const next = await load();
      if (mine !== turn || (location.hash && location.hash !== '#')) return;
      state = next;
      if (state) render(); else location.replace('#list');
    } catch (e) { console.error(e); if (!state) main.innerHTML = `<p class="muted">${h(e.message)}</p>`; }
  }

  let socket = null;
  let timer = null;
  /** Live events; opened again after switching tournaments. */
  function connect() {
    const old = socket;
    const ws = socket = tmSocket();
    old?.close();
    ws.onmessage = (e) => {
      if (['hello', 'judges:diagnostics', 'mark:update'].includes(JSON.parse(e.data).type)) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, 200);
    };
    ws.onclose = () => { if (socket === ws) setTimeout(() => { if (socket === ws) connect(); }, 3000); };
  }
  setInterval(() => { if (!document.hidden) refresh(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  function route() {
    main.dataset.view = '';
    window.scrollTo(0, 0);
    if (location.hash === '#new') showNew();
    else if (location.hash === '#list') showList().catch(fail);
    else refresh();
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('languageChanged', () => {
    const typed = location.hash === '#new' ? new FormData(main.querySelector('form')) : null;
    shown = '';
    route();
    if (!typed) return;
    for (const el of main.querySelector('form').elements) { // keep what was typed
      if (['checkbox', 'radio'].includes(el.type)) el.checked = typed.getAll(el.name).includes(el.value);
      else if (el.name) el.value = typed.get(el.name);
    }
  });
  document.getElementById('signOut').onclick = async () => { await TMSession.signOut(); location.href = '/'; };
  connect();
  route();
})();
