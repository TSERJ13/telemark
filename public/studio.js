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
  // [id, name, only for dances other than ballroom]
  const SYSTEMS = [['battle', 'st_battle', true], ['js3.0', 'st_points'], ['skating', 'st_skating'], ['grading', 'st_grading']];
  const WHO = { solo: 'st_solo', couple: 'st_couple', group: 'st_group' };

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
  const systems = (value, style) => SYSTEMS.map(([id, key, only]) => `<label class="option" ${only && !style ? 'hidden' : ''}><input type="radio" name="system" value="${id}" ${id === value ? 'checked' : ''} />
    <b>${h(t(key))}</b><span class="muted">${h(t(`${key}_hint`))}</span></label>`).join('');
  /** Ages typed in as numbers; used where no group fits. */
  const ageBoxes = (c, on) => `<div class="pair ages" ${on ? '' : 'hidden'}>${[['min_age', 'st_age_from', on && c.min_age ? c.min_age : ''], ['max_age', 'st_age_to', on && c.max_age < Programme.NONE ? c.max_age : '']]
    .map(([name, key, v]) => `<label class="field"><span>${h(t(key))}</span><input type="text" inputmode="numeric" maxlength="2" name="${name}" value="${v}" /></label>`).join('')}</div>`;
  function readAges(f) {
    const [from, to] = ['min_age', 'max_age'].map((k) => (f.get(k) || '').trim());
    const own = { min_age: Number(from || 0), max_age: to ? Number(to) : Programme.NONE };
    if (!(from || to) || ![from, to].every((x) => /^\d*$/.test(x)) || own.min_age > own.max_age) throw new Error('st_bad_ages');
    return own;
  }
  const groupsFor = (style) => (style ? [['st_ages_plain', Programme.STYLE_GROUPS]] : Programme.CHOICES);
  const groupTitle = (id) => Programme.groupName(id) || t('st_any_age');
  const agesFor = (id) => Programme.agesOf(id) || { min_age: 0, max_age: Programme.NONE };

  /** Change one category. */
  const categoryFields = (c) => {
    const style = Programme.isStyle(c.dances);
    const own = !c.age_group && Programme.hasAgeLimit(c);
    const lists = groupsFor(style);
    return `<fieldset><legend>${h(t('st_participants'))}</legend><div class="chips">
      ${radios('participants', Object.entries(WHO).filter(([k]) => k !== 'group' || style), c.participants)}</div></fieldset>
    <fieldset><legend>${h(t('st_ages'))}</legend>${style ? '' : `<p class="muted">${h(t('st_ages_hint'))}</p>`}
      ${lists.map(([title, ids], n) => `${style ? '' : `<p class="muted" style="margin-top:12px">${h(t(title))}</p>`}<div class="chips">
        ${ids.map((id) => ageChip(id, groupTitle(id), agesFor(id), !own && (c.age_group || '') === id)).join('')}
        ${n === lists.length - 1 ? `<label class="chip"><input type="radio" name="group" value="own" ${own ? 'checked' : ''} /><span>${h(t('st_own_ages'))}</span></label>` : ''}</div>`).join('')}
      ${ageBoxes(c, own)}</fieldset>
    ${style ? '' : `<fieldset><legend>${h(t('st_dances'))}</legend>${danceChips('dances', c.dances)}</fieldset>`}
    <fieldset><legend>${h(t('st_system'))}</legend>${style ? `<input type="hidden" name="dances" value="${h(c.dances[0])}" />` : ''}${systems(c.judging_system, style)}</fieldset>
    ${input('category', 'st_category_name', `value="${h(c.name)}"`)}`;
  };
  const danceChips = (name, on = []) => DANCES.map(([group, codes]) => `<p class="muted" style="margin-top:8px">${h(t(group))}</p><div class="chips">
    ${codes.map((d) => `<label class="chip"><input type="checkbox" name="${name}" value="${d}" ${on.includes(d) ? 'checked' : ''} /><span>${h(danceName(d))}</span></label>`).join('')}</div>`).join('');

  function chosenIn(f) {
    const group = f.get('group');
    return {
      participants: f.get('participants'), dances: f.getAll('dances'), age_group: group === 'own' ? '' : group,
      ...(group === 'own' ? readAges(f) : agesFor(group)), ...(f.get('system') ? { judging_system: f.get('system') } : {}), // none ticked: a system set in the advanced mode stays
    };
  }
  /** The name follows the choices until the organizer types another one. */
  function nameItself(form, name) {
    let last = name;
    form.addEventListener('change', (e) => {
      if (e.target.name === 'group') form.querySelector('.ages').hidden = e.target.value !== 'own';
      if (e.target.name === 'category') return;
      const box = form.elements.category;
      if (box.value.trim() && box.value !== last) return;
      try {
        const c = chosenIn(new FormData(form));
        box.value = last = c.dances.length ? Programme.nameOf(c) : '';
      } catch { /* the ages are not complete yet */ }
    });
  }
  function readCategory(f) {
    const c = { ...chosenIn(f), name: f.get('category').trim() };
    if (!c.participants) throw new Error('st_need_kind');
    if (!c.dances.length) throw new Error('st_need_dance');
    if (!c.name) throw new Error(`${t('st_category_name')}: ${t('st_need_name')}`);
    return c;
  }

  // ── A few questions, and the categories make themselves ───────────────
  const tick = (name, value, title, small = '', on = false) => `<label class="chip age"><input type="checkbox" name="${name}" value="${h(value)}" ${on ? 'checked' : ''} />
    <span>${h(title)}${small ? `<small>${h(small)}</small>` : ''}</span></label>`;
  const setName = (dances) => (dances.length === 5 ? t(dances[0] === 'W' ? 'st_standard' : 'st_latin') : tf('st_n_dances', { n: dances.length }));

  /** Questions about the categories; `had`: categories of the tournament, whose answers come ticked. */
  function questionsHtml(had = []) {
    const last = had.at(-1);
    const styles = new Set(had.filter((c) => Programme.isStyle(c.dances)).map((c) => c.dances[0]));
    const own = [...styles].filter((d) => d.startsWith('~'));
    return `
      <section data-q="what"><h2>${h(t('st_new_what'))}</h2><p class="muted">${h(t('st_new_what_hint'))}</p><div class="chips tiles">
        ${tick('ballroom', '1', t('st_ballroom'), t('st_ballroom_hint'), had.some((c) => !Programme.isStyle(c.dances)))}
        ${[...Programme.STYLES, ...own].map((d) => tick('style', d, danceName(d), '', styles.has(d))).join('')}</div>
        ${input('other', 'st_own_dance', `placeholder="${h(t('st_own_dance_example'))}" maxlength="30"`)}</section>
      <section data-q="how"><h2>${h(t('st_new_how'))}</h2>${systems('', true)}<input type="hidden" name="system_chosen" />
        <p class="muted" data-note="ballroom" style="margin-top:12px" hidden>${h(t('st_battle_ballroom'))}</p></section>
      <section data-q="who"><h2>${h(t('st_new_who'))}</h2><div class="chips">
        ${Object.entries(WHO).map(([k, key]) => tick('who', k, t(key), '', last ? last.participants === k : k === 'solo')).join('')}</div>
        <div data-for="ballroom"><h3 class="small">${h(t('st_sets'))}</h3><div class="chips">
          ${Programme.SETS.map((d, n) => tick('set', n, setName(d), Programme.shortDances(d))).join('')}${tick('set', 'own', t('st_own_set'))}</div>
          <div data-own-set hidden>${danceChips('dance')}</div>
          <h3 class="small">${h(t('st_ages'))}</h3><p class="muted">${h(t('st_ages_hint'))}</p>
          <div class="chips">${Programme.CHOICES.flatMap(([, ids]) => ids).map((id) => tick('group', id, groupTitle(id), yearsIn(agesFor(id)))).join('')}</div></div>
        <div data-for="style"><h3 class="small">${h(t('st_ages_plain'))}</h3><div class="chips">
          ${Programme.STYLE_GROUPS.map((id) => tick('styleGroup', id, groupTitle(id), yearsIn(agesFor(id)))).join('')}${tick('ownAges', '1', t('st_own_ages'))}</div>${ageBoxes()}</div></section>
      <section data-q="check"><h2>${h(t('st_new_check'))}</h2><div data-list></div></section>`;
  }
  /** Birth years for these ages; the date comes from the form of a new tournament. */
  const yearsIn = (ages) => yearsText(ages, Programme.yearOf(main.querySelector('form [name=date]')?.value || (location.hash === '#new' ? '' : state?.competition.event_date)));

  /** Reads the answers and keeps the list of categories up to date. Returns { list, check(question) }. */
  function followAnswers(form, had, changed) {
    const have = new Set(had.map((c) => c.name));
    const off = new Set(); // names the organizer unticked
    let list = [];
    const f = () => new FormData(form);
    const styles = () => {
      const typed = f().get('other').trim();
      return [...new Set([...f().getAll('style'), ...(typed ? [Programme.ownDance(typed)] : [])])].filter(Boolean);
    };
    const own = () => (f().get('ownAges') && styles().length ? readAges(f()) : null);
    const sets = () => f().getAll('set').map((n) => (n === 'own' ? Programme.DANCES.filter((d) => f().getAll('dance').includes(d)) : Programme.SETS[n])).filter((d) => d.length);
    const need = {
      what: () => {
        if (f().get('other').trim() && !Programme.ownDance(f().get('other'))) return 'st_bad_dance';
        return styles().length || f().get('ballroom') ? '' : 'st_need_dance';
      },
      how: () => '',
      who: () => {
        if (!f().getAll('who').length) return 'st_need_kind';
        if (f().get('ballroom') && !sets().length) return 'st_need_set';
        if (f().get('ballroom') && !f().getAll('group').length) return 'st_need_age';
        if (styles().length && !f().getAll('styleGroup').length && !f().get('ownAges')) return 'st_need_age';
        try { own(); } catch (e) { return e.message; }
        return '';
      },
      check: () => (picked().length ? '' : 'st_new_check_none'),
    };
    const picked = () => list.filter((c) => !have.has(c.name) && !off.has(c.name));

    function update() {
      const some = styles();
      const ballroom = !!f().get('ballroom');
      form.querySelector('[data-for=ballroom]').hidden = !ballroom;
      form.querySelector('[data-for=style]').hidden = !some.length;
      form.querySelector('[data-own-set]').hidden = !f().getAll('set').includes('own');
      form.querySelector('.ages').hidden = !f().get('ownAges');
      form.querySelector('[name=who][value=group]').closest('label').hidden = !some.length;
      const battle = form.querySelector('[name=system][value=battle]');
      battle.closest('label').hidden = !some.length;
      // until the organizer chooses: as last time with this dance, or the usual way
      if (!f().get('system_chosen') || (battle.checked && !some.length)) {
        const before = had.findLast((c) => (some.length ? c.dances[0] === some[0] : !Programme.isStyle(c.dances)))?.judging_system;
        const usual = SYSTEMS.some(([id]) => id === before) ? before : !some.length ? 'skating' : some.some((d) => Programme.BATTLE_STYLES.includes(d)) ? 'battle' : 'js3.0';
        form.querySelector(`[name=system][value="${usual}"]`).checked = true;
      }
      form.querySelector('[data-note=ballroom]').hidden = !(ballroom && battle.checked);
      let ages = null;
      try { ages = own(); } catch { /* not complete yet */ }
      const names = new Set();
      list = Programme.combine({
        styles: some, sets: ballroom ? sets() : [], who: f().getAll('who'), system: f().get('system'),
        groups: f().getAll('group'), styleGroups: f().getAll('styleGroup'), own: ages,
      }).filter((c) => !(c.participants === 'group' && !some.length) && !names.has(c.name) && names.add(c.name)); // the own ages belong to styles
      const box = form.querySelector('[data-list]');
      box.innerHTML = list.length ? `<p class="muted">${h(t('st_new_check_hint'))}</p><div class="pick">${list.map((c, n) => `<label><input type="checkbox" name="pick" value="${n}"
          ${have.has(c.name) ? 'disabled' : off.has(c.name) ? '' : 'checked'} /><span>${h(c.name)}<small>${h(have.has(c.name) ? t('st_generate_exists')
        : [yearsIn(c) && tf('st_born', { years: yearsIn(c) }), t(SYSTEMS.find(([id]) => id === c.judging_system)[1])].filter(Boolean).join(', '))}</small></span></label>`).join('')}</div>`
        : `<p class="muted">${h(t('st_new_check_none'))}</p>`;
      changed(picked());
    }
    form.addEventListener('change', (e) => {
      form.querySelector('.error').textContent = ''; // answered
      if (e.target.name === 'system') form.elements.system_chosen.value = '1';
      if (e.target.name === 'pick') {
        const { name } = list[e.target.value];
        if (e.target.checked) off.delete(name); else off.add(name);
        changed(picked());
      } else update();
    });
    form.addEventListener('input', (e) => { if (['other', 'min_age', 'max_age'].includes(e.target.name)) { form.querySelector('.error').textContent = ''; update(); } });
    update();
    return { update, picked, check: (q) => need[q]?.() || '' };
  }

  function addCategories() {
    let answers;
    const d = formDialog(t('st_add_categories'), `<div class="questions">${questionsHtml(state.categories)}</div>`, () => {
      for (const q of ['what', 'who', 'check']) { const problem = answers.check(q); if (problem) throw new Error(problem); }
      return api('/api/studio/categories/batch', 'POST', { categories: answers.picked() });
    });
    const button = d.querySelector('[type=submit]');
    answers = followAnswers(d.querySelector('form'), state.categories, (list) => {
      button.textContent = list.length ? tf('st_add_n', { n: list.length }) : t('st_add');
    });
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

  // ── New tournament: one question on a screen ─────────────────────────
  const QUESTIONS_NEW = ['basics', 'what', 'how', 'who', 'check'];
  let question = 0; // kept when the language changes
  function showNew() {
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    main.innerHTML = `<div class="narrow"><form novalidate class="questions one">
      <p class="muted" data-count></p><div class="bar-steps">${QUESTIONS_NEW.map(() => '<i></i>').join('')}</div>
      <section data-q="basics"><h2>${h(t('st_new_basics'))}</h2>
        ${input('name', 'tournament_name', `placeholder="${h(t('st_name_example'))}"`)}
        <div class="pair" style="margin-top:20px"><label class="field"><span>${h(t('event_date'))}</span><input type="date" name="date" value="${today}" /></label>
        ${input('location', 'st_location', `placeholder="${h(t('st_location_example'))}"`)}</div></section>
      ${questionsHtml()}
      <p class="error" role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-back>${h(t('st_back'))}</button><button type="submit" class="btn main"></button></div>
      <button type="button" class="btn link" data-later style="margin-top:8px">${h(t('st_later'))}</button></form></div>`;
    const form = main.querySelector('form');
    const error = form.querySelector('.error');
    const button = form.querySelector('[type=submit]');
    let answers;
    const label = () => {
      const last = question === QUESTIONS_NEW.length - 1;
      button.textContent = last ? tf('st_create_n', { n: answers?.picked().length || 0 }) : t('st_next_q');
    };
    const show = (n, focus = true) => {
      question = n;
      error.textContent = '';
      form.querySelectorAll('[data-q]').forEach((q) => { q.hidden = q.dataset.q !== QUESTIONS_NEW[n]; });
      form.querySelectorAll('.bar-steps i').forEach((x, i) => x.classList.toggle('on', i <= n));
      form.querySelector('[data-count]').textContent = tf('st_step_of', { n: n + 1, all: QUESTIONS_NEW.length });
      form.querySelector('[data-back]').hidden = !n;
      form.querySelector('[data-later]').hidden = QUESTIONS_NEW[n] !== 'what';
      label();
      if (!focus) return;
      window.scrollTo(0, 0);
      const title = form.querySelector(`[data-q="${QUESTIONS_NEW[n]}"] h2`);
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    };
    answers = followAnswers(form, [], label);
    form.elements.date.addEventListener('change', () => { // the birth years depend on the year
      const values = new FormData(form);
      const at = question;
      showNew();
      putBack(values);
      show(at, false);
    });
    const create = async (categories) => {
      const f = new FormData(form);
      await api('/api/studio/tournaments', 'POST', { name: f.get('name').trim(), event_date: f.get('date'), location: f.get('location'), registration: {}, categories });
      question = 0;
      state = null;
      chosen = null;
      connect();
      location.hash = '';
    };
    onSubmit(form, async (f) => {
      const q = QUESTIONS_NEW[question];
      if (q === 'basics' && !f.get('name').trim()) { form.elements.name.focus(); throw new Error(`${t('tournament_name')}: ${t('st_need_name')}`); }
      const problem = answers.check(q);
      if (problem) throw new Error(problem);
      if (question < QUESTIONS_NEW.length - 1) show(question + 1);
      else await create(answers.picked());
    });
    form.querySelector('[data-back]').onclick = () => show(question - 1);
    form.querySelector('[data-later]').onclick = async (e) => {
      e.target.disabled = true;
      try { await create([]); } catch (err) { error.textContent = t(err.message); e.target.disabled = false; }
    };
    show(question, false);
  }
  /** Keep what was typed when the form is drawn again. */
  function putBack(typed) {
    const form = main.querySelector('form');
    for (const el of form.elements) {
      if (!el.name || el.name === 'pick') continue;
      if (['checkbox', 'radio'].includes(el.type)) el.checked = typed.getAll(el.name).includes(el.value);
      else if (typed.has(el.name)) el.value = typed.get(el.name);
    }
    form.elements.other.dispatchEvent(new Event('input', { bubbles: true }));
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

  /** Who dances against whom; with votes once the round is counted. */
  const battleRows = (battles, kind) => `<ul class="list battles">${battles.map(({ heat, sides }) => `<li><small>${h(kind === 'final' ? t(heat === 1 ? 'st_r_final' : 'st_third_place') : tf('st_battle_n', { n: heat }))}</small>
    ${sides.map((s) => `<span class="entry ${s.won ? 'won' : ''}"><span class="num bib-paper">${s.number}</span><span>${h(nameOf(s))}${s.won ? ' ✓' : ''}</span>${sides.length > 1 && s.votes !== null ? `<b>${s.votes}</b>` : ''}</span>`).join('')}
    ${sides.length > 1 ? '' : `<span class="muted">${h(t('st_no_opponent'))}</span>`}</li>`).join('')}</ul>`;

  function resultList(round) {
    const r = results.get(round.id);
    if (!r) return '';
    if (r.battles && r.kind === 'recall') return battleRows(r.battles, round.kind);
    if (r.kind === 'recall') {
      return `<p style="margin-top:12px;font-weight:600">${h(t('st_goes_on'))}</p><ul class="list">
        ${r.rows.filter((x) => x.recalled).map((x) => `<li><span class="entry"><span class="num bib-paper">${x.number}</span>${h(nameOf(x))}</span></li>`).join('')}</ul>`;
    }
    const mark = (x) => (r.kind === 'grading' ? (x.grade ? t(`st_medal_${x.grade}`) : '—') : x.place);
    return `<ul class="list">${r.rows.map((x) => `<li><span class="entry"><span class="place ${x.place === 1 || x.grade === 'I' ? 'first' : ''}" ${r.kind === 'grading' ? 'style="font-size:16px;min-width:5.5em"' : ''}>${h(mark(x))}</span>${h(nameOf(x))}</span>
      <span class="num bib-paper">${x.number}</span></li>`).join('')}</ul>${r.battles ? battleRows(r.battles, round.kind) : ''}`;
  }

  const about = (c) => [c.participants && t(WHO[c.participants]), ...categoryFacts(Programme.isStyle(c.dances) ? { ...c, dances: [] } : c, state.competition.event_date)].filter(Boolean).join(' · ');
  const firstRound = (c) => (c.judging_system === 'grading' ? 'grading'
    : c.judging_system === 'battle' ? (c.dancers.length > 1 ? Programme.battleRound(c.dancers.length) : null)
    : c.dancers.length <= 8 ? 'final' : c.dancers.length <= 12 ? 'semifinal' : c.dancers.length <= 24 ? 'quarterfinal' : null);

  /** What a dancer wrote, in one line. */
  const answersOf = (d) => {
    const a = d.answers || {};
    const people = (a.people || []).map((p) => [p.birth_year, p.licence].filter(Boolean).join(', ')).filter(Boolean).join(' / ');
    return [people, a.members, a.studio || d.studio_name, a.coach, a.class, a.country, a.city, a.phone, a.email, a.note].filter(Boolean).join(' · ');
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
        + step('start', t('st_start'), c.dancers.length > (c.judging_system === 'battle' ? 1 : 0) ? blocked : t(c.judging_system === 'battle' ? 'error_battle_two' : 'st_need_dancers'))
        + (c.judging_system === 'battle' && c.dancers.length > 1 && state.judges.length && state.judges.length % 2 === 0 ? `<p class="muted" style="margin-top:8px">${h(t('st_battle_even'))}</p>` : '');
    } else if (running) {
      const judges = c.progress.judges;
      const late = judges.filter((j) => j.done < j.total);
      const recall = !['final', 'grading'].includes(round.kind);
      body = `${c.battles ? battleRows(c.battles, round.kind) : ''}<div class="progress">${judges.map((j) => `<span class="${j.done === j.total ? 'on' : ''}">${h(j.name)} ${j.done === j.total ? '✓' : `${j.done}/${j.total}`}</span>`).join('')}</div>
        ${step('finish', t(recall ? 'st_finish_recall' : 'st_finish_final'),
          !judges.length ? t('st_need_judge') : late.length ? tf('st_waiting_for', { names: late.map((j) => j.name).join(', ') }) : '')}`;
    } else {
      body = resultList(round);
      if (!finished) {
        const n = (results.get(round.id)?.rows || []).filter((x) => x.recalled).length;
        const battles = results.get(round.id)?.battles;
        body += step('next', tf('st_next', { round: roundName(c.judging_system === 'battle' ? Programme.battleRound(battles ? battles.length : n, true) : n <= 6 || round.kind === 'semifinal' ? 'final' : n <= 12 || round.kind === 'quarterfinal' ? 'semifinal' : 'quarterfinal') }), blocked);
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
      const ballroom = !some || state.categories.some((c) => !Programme.isStyle(c.dances));
      const add = `<div class="actions wrap-actions"><button class="btn ${some ? '' : 'main'}" data-do="add-category">${h(t('st_add_categories'))}</button>
        ${ballroom ? `<button class="btn" data-do="generate">${h(t('st_generate'))}</button>` : ''}</div>`;
      if (!some) return `<p class="card" style="font-size:18px">${h(t('st_categories_empty'))}</p>${add}`;
      return `${add}
        ${Programme.arrange(state.categories).map((s) => `<h2 class="part">${h(sectionName(s.id))}</h2>${s.categories.map((c) => `<section class="cat"><div class="row"><div><b>${c.no}. ${h(c.name)}</b>
          <p class="muted">${h([...categoryFacts(Programme.isStyle(c.dances) ? { ...c, dances: [] } : c, state.competition.event_date), ...SYSTEMS.filter(([id]) => id === c.judging_system).map(([, key]) => t(key))].filter(Boolean).join(', '))}</p></div>
          <div class="row" style="flex:none;gap:0">${c.rounds.length ? '' : `<button class="btn link" data-do="edit-category" data-id="${c.id}" aria-label="${h(`${t('st_edit')}: ${c.name}`)}">${h(t('st_edit'))}</button>`}
          <button class="btn x" data-do="drop-category" data-id="${c.id}" aria-label="${h(`${t('delete')}: ${c.name}`)}">✕</button></div></div>${c.dancers.length ? dancersOf(c) : ''}</section>`).join('')}`).join('')}
        <div class="actions wrap-actions"><button class="btn" data-do="schedule">${h(t('st_schedule'))}</button>
          <a class="btn" target="_blank" rel="noopener" href="/print/programme?lang=${currentLang}">${h(t('st_print_programme'))}</a></div>
        ${toStep('registration')}`;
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
    const shared = ['members', 'studio', 'coach', 'class', 'country', 'city', 'phone', 'email', 'note'];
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
    'add-category': addCategories,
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
    if (location.hash !== '#new') question = 0;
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
    putBack(typed);
  });
  document.getElementById('signOut').onclick = async () => { await TMSession.signOut(); location.href = '/'; };
  connect();
  route();
})();
