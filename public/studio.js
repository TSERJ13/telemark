/**
 * Studio page: a tournament in four steps.
 *   #      the open tournament: categories, registration, judges, competition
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

  const STEPS = ['categories', 'registration', 'officials', 'run'];
  // What the registration form can ask, besides the name
  const QUESTIONS = ['birth_year', 'studio', 'coach', 'class', 'country', 'city', 'phone', 'email', 'licence', 'note'];

  let state = null;
  let chosen = null;            // the step the organizer opened; otherwise the next one to do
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
  const fail = (e) => showToast(t(e.message), 'error');
  const nameOf = (d) => [d.name1, d.name2].filter(Boolean).join(' & ');

  // ── Forms ─────────────────────────────────────────────────────────────
  const input = (name, label, attrs = '', hint = '') => `
    <label class="field"><span>${h(t(label))}</span>${hint ? `<small>${h(t(hint))}</small>` : ''}
      <input type="text" name="${name}" maxlength="120" ${attrs} /></label>`;
  const area = (name, label, hint, rows, sample) => `
    <label class="field"><span>${h(t(label))}</span><small>${h(t(hint))}</small>
      <textarea name="${name}" rows="${rows}" placeholder="${h(sample)}"></textarea></label>`;

  const radios = (name, options, value) => options.map(([id, key]) => `<label class="chip"><input type="radio" name="${name}" value="${id}" ${id === value ? 'checked' : ''} />
    <span>${h(t(key))}</span></label>`).join('');
  const year = () => Programme.yearOf(state.competition.event_date);
  const ageChip = (id, name, c, on) => `<label class="chip age"><input type="radio" name="group" value="${id}" ${on ? 'checked' : ''} />
    <span>${h(name)}<small>${h(yearsText(c, year()))}</small></span></label>`;
  /** Ages set before there were groups, or in the advanced mode. */
  const ownAges = (c) => !!c && !c.age_group && Programme.hasAgeLimit(c);
  /** `c`: the category being changed, if any. */
  const categoryFields = (c) => `
    <fieldset><legend>${h(t('st_participants'))}</legend><div class="chips">
      ${radios('participants', [['solo', 'st_solo'], ['couple', 'st_couple']], c ? c.participants : 'solo')}</div></fieldset>
    <fieldset><legend>${h(t('st_ages'))}</legend><p class="muted">${h(t('st_ages_hint'))}</p>
      ${ownAges(c) ? `<div class="chips">${ageChip('keep', t('st_ages_kept'), c, true)}</div>` : ''}
      ${Programme.CHOICES.map(([title, ids]) => `<p class="muted" style="margin-top:12px">${h(t(title))}</p><div class="chips">
        ${ids.map((id) => ageChip(id, Programme.groupName(id) || t('st_any_age'), Programme.agesOf(id) || { min_age: 0, max_age: 99 }, !ownAges(c) && (c?.age_group || '') === id)).join('')}</div>`).join('')}</fieldset>
    <fieldset><legend>${h(t('st_dances'))}</legend>
      ${DANCES.map(([group, codes]) => `<p class="muted" style="margin-top:8px">${h(t(group))}</p><div class="chips">
        ${codes.map((d) => `<label class="chip"><input type="checkbox" name="dances" value="${d}" ${c?.dances.includes(d) ? 'checked' : ''} /><span>${danceName(d)}</span></label>`).join('')}</div>`).join('')}
    </fieldset>
    <fieldset><legend>${h(t('st_system'))}</legend>
      ${SYSTEMS.map(([id, key]) => `<label class="option"><input type="radio" name="system" value="${id}" ${id === (c?.judging_system || 'skating') ? 'checked' : ''} />
        <b>${h(t(key))}</b><span class="muted">${h(t(`${key}_hint`))}</span></label>`).join('')}
    </fieldset>
    ${input('category', 'st_category_name', `placeholder="${h(t('st_category_example'))}" value="${h(c?.name)}"`)}`;

  const chosenIn = (f) => ({ participants: f.get('participants'), age_group: f.get('group') === 'keep' ? '' : f.get('group'), dances: f.getAll('dances') });
  /** The name follows the choices until the organizer types another one. */
  function nameItself(form, name) {
    let last = name;
    form.addEventListener('change', (e) => {
      if (e.target.name === 'category') return;
      const box = form.elements.category;
      if (box.value.trim() && box.value !== last) return;
      const c = chosenIn(new FormData(form));
      box.value = last = c.dances.length ? Programme.nameOf(c) : '';
    });
  }
  function readCategory(f) {
    const { age_group, ...rest } = chosenIn(f);
    const c = {
      ...rest, name: f.get('category').trim(),
      ...(f.get('group') === 'keep' ? {} : { age_group, min_age: 0, max_age: 99 }), // the server sets the ages of a group
      ...(f.get('system') ? { judging_system: f.get('system') } : {}), // none ticked: a system set in the advanced mode stays
    };
    if (!c.participants) throw new Error('st_need_kind');
    if (!c.dances.length) throw new Error('st_need_dance');
    if (!c.name) throw new Error(`${t('st_category_name')}: ${t('st_need_name')}`);
    return c;
  }

  /** Ready-made programme: tick, and all the categories are there. */
  function generate() {
    const have = new Set(state.categories.map((c) => c.name));
    const sections = Programme.arrange(Programme.TEMPLATE.map((c, i) => ({ ...c, i })));
    const d = formDialog(t('st_generate'), `<p class="muted">${h(t('st_generate_hint'))}</p>
      ${sections.map((s) => `<fieldset class="pick"><label class="pick-all"><input type="checkbox" data-all /><b>${h(sectionName(s.id))}</b></label>
        ${s.categories.map((c) => `<label><input type="checkbox" name="pick" value="${c.i}" ${have.has(c.name) ? 'disabled' : c.off ? '' : 'checked'} />
          <span>${h(c.name)}<small>${h(have.has(c.name) ? t('st_generate_exists') : [yearsText(c, year()), c.dances.map(danceName).join(', ')].filter(Boolean).join(' · '))}</small></span></label>`).join('')}</fieldset>`).join('')}
      <fieldset style="margin-top:24px"><legend>${h(t('st_basic_system'))}</legend><div class="chips">${radios('basic', [['skating', 'st_skating'], ['grading', 'st_grading']], 'skating')}</div></fieldset>`,
    (f) => api('/api/studio/categories/batch', 'POST', {
      categories: f.getAll('pick').map((i) => {
        const { off, ...c } = Programme.TEMPLATE[i];
        return { ...c, judging_system: /_basic$/.test(Programme.sectionOf(c)) ? f.get('basic') : 'skating' };
      }),
    }));
    const button = d.querySelector('[type=submit]');
    const count = () => {
      const n = d.querySelectorAll('[name=pick]:checked').length;
      button.textContent = tf('st_generate_n', { n });
      button.disabled = !n;
      d.querySelectorAll('.pick').forEach((s) => {
        const free = [...s.querySelectorAll('[name=pick]:not(:disabled)')];
        const on = free.filter((x) => x.checked).length;
        const all = s.querySelector('[data-all]');
        all.disabled = !free.length;
        all.checked = !!on && on === free.length;
        all.indeterminate = !!on && on < free.length;
      });
    };
    d.addEventListener('change', (e) => {
      if ('all' in e.target.dataset) e.target.closest('.pick').querySelectorAll('[name=pick]:not(:disabled)').forEach((x) => { x.checked = e.target.checked; });
      count();
    });
    count();
  }

  /** Day, time and fee of every category on one sheet. */
  function schedule() {
    const cell = (label, attrs) => `<label><small>${h(t(label))}</small><input ${attrs} /></label>`;
    formDialog(t('st_schedule'), `<p class="muted">${h(t('st_schedule_hint'))}</p>${Programme.arrange(state.categories).map((s) => `
      <h3 class="small">${h(sectionName(s.id))}</h3>${s.categories.map((c) => `<fieldset class="when"><legend>${c.no}. ${h(c.name)}</legend>
        ${cell('st_day', `type="date" name="day_${c.id}" value="${h(c.starts_on || state.competition.event_date || '')}"`)}
        ${cell('st_time', `type="time" name="time_${c.id}" value="${h(c.session_time || '')}"`)}
        ${cell('st_fee', `type="text" inputmode="decimal" maxlength="9" name="fee_${c.id}" value="${Number(c.entry_fee) || ''}"`)}</fieldset>`).join('')}`).join('')}`,
    (f) => api('/api/studio/programme', 'PUT', {
      rows: state.categories.map((c) => ({ id: c.id, day: f.get(`day_${c.id}`) || null, time: f.get(`time_${c.id}`), fee: f.get(`fee_${c.id}`) })),
    }), 'st_save');
  }

  /** What the registration form asks; `live` saves every change at once. */
  const questions = (fields, asked = {}, live = false) => QUESTIONS.map((q) => {
    const forced = asked[q] === 'required' && fields[q] !== 'required';
    return `<div class="ask" role="radiogroup" aria-label="${h(t(`rg_${q}`))}"><span>${h(t(`rg_${q}`))}${forced ? `<small>${h(t('st_ask_age'))}</small>` : ''}</span><div class="chips">
      ${[['', 'st_ask_no'], ['optional', 'st_ask_optional'], ['required', 'st_ask_required']].map(([v, key]) => `<label class="chip">
        <input type="radio" name="ask_${q}" value="${v}" ${v === ((forced ? asked : fields)[q] || '') ? 'checked' : ''} ${forced ? 'disabled' : ''} ${live ? 'data-set="fields"' : ''} /><span>${h(t(key))}</span></label>`).join('')}</div></div>`;
  }).join('');
  const readQuestions = (get) => Object.fromEntries(QUESTIONS.map((q) => [q, get(`ask_${q}`)]).filter(([, v]) => v));

  /** Run `save` on submit; an error stays under the form and keeps what was typed. */
  function onSubmit(form, save) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type=submit]');
      const error = form.querySelector('.error');
      button.disabled = true;
      error.textContent = '';
      try { await save(new FormData(form)); } catch (err) { error.textContent = t(err.message); }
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
  function formDialog(title, fields, save, button = 'st_add') {
    const d = dialog(`<form><h2 style="margin-bottom:20px">${h(title)}</h2>${fields}
      <p class="error" role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-close>${h(t('st_back'))}</button>
      <button type="submit" class="btn main">${h(t(button))}</button></div></form>`);
    onSubmit(d.querySelector('form'), async (f) => { await save(f); d.close(); await refresh(); });
    return d;
  }

  // ── New tournament ────────────────────────────────────────────────────
  function showNew() {
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    main.innerHTML = `<div class="narrow"><h1>${h(t('st_create'))}</h1><form>
      <section class="card">
        ${input('name', 'tournament_name', `placeholder="${h(t('st_name_example'))}"`)}
        <label class="field"><span>${h(t('event_date'))}</span><input type="date" name="date" value="${today}" /></label>
        ${input('location', 'st_location', `placeholder="${h(t('st_location_example'))}"`)}</section>
      <section class="card"><h2>${h(t('st_form_title'))}</h2><p class="muted" style="margin:4px 0 16px">${h(t('st_form_hint'))}</p>
        ${questions({ birth_year: 'required', studio: 'required' })}</section>
      <p class="error" role="alert"></p>
      <button type="submit" class="btn main big" style="margin-top:16px">${h(t('st_create'))}</button></form></div>`;
    onSubmit(main.querySelector('form'), async (f) => {
      const name = f.get('name').trim();
      if (!name) throw new Error(`${t('tournament_name')}: ${t('st_need_name')}`);
      await api('/api/studio/tournaments', 'POST', {
        name, event_date: f.get('date'), location: f.get('location'), registration: { fields: readQuestions((k) => f.get(k)) },
      });
      state = null;
      chosen = null;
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
          state = null;
          chosen = null;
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

  const about = (c) => [c.participants && t(c.participants === 'solo' ? 'st_solo' : 'st_couple'), ...categoryFacts(c, state.competition.event_date)].filter(Boolean).join(' · ');
  const firstRound = (c) => (c.judging_system === 'grading' ? 'grading'
    : c.dancers.length <= 8 ? 'final' : c.dancers.length <= 12 ? 'semifinal' : c.dancers.length <= 24 ? 'quarterfinal' : null);

  /** What a dancer wrote, in one line. */
  const answersOf = (d) => {
    const a = d.answers || {};
    const people = (a.people || []).map((p) => [p.birth_year, p.licence].filter(Boolean).join(', ')).filter(Boolean).join(' / ');
    return [people, a.studio || d.studio_name, a.coach, a.class, a.country, a.city, a.phone, a.email, a.note].filter(Boolean).join(' · ');
  };
  const dancerRows = (c) => c.dancers.map((d) => `<li><span class="entry">${d.start_number ? `<span class="num bib-paper">${d.start_number}</span>` : ''}
    <span>${h(nameOf(d))}<span class="sub">${h(answersOf(d))}</span></span></span>
    ${c.rounds.length ? '' : `<button class="btn x" data-do="drop-dancer" data-id="${d.id}" aria-label="${h(`${t('delete')}: ${nameOf(d)}`)}">✕</button>`}</li>`).join('');
  const dancersOf = (c) => `<details data-key="dancers-${c.id}" ${opened.has(`dancers-${c.id}`) ? 'open' : ''}><summary>${h(tf('st_count', { n: c.dancers.length }))}</summary>
    <ul class="list" style="margin-top:0">${dancerRows(c)}</ul>
    ${c.rounds.length ? '' : `<button class="btn" style="margin-top:12px" data-do="add-dancers" data-id="${c.id}">${h(t('st_add_dancers'))}</button>`}</details>`;

  function categoryCard(c, busy) {
    const round = c.rounds.at(-1);
    const closed = round?.status === 'closed';
    const running = round && !closed;
    const finished = closed && ['final', 'grading'].includes(round.kind);
    const [status, cls] = finished ? ['st_finished', 'done'] : round ? ['st_judging', 'now'] : ['st_waiting', ''];
    const step = (action, label, why) => `<button class="btn main big" style="margin-top:16px" data-do="${action}" data-id="${round && action !== 'start' ? round.id : c.id}" ${why ? 'disabled' : ''}>${h(label)}</button>
      ${why ? `<p class="muted" style="margin-top:8px">${h(why)}</p>` : ''}`;
    const blocked = state.registration.open ? t('error_rg_still_open') : busy && busy !== c ? tf('st_busy', { name: busy.name }) : state.judges.length ? '' : t('st_need_judge');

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
        <h3>${h(c.name)}</h3><p class="muted">${h(about(c))}</p></div></div>
      <p class="state ${cls}" style="margin-top:8px">${h(t(status))}${running ? `: ${h(roundName(round.kind))}` : ''}</p>
      ${body}
      ${dancersOf(c)}</section>`;
  }

  const resultsUrl = () => `${TMSession.server()}/results.html?t=${encodeURIComponent(state.competition.public_slug)}`;

  const registerUrl = () => `${TMSession.server()}/r/${state.competition.public_slug}${currentLang === 'en' ? '' : `?lang=${currentLang}`}`;

  /** By time where it is set, otherwise as in the programme. */
  const inOrder = () => {
    const at = (c) => (c.session_time ? `${c.starts_on || state.competition.event_date} ${c.session_time}` : '~');
    return Programme.arrange(state.categories).flatMap((s) => s.categories).sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.no - b.no));
  };
  const people = () => state.categories.reduce((n, c) => n + c.dancers.length, 0);
  /** The step to do next, until the organizer opens one. */
  function step() {
    const { categories, registration, judges } = state;
    if (chosen) return chosen;
    if (categories.some((c) => c.rounds.length)) return 'run';
    if (!categories.length) return 'categories';
    if (registration.open || (!registration.opened && !people())) return 'registration';
    return judges.length ? 'run' : 'officials';
  }
  const stepNote = {
    categories: () => String(state.categories.length || ''),
    registration: () => (state.registration.open ? `${t('st_reg_short_open')}: ${people()}` : state.registration.opened ? t('st_reg_short_closed') : t('st_reg_not_yet')),
    officials: () => String(state.judges.length || ''),
    run: () => {
      const over = state.categories.filter((c) => c.rounds.at(-1)?.status === 'closed' && ['final', 'grading'].includes(c.rounds.at(-1).kind)).length;
      return state.categories.length ? `${over}/${state.categories.length}` : '';
    },
  };
  const toStep = (s) => `<button class="btn main big" style="margin-top:32px" data-step="${s}">${h(tf('st_to_step', { step: t(`st_step_${s}`) }))}</button>`;

  const VIEWS = {
    categories: () => {
      const some = state.categories.length;
      const add = `<button class="btn big ${some ? '' : 'main'}" style="margin-top:16px" data-do="add-category">${h(t('st_add_category'))}</button>
        <button class="btn big" style="margin-top:12px" data-do="generate">${h(t('st_generate'))}</button>`;
      if (!some) return `<p class="card" style="font-size:18px">${h(t('st_categories_empty'))}</p>${add}`;
      return `<div class="actions wrap-actions"><button class="btn" data-do="schedule">${h(t('st_schedule'))}</button>
          <a class="btn" target="_blank" rel="noopener" href="/print/programme?lang=${currentLang}">${h(t('st_print_programme'))}</a></div>
        ${Programme.arrange(state.categories).map((s) => `<h2 class="part">${h(sectionName(s.id))}</h2>${s.categories.map((c) => `<section class="cat"><div class="row"><div><b>${c.no}. ${h(c.name)}</b>
          <p class="muted">${h(categoryFacts(c, state.competition.event_date).join(' · '))}</p></div>
          <div class="row" style="flex:none;gap:0">${c.rounds.length ? '' : `<button class="btn" data-do="edit-category" data-id="${c.id}">${h(t('st_edit'))}</button>`}
          <button class="btn x" data-do="drop-category" data-id="${c.id}" aria-label="${h(`${t('delete')}: ${c.name}`)}">✕</button></div></div>${dancersOf(c)}</section>`).join('')}`).join('')}
        ${add}${toStep('registration')}`;
    },

    registration() {
      const r = state.registration;
      const settings = `<h2>${h(t('st_form_title'))}</h2><p class="muted" style="margin:4px 0 16px">${h(t('st_form_hint'))}</p>
        ${questions(r.fields, r.asked, true)}
        <label class="field" style="margin-top:28px"><span>${h(t('st_deadline'))}</span><small>${h(t('st_deadline_hint'))}</small>
          <input type="date" data-set="deadline" value="${h(r.deadline || '')}" /></label>
        <label class="switch" style="margin-top:28px"><input type="checkbox" data-set="list_public" ${r.list_public ? 'checked' : ''} />
          <span><b>${h(t('st_list_public'))}</b><br><span class="muted">${h(t('st_list_public_hint'))}</span></span></label>`;
      if (!r.opened) {
        return `<section class="card">${settings}</section>
          <button class="btn main big" style="margin-top:32px" data-do="open-registration" ${state.categories.length ? '' : 'disabled'}>${h(t('st_reg_open'))}</button>
          <p class="muted" style="margin-top:12px">${h(t(state.categories.length ? 'st_reg_skip' : 'st_reg_need_category'))}</p>`;
      }
      return `<section class="card"><h2>${h(t(r.open ? 'st_reg_is_open' : 'st_reg_is_closed'))}${r.open && r.deadline ? ` ${h(tf('st_reg_until', { day: dayText(r.deadline) }))}` : ''}</h2>
          ${r.open ? `<p class="muted" style="margin-top:4px">${h(t('st_reg_send'))}</p><span class="link-box">${h(registerUrl())}</span>
            <div class="actions wrap-actions" style="margin-top:12px"><button class="btn main" data-do="share-registration">${h(t('st_share'))}</button>
              <button class="btn" data-do="copy-registration">${h(t('st_copy_link'))}</button><button class="btn" data-do="qr-registration">${h(t('st_qr'))}</button></div>`
    : `<button class="btn" style="margin-top:16px" data-do="open-registration">${h(t('st_reg_reopen'))}</button>`}</section>
        <section class="card"><div class="row" style="flex-wrap:wrap"><h2>${h(t('st_reg_people'))}: ${people()}</h2>
          ${people() ? `<button class="btn" data-do="download">${h(t('st_download'))}</button>` : ''}</div>
          ${inOrder().map((c) => `<h3 class="small">${h(c.name)}</h3>${c.dancers.length ? `<ul class="list">${dancerRows(c)}</ul>` : `<p class="muted">${h(t('st_reg_nobody'))}</p>`}`).join('')}</section>
        ${r.open ? `<button class="btn big" style="margin-top:24px" data-do="close-registration">${h(t('st_reg_close'))}</button>` : toStep('officials')}
        <details class="card" data-key="settings" ${opened.has('settings') ? 'open' : ''}><summary>${h(t('st_form_title'))}</summary>${settings}</details>`;
    },

    officials: () => `<section class="card"><h2>${h(t('st_chairman'))}</h2><p class="muted" style="margin-top:4px">${h(t('st_chairman_hint'))}</p>
        ${state.chairmen.length ? `<ul class="list">${state.chairmen.map(judgeRow).join('')}</ul>`
    : `<button class="btn" style="margin-top:12px" data-do="add-chairman">${h(t('st_add_chairman'))}</button>`}</section>
      ${judgesCard()}${state.judges.length ? toStep('run') : ''}`,

    run() {
      const c = state.competition;
      const busy = state.categories.find((x) => x.rounds.length && x.rounds.at(-1).status !== 'closed');
      return `<div class="board"><section class="people">${judgesCard()}</section>
        <section class="work">${state.registration.open ? `<div class="card"><p style="font-size:18px">${h(t('st_run_open'))}</p>
          <button class="btn main big" style="margin-top:16px" data-do="close-registration">${h(t('st_reg_close'))}</button></div>` : ''}
        ${state.categories.length ? inOrder().map((x) => categoryCard(x, busy)).join('') : `<div class="card"><p>${h(t('st_reg_need_category'))}</p></div>${toStep('categories')}`}
        <div class="card" style="margin-top:40px"><label class="switch"><input type="checkbox" data-do="public" ${c.results_public ? 'checked' : ''} />
        <span><b>${h(t('st_public'))}</b><br><span class="muted">${h(t('st_public_hint'))}</span></span></label>
        ${c.results_public ? `<div class="actions"><a class="btn" target="_blank" rel="noopener" href="${h(resultsUrl())}">${h(t('st_open'))}</a>
          <button class="btn main" data-do="share-results">${h(t('st_share'))}</button></div>` : ''}
        <p style="margin-top:20px"><a class="btn link" style="padding-left:0" href="/scrutineer.html">${h(t('st_advanced'))}</a></p></div></section></div>`;
    },
  };
  const judgesCard = () => `<div class="card"><h2>${h(t('st_judges'))}</h2>
    ${state.judges.length ? `<ul class="list">${state.judges.map(judgeRow).join('')}</ul>` : `<p class="muted" style="margin-top:4px">${h(t('st_judges_empty'))}</p>`}
    <button class="btn" style="margin-top:12px" data-do="add-judges">${h(t('st_add_judge'))}</button></div>`;

  function render() {
    const c = state.competition;
    const now = step();
    const html = `<h1>${h(c.name)}</h1><p class="muted">${h([dayText(c.event_date), c.location].filter(Boolean).join(', '))}</p>
      <nav class="steps-nav">${STEPS.map((s, i) => `<button data-step="${s}" ${s === now ? 'aria-current="step"' : ''}><b>${i + 1}. ${h(t(`st_step_${s}`))}</b><span>${h(stepNote[s]())}</span></button>`).join('')}</nav>
      ${now === 'run' ? VIEWS.run() : `<div class="narrow">${VIEWS[now]()}</div>`}`;
    if (main.contains(document.activeElement) && document.activeElement.type === 'date') return; // a date is being typed
    if (html === shown && main.dataset.view === 'open') return;
    shown = html;
    main.dataset.view = 'open';
    main.innerHTML = html;
  }

  main.addEventListener('toggle', (e) => {
    const key = e.target.dataset?.key;
    if (key) e.target.open ? opened.add(key) : opened.delete(key);
  }, true);

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('copied'), 'success');
    } catch { dialog(`<p style="overflow-wrap:anywhere;user-select:all">${h(text)}</p><div class="actions"><button class="btn" data-close>${h(t('st_back'))}</button></div>`); }
  }
  async function share(text, url) {
    if (navigator.share) {
      try { await navigator.share({ text, ...(url ? { url } : {}) }); } catch (e) { if (e.name !== 'AbortError') fail(e); }
      return;
    }
    await copy(url || text);
  }

  /** The list as a file Excel opens. */
  function download() {
    const person = (n) => [`rg_dancer_n:${n}`, `rg_birth_year:${n}`, `rg_licence:${n}`];
    const shared = ['studio', 'coach', 'class', 'country', 'city', 'phone', 'email', 'note'];
    const head = ['st_step_categories', 'st_number', ...person(1), ...person(2), ...shared.map((k) => `rg_${k}`)]
      .map((k) => { const [key, n] = k.split(':'); return key === 'rg_dancer_n' ? tf(key, { n }) : n === '2' ? `${t(key)} 2` : t(key); });
    const rows = state.categories.flatMap((c) => c.dancers.map((d) => {
      const a = d.answers || {};
      const [p = {}, q = {}] = a.people || [];
      return [c.name, d.start_number, d.name1, p.birth_year, p.licence, d.name2, q.birth_year, q.licence,
        ...shared.map((k) => a[k] ?? (k === 'studio' ? d.studio_name : ''))];
    }));
    const cell = (v) => {
      let x = String(v ?? '');
      if (/^[=@\t\r+-]/.test(x) && !/^\+?[\d\s()-]+$/.test(x)) x = `'${x}`; // text must not run as a formula
      return `"${x.replace(/"/g, '""')}"`;
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\ufeff${[head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }));
    a.download = `${state.competition.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'telemark'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  function registrationQr() {
    const d = dialog(`<h2>${h(state.competition.name)}</h2><p class="muted">${h(t('st_qr_hint'))}</p><img alt="QR" width="260" height="260" hidden />
      <div class="actions"><button class="btn" data-close>${h(t('st_back'))}</button><a class="btn main" download="registration-qr.png" hidden>${h(t('st_save'))}</a></div>`);
    api(`/api/studio/registration/qr?lang=${currentLang}`).then(({ src }) => {
      const img = d.querySelector('img');
      const save = d.querySelector('a');
      img.src = save.href = src;
      img.hidden = save.hidden = false;
    }, fail);
  }

  function invite(j) {
    const text = state.chairmen.includes(j) ? 'st_invite_chairman' : 'st_invite';
    const site = `${new URL(TMSession.server()).host}/judge`;
    const d = dialog(`<h2>${h(j.name)}</h2><p class="muted">${h(tf('st_scan', { site }))}</p><img alt="QR" width="260" height="260" hidden />
      <div class="bib-paper judge-code">${showPasscode(j.passcode)}</div>
      <div class="actions"><button class="btn" data-close>${h(t('st_back'))}</button><button class="btn main" data-share>${h(t('st_share'))}</button></div>`);
    api(`/api/judges/${j.id}/qr?lang=${currentLang}`).then(({ src }) => {
      const img = d.querySelector('img');
      img.src = src;
      img.hidden = false;
    }, fail);
    d.querySelector('[data-share]').onclick = () => share(tf(text, {
      name: j.name, tournament: state.competition.name, link: judgeLink(j.passcode, TMSession.server()),
    }));
  }

  const find = {
    judge: (id) => [...state.judges, ...state.chairmen].find((j) => j.id === id),
    category: (id) => state.categories.find((c) => c.id === id),
    dancer: (id) => state.categories.flatMap((c) => c.dancers).find((d) => d.id === id),
  };
  const ACTIONS = {
    invite: (id) => invite(find.judge(id)),
    'add-judges': () => formDialog(t('st_add_judge'), area('judges', 'st_judges', 'st_judges_hint', 4, ''), (f) => {
      if (!f.get('judges').trim()) throw new Error(t('st_need_name'));
      return api('/api/studio/judges', 'POST', { names: f.get('judges') });
    }),
    'add-chairman': () => formDialog(t('st_add_chairman'), input('name', 'st_name'), (f) => {
      if (!f.get('name').trim()) throw new Error('st_need_name');
      return api('/api/judges', 'POST', { full_name: f.get('name'), role: 'chairman' });
    }),
    'add-category': () => {
      const d = formDialog(t('st_new_category'), categoryFields(), (f) => api('/api/studio/categories', 'POST', readCategory(f)));
      nameItself(d.querySelector('form'), '');
    },
    'edit-category': (id) => {
      const c = find.category(id);
      const d = formDialog(c.name, categoryFields(c), (f) => api(`/api/studio/categories/${id}`, 'PUT', readCategory(f)), 'st_save');
      nameItself(d.querySelector('form'), Programme.nameOf(c));
    },
    generate,
    schedule,
    'open-registration': () => api('/api/studio/registration/open', 'POST', {}),
    'close-registration': async () => { if (await asyncConfirm(t('st_reg_close_ask'))) await api('/api/studio/registration/close', 'POST', {}); },
    'share-registration': () => share(tf('st_reg_message', { tournament: state.competition.name, link: registerUrl() })),
    'copy-registration': () => copy(registerUrl()),
    'qr-registration': registrationQr,
    download,
    'add-dancers': (id) => formDialog(t('st_add_dancers'), area('dancers', 'st_dancers', 'st_dancers_hint', 6, ''), (f) => {
      if (!f.get('dancers').trim()) throw new Error(t('st_need_dancers'));
      return api(`/api/studio/categories/${id}/dancers`, 'POST', { dancers: f.get('dancers') });
    }),
    'drop-judge': async (id) => { if (await asyncConfirm(tf(state.chairmen.some((c) => c.id === id) ? 'st_remove_dancer' : 'st_remove_judge', { name: find.judge(id).name }))) await api(`/api/judges/${id}`, 'DELETE'); },
    'drop-category': async (id) => { if (await asyncConfirm(tf('st_delete_category', { name: find.category(id).name }))) await api(`/api/categories/${id}`, 'DELETE'); },
    'drop-dancer': async (id) => { if (await asyncConfirm(tf('st_remove_dancer', { name: nameOf(find.dancer(id)) }))) await api(`/api/entries/${id}`, 'DELETE'); },
    start: (id) => api(`/api/studio/categories/${id}/start`, 'POST', {}),
    finish: (id) => api(`/api/studio/rounds/${id}/finish`, 'POST', {}),
    next: (id) => api(`/api/studio/rounds/${id}/next`, 'POST', {}),
    public: (_, el) => api('/api/studio/results-public', 'PUT', { on: el.checked }),
    'share-results': () => share(`${state.competition.name}. ${t('st_results')}: ${resultsUrl()}`),
  };
  main.addEventListener('change', async (e) => {
    const what = e.target.dataset?.set;
    if (!what) return;
    const value = what === 'fields' ? readQuestions((k) => main.querySelector(`[name="${k}"]:checked:not(:disabled)`)?.value ?? state.registration.fields[k.slice(4)])
      : what === 'deadline' ? e.target.value || null : e.target.checked;
    if (what === 'deadline') e.target.blur();
    try { await api('/api/studio/registration', 'PUT', { [what]: value }); } catch (err) { fail(err); shown = ''; }
    await refresh();
  });
  main.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-step]');
    if (go) {
      document.activeElement?.blur();
      chosen = go.dataset.step;
      render();
      if (!go.closest('.steps-nav')) window.scrollTo(0, 0);
      return;
    }
    const el = e.target.closest('[data-do]');
    if (!el || el.disabled) return;
    chosen ||= step(); // stay here: the next step opens when the organizer asks for it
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
