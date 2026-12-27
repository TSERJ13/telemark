/**
 * The organizer's page.
 *   #list, #new, #account            all tournaments; the questions that create one; the organizer's profile
 *   #overview, #categories, #participants, #judges, #timetable, #run, #results, #settings
 *                                    parts of the open tournament (SECTIONS)
 * In the competition part the server says what the next step is, and a
 * category shows one button for it.
 */
(() => {
  'use strict';
  const main = document.getElementById('main');
  const h = escapeHtml;
  const DANCES = [['st_standard', ['W', 'T', 'VW', 'F', 'Q']], ['st_latin', ['SB', 'CC', 'RU', 'PD', 'JI']]];
  // [id, name, only for dances other than ballroom]
  const SYSTEMS = [['battle', 'st_battle', true], ['js3.0', 'st_points'], ['skating', 'st_skating'], ['grading', 'st_grading']];
  const WHO = { solo: 'st_solo', couple: 'st_couple', group: 'st_group' };

  const SECTIONS = ['overview', 'categories', 'participants', 'timetable', 'judges', 'run', 'results', 'settings'];
  const cabinet = document.getElementById('cabinet');
  const side = document.getElementById('side');
  // What the registration form can ask, besides the name
  const QUESTIONS = ['birth_year', 'studio', 'coach', 'class', 'country', 'city', 'phone', 'email', 'licence', 'note'];

  let state = null;
  let onFloor = null;           // the category the organizer opened in the competition part
  const filter = { words: '', category: '' }; // of the participants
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
    return { update, picked, styles, check: (q) => need[q]?.() || '' };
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

  /** What every studio has entered and owes. */
  function byStudio() {
    const all = new Map();
    for (const c of state.categories) for (const d of c.dancers) {
      const name = d.studio_name || t('pf_no_studio');
      const x = all.get(name) || { people: new Set(), n: 0, fee: 0 };
      [d.name1, d.name2].filter(Boolean).forEach((p) => x.people.add(p));
      x.n += 1;
      x.fee += Number(c.entry_fee) || 0;
      all.set(name, x);
    }
    const fees = [...all.values()].some((x) => x.fee);
    return `<h2 class="group-title">${h(t('pf_by_studio'))}</h2><table class="grid studios"><thead><tr><th>${h(t('rg_studio'))}</th><th class="end">${h(t('pf_dancers'))}</th><th class="end">${h(t('pf_entries'))}</th>${fees ? `<th class="end">${h(t('rg_fee'))}</th>` : ''}</tr></thead><tbody>
      ${[...all].sort((a, b) => b[1].n - a[1].n).map(([name, x]) => `<tr><td class="wide"><b>${h(name)}</b></td><td class="end">${x.people.size}</td><td class="end">${x.n}</td>${fees ? `<td class="end">${x.fee}</td>` : ''}</tr>`).join('')}</tbody></table>`;
  }
  /** The last day to register, saved by its own button: a date typed by hand is complete only when the person says so. */
  const deadlineForm = (r) => `<form class="deadline" data-form="deadline"><label class="field"><span>${h(t('st_deadline'))}</span><small>${h(t('st_deadline_hint'))}</small>
    <input type="date" name="deadline" min="2020-01-01" max="2100-12-31" value="${h(r.deadline || '')}" /></label><button type="submit" class="btn">${h(t('st_save'))}</button><p class="error" role="alert"></p></form>`;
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
  let reached = 0;  // the furthest question that was opened
  /** The tournament so far: every line leads back to its question. */
  function posterHtml(form, answers) {
    const f = new FormData(form);
    const list = (...items) => items.flat().filter(Boolean).join(', ');
    const n = answers?.picked().length || 0;
    const lines = [
      ['what', 'st_poster_dances', list(f.get('ballroom') && t('st_ballroom'), (answers?.styles() || []).map(danceName))],
      ['how', 'pf_judging', list(t(SYSTEMS.find(([id]) => id === f.get('system'))?.[1] || ''), f.get('system') === 'battle' && f.get('ballroom') && t('st_skating'))], // no battles in ballroom
      ['who', 'st_poster_who', list(f.getAll('who').filter((k) => !form.querySelector(`[name=who][value=${k}]`).closest('label').hidden).map((k) => t(WHO[k])),
        f.get('ballroom') ? f.getAll('group').map(groupTitle) : [], answers?.styles().length ? f.getAll('styleGroup').map(groupTitle) : [])],
      ['check', 'pf_categories', n ? String(n) : ''],
    ];
    const line = ([q, label, value]) => {
      const at = QUESTIONS_NEW.indexOf(q);
      return `<li><button type="button" data-go="${at}" ${at > reached ? 'disabled' : ''} ${at === question ? 'aria-current="step"' : ''}><small>${h(t(label))}</small>${at <= reached && value ? `<span>${h(value)}</span>` : ''}</button></li>`;
    };
    return `<button type="button" class="poster-top" data-go="0" ${question ? '' : 'aria-current="step"'}><b class="${f.get('name').trim() ? '' : 'blank'}">${h(f.get('name').trim() || t('tournament_name'))}</b>
      <span>${h(list(dayText(f.get('date')), f.get('location').trim()))}</span></button><ol>${lines.map(line).join('')}</ol>`;
  }
  function showNew(day) {
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    main.innerHTML = `<div class="creator"><form novalidate class="questions one">
      <p class="muted" data-count></p><div class="bar-steps">${QUESTIONS_NEW.map(() => '<i></i>').join('')}</div>
      <section data-q="basics"><h2>${h(t('st_new_basics'))}</h2>
        ${input('name', 'tournament_name', `placeholder="${h(t('st_name_example'))}"`)}
        <div class="pair" style="margin-top:20px"><label class="field"><span>${h(t('event_date'))}</span><input type="date" name="date" value="${day || today}" /></label>
        ${input('location', 'st_location', `placeholder="${h(t('st_location_example'))}"`)}</div></section>
      ${questionsHtml()}
      <p class="error" role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-back>${h(t('st_back'))}</button><button type="submit" class="btn main"></button></div>
      <button type="button" class="btn link" data-later style="margin-top:8px">${h(t('st_later'))}</button></form><aside class="poster" aria-label="${h(t('st_poster'))}"></aside></div>`;
    const form = main.querySelector('form');
    const error = form.querySelector('.error');
    const button = form.querySelector('[type=submit]');
    const poster = main.querySelector('.poster');
    let answers;
    const label = () => {
      poster.innerHTML = posterHtml(form, answers);
      const last = question === QUESTIONS_NEW.length - 1;
      button.textContent = last ? tf('st_create_n', { n: answers?.picked().length || 0 }) : t('st_next_q');
    };
    const year = Programme.yearOf(form.elements.date.value);
    const show = (n, focus = true) => {
      if (n && Programme.yearOf(form.elements.date.value) !== year) { // the birth years depend on the year
        const values = new FormData(form);
        question = n;
        showNew(values.get('date'));
        putBack(values);
        return;
      }
      question = n;
      reached = Math.max(reached, n);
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
    form.addEventListener('input', (e) => { if (['name', 'location', 'date'].includes(e.target.name)) label(); });
    const problemIn = (q) => (q === 'basics' && !form.elements.name.value.trim() ? `${t('tournament_name')}: ${t('st_need_name')}` : answers.check(q));
    poster.onclick = (e) => {
      const go = e.target.closest('[data-go]');
      if (!go) return;
      // forward only past questions that are answered
      let n = Math.min(question, +go.dataset.go);
      while (n < +go.dataset.go && !problemIn(QUESTIONS_NEW[n])) n += 1;
      show(n);
      if (n < +go.dataset.go) error.textContent = t(problemIn(QUESTIONS_NEW[n]));
    };
    const create = async (categories) => {
      const f = new FormData(form);
      await api('/api/studio/tournaments', 'POST', { name: f.get('name').trim(), event_date: f.get('date'), location: f.get('location'), registration: {}, categories });
      question = reached = 0;
      state = null;
      onFloor = null;
      connect();
      location.hash = 'overview';
    };
    onSubmit(form, async () => {
      const q = QUESTIONS_NEW[question];
      const problem = problemIn(q);
      if (problem && q === 'basics') form.elements.name.focus();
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

  /** How long until the day of the tournament, in words. */
  function daysLeft(iso) {
    if (!iso) return '';
    const n = Math.round((new Date(`${iso}T12:00`) - new Date().setHours(12, 0, 0, 0)) / 864e5);
    return n < 0 ? '' : n === 0 ? t('st_today') : n === 1 ? t('st_tomorrow') : tf('st_days_left', { n });
  }

  // ── All tournaments ───────────────────────────────────────────────────
  async function showList() {
    const all = await api('/api/competitions');
    if (location.hash !== '#list') return;
    const past = all.filter((c) => c.phase === 'over');
    const coming = all.filter((c) => c.phase !== 'over').reverse();
    const next = coming.find((c) => c.phase === 'live') || coming.find((c) => c.event_date) || coming[0] || past.shift();
    const tag = (c) => `<span class="tag ${c.phase}">${h(t(`pf_phase_${c.phase}`))}</span>`;
    const row = (c) => `<li><a href="#overview" data-open="${c.id}">${dateBox(c.event_date)}
      <span><b>${h(c.name)}</b><small>${h([c.location, tf('pf_n_categories', { n: c.categories }), c.dancers && tf('pf_n_entries', { n: c.dancers })].filter(Boolean).join(', '))}</small></span>${['soon', 'over'].includes(c.phase) ? '' : tag(c)}</a></li>`; // the heading says the rest
    const group = (title, list) => (list.length ? `<h2 class="group-title">${h(t(title))}</h2><ul class="days">${list.map(row).join('')}</ul>` : '');
    main.innerHTML = `<div class="headline"><h1>${h(t('st_tournaments'))}</h1>${next ? `<a class="btn main" href="#new">${h(t('st_create'))}</a>` : ''}</div>
      ${next ? `<section class="next">${dateBox(next.event_date)}
        <div class="next-name">${tag(next)}<h2>${h(next.name)}</h2><p>${h([next.location, next.phase === 'over' || next.phase === 'live' ? '' : daysLeft(next.event_date)].filter(Boolean).join(', '))}</p></div>
        <dl>${[['pf_categories', next.categories], ['pf_participants', next.dancers], ['st_step_officials', next.judges]].map(([k, n]) => `<div><dd>${n}</dd><dt>${h(t(k))}</dt></div>`).join('')}</dl>
        <a class="btn" href="#overview" data-open="${next.id}" aria-label="${h(`${t('st_open')}: ${next.name}`)}">${h(t('st_open'))}</a></section>
      ${group('pf_filter_soon', coming.filter((c) => c !== next))}${group('pf_filter_over', past)}`
    : `<div class="empty"><p>${h(t('st_none'))}</p><a class="btn main" href="#new">${h(t('st_create'))}</a></div>`}`;
    main.querySelectorAll('[data-open]').forEach((b) => {
      b.onclick = async (e) => {
        e.preventDefault(); // first the server opens it, then the page
        try {
          await api('/api/active-competition', 'POST', { id: +b.dataset.open });
          state = null;
          onFloor = null;
          connect();
          location.hash = 'overview';
        } catch (e) { fail(e); }
      };
    });
  }

  // ── Profile ───────────────────────────────────────────────────────────
  /** The name and email, also for the bar on top. */
  async function whoAmI() {
    const me = await api('/api/me');
    localStorage.setItem('telemark_name', me.name || '');
    localStorage.setItem('telemark_scrutineer_email', me.email);
    window.dispatchEvent(new Event('profileChanged'));
    return me;
  }
  async function showAccount() {
    const me = await whoAmI();
    if (location.hash !== '#account') return;
    main.innerHTML = `<div class="profile"><h1>${h(t('pr_title'))}</h1>
      <form id="nameForm"><h2>${h(t('pr_about'))}</h2>${input('display_name', 'your_name', `required autocomplete="name" value="${h(me.name || '')}"`)}
        <label class="field"><span>${h(t('email'))}</span><input type="email" value="${h(me.email)}" readonly /></label>
        <p class="error" role="alert"></p><button type="submit" class="btn main">${h(t('st_save'))}</button></form>
      <form id="passwordForm"><h2>${h(t('pr_password'))}</h2>${me.isAdmin ? `<p>${h(t('error_admin_password'))}</p>` : `<p class="muted">${h(t('pr_password_hint'))}</p>
        <input type="email" autocomplete="username" value="${h(me.email)}" hidden />
        <label class="field"><span>${h(t('pr_password_now'))}</span><input type="password" name="current" required autocomplete="current-password" /></label>
        <label class="field"><span>${h(t('pr_password_new'))}</span><small>${h(t('password_rule'))}</small><input type="password" name="password" required minlength="10" maxlength="200" autocomplete="new-password" /></label>
        <p class="error" role="alert"></p><button type="submit" class="btn main">${h(t('pr_password_save'))}</button>`}</form></div>`;
    onSubmit(document.getElementById('nameForm'), async (f) => {
      await api('/api/account', 'PUT', Object.fromEntries(f));
      await whoAmI();
      showToast(t('pf_saved'), 'success');
    });
    if (me.isAdmin) return;
    const form = document.getElementById('passwordForm');
    onSubmit(form, async (f) => {
      await api('/api/account/password', 'POST', Object.fromEntries(f));
      form.reset();
      showToast(t('pr_password_saved'), 'success');
    });
  }

  // ── The open tournament ───────────────────────────────────────────────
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
  const dancersOf = (c) => `<details data-key="dancers-${c.id}" ${opened.has(`dancers-${c.id}`) ? 'open' : ''}><summary>${h(tf('st_count', { n: c.dancers.length }))}</summary>
    <ul class="list" style="margin-top:0">${c.dancers.map((d) => `<li><span class="entry">${d.start_number ? `<span class="num bib-paper">${d.start_number}</span>` : ''}<span>${h(nameOf(d))}</span></span></li>`).join('')}</ul></details>`;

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
        <h2>${h(c.name)}</h2><p class="muted">${h(about(c))}</p></div></div>
      <p class="state ${cls}" style="margin-top:8px">${h(t(status))}${running ? `: ${h(roundName(round.kind))}` : ''}</p>
      ${body}
      ${dancersOf(c)}</section>`;
  }

  const resultsUrl = () => `${TMSession.server()}/t/${state.competition.public_slug}#results`;
  const publicUrl = () => `${TMSession.server()}/t/${state.competition.public_slug}`;

  const registerUrl = () => `${TMSession.server()}/r/${state.competition.public_slug}${currentLang === 'en' ? '' : `?lang=${currentLang}`}`;

  /** By time where it is set, otherwise as in the programme. */
  const inOrder = () => {
    const at = (c) => (c.session_time ? `${c.starts_on || state.competition.event_date} ${c.session_time}` : '~');
    return Programme.arrange(state.categories).flatMap((s) => s.categories).sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.no - b.no));
  };
  const people = () => state.categories.reduce((n, c) => n + c.dancers.length, 0);
  const isOver = (c) => c.rounds.at(-1)?.status === 'closed' && ['final', 'grading'].includes(c.rounds.at(-1).kind);
  const running = () => state.categories.find((c) => c.rounds.length && c.rounds.at(-1).status !== 'closed');
  const over = () => state.categories.filter(isOver).length;
  const isPublic = () => state.competition.listed || state.competition.results_public || state.registration.opened;
  const link = (section, key, main = false) => `<a class="btn ${main ? 'main' : ''}" href="#${section}">${h(t(key))}</a>`;
  const button = (action, key, cls = '', id = '') => `<button class="btn ${cls}" data-do="${action}" ${id && `data-id="${id}"`}>${h(t(key))}</button>`;
  const title = (key, actions = '') => `<div class="headline"><h1>${h(t(key))}</h1>${actions && `<div class="actions">${actions}</div>`}</div>`;
  const empty = (key, action = '') => `<div class="empty"><p>${h(t(key))}</p>${action}</div>`;
  const tag = (c) => (isOver(c) ? `<span class="tag open">${h(t('st_finished'))}</span>` : c.rounds.length ? `<span class="tag live">${h(roundName(c.rounds.at(-1).kind))}</span>` : `<span class="tag">${h(t('st_waiting'))}</span>`);
  const agesText = (c) => (Programme.hasAgeLimit(c) ? yearsText(c, year()) : t('st_any_age'));

  /** What is ready, and the first thing that is not. */
  function todo() {
    const { categories, registration: reg, judges } = state;
    const started = categories.some((c) => c.rounds.length);
    const timed = categories.filter((c) => c.session_time).length;
    const list = [
      ['categories', categories.length > 0, categories.length ? tf('pf_n_categories', { n: categories.length }) : t('pf_todo_categories')],
      ['participants', !reg.open && people() > 0, reg.open ? `${t('st_reg_is_open')}: ${people()}` : people() ? `${t('st_reg_people')}: ${people()}` : t('pf_todo_participants')],
      ['timetable', categories.length > 0 && timed === categories.length, timed ? tf('pf_timed', { n: timed, all: categories.length }) : t('pf_todo_timetable'), true],
      ['judges', judges.length > 0, judges.length ? tf('pf_n_judges', { n: judges.length }) : t('pf_todo_judges')],
      ['run', categories.length > 0 && over() === categories.length, started ? tf('pf_over', { n: over(), all: categories.length }) : t('pf_todo_run')],
    ];
    const now = running() ? list[4] : list.find(([, ready, , optional]) => !ready && !optional);
    return `<ol class="todo">${list.map((x) => {
      const [section, ready, note] = x;
      return `<li class="${ready ? 'ready' : x === now ? 'now' : ''}"><div><b>${h(t(`pf_${section}`))}</b><small>${h(note)}</small></div>${link(section, ready ? 'st_open' : x === now ? 'pf_continue' : 'st_open', x === now)}</li>`;
    }).join('')}</ol>`;
  }

  const participantRow = (c, d) => {
    const about = answersOf(d);
    return `<tr data-words="${h(`${nameOf(d)} ${about} ${d.start_number || ''}`.toLowerCase())}" data-category="${c.id}">
      <td class="n">${d.start_number ? `<span class="num bib-paper">${d.start_number}</span>` : ''}</td>
      <td class="wide"><b>${h(nameOf(d))}</b>${about ? `<small>${h(about)}</small>` : ''}</td><td class="low">${h(c.name)}</td>
      <td class="end">${c.rounds.length ? '' : `<button class="btn x" data-do="drop-dancer" data-id="${d.id}" aria-label="${h(`${t('delete')}: ${nameOf(d)}`)}">✕</button>`}</td></tr>`;
  };
  const official = (j, chairman) => `<tr><td class="n"><b>${h(chairman ? '' : j.letter || '')}</b></td>
    <td class="wide"><b>${h(j.name)}</b><small>${chairman ? `${h(t('st_chairman'))}, ` : ''}<span class="${j.online ? 'on' : ''}">${h(t(j.online ? 'st_online' : 'st_offline'))}</span></small></td>
    <td><span class="pin bib-paper" title="PIN">${h(j.pin || '')}</span></td>
    <td class="end"><button class="btn small" data-do="invite" data-id="${j.id}" aria-label="${h(`${t('st_qr')}: ${j.name}`)}">QR</button>
      <button class="btn link" data-do="new-pin" data-id="${j.id}">${h(t('pf_new_pin'))}</button>
      <button class="btn x" data-do="drop-judge" data-id="${j.id}" aria-label="${h(`${t('delete')}: ${j.name}`)}">✕</button></td></tr>`;

  const VIEWS = {
    overview() {
      const c = state.competition;
      return `<div class="headline"><div><h1>${h(c.name)}</h1><p class="muted">${h([dayText(c.event_date), c.location].filter(Boolean).join(', '))}</p></div>${link('settings', 'pf_edit_info')}</div>
        ${todo()}
        <div class="halves"><section><h2>${h(t('pf_public_page'))}</h2><p class="muted">${h(t(c.listed ? 'pf_listed' : isPublic() ? 'pf_by_link' : 'pf_hidden'))}</p>
            ${isPublic() ? `<span class="link-box">${h(publicUrl())}</span>` : ''}
            <div class="actions wrap-actions" style="margin-top:12px">${c.listed ? '' : button('publish', 'pf_publish', 'main')}
              ${isPublic() ? `<a class="btn" target="_blank" rel="noopener" href="/t/${h(c.public_slug)}">${h(t('st_open'))}</a>${button('share-page', 'st_share')}` : ''}</div></section>
          <section><h2>${h(t('pf_tablet_code'))}</h2><p class="muted">${h(t('pf_tablet_code_hint'))}</p>
            <div class="code bib-paper">${h(c.join_code)}</div></section></div>`;
    },

    categories() {
      const some = state.categories.length;
      const ballroom = !some || state.categories.some((c) => !Programme.isStyle(c.dances));
      const tools = `${button('add-category', 'st_add_categories', 'main')}${ballroom ? button('generate', 'st_generate') : ''}`;
      if (!some) return `${title('st_categories')}<div class="empty"><p>${h(t('pf_categories_empty'))}</p><div class="actions wrap-actions" style="margin:0">${tools}</div></div>`;
      return `${title('st_categories', tools)}
        <table class="grid"><thead><tr><th class="n">№</th><th>${h(t('pf_category'))}</th><th>${h(t('st_ages'))}</th><th>${h(t('st_dances'))}</th><th>${h(t('pf_judging'))}</th><th>${h(t('pf_dancers'))}</th><th></th></tr></thead><tbody>
        ${Programme.arrange(state.categories).map((s) => `<tr class="group"><td colspan="7">${h(sectionName(s.id))}</td></tr>${s.categories.map((c) => `<tr class="cat"><td class="n muted">${c.no}</td>
          <td class="wide"><b>${h(c.name)}</b></td><td class="muted">${h(agesText(c))}</td><td class="muted" title="${h(c.dances.map(danceName).join(', '))}">${h(Programme.isStyle(c.dances) ? danceName(c.dances[0]) : Programme.shortDances(c.dances))}</td>
          <td class="muted">${h(t(SYSTEMS.find(([id]) => id === c.judging_system)?.[1] || 'st_advanced').replace(/ \(.*/, ''))}</td><td>${c.dancers.length || '<span class="muted">0</span>'}</td>
          <td class="end">${c.rounds.length ? tag(c) : `<button class="btn link" data-do="edit-category" data-id="${c.id}" aria-label="${h(`${t('st_edit')}: ${c.name}`)}">${h(t('st_edit'))}</button>`}
            <button class="btn x" data-do="drop-category" data-id="${c.id}" aria-label="${h(`${t('delete')}: ${c.name}`)}">✕</button></td></tr>`).join('')}`).join('')}</tbody></table>`;
    },

    participants() {
      const r = state.registration;
      if (!state.categories.length) return `${title('pf_participants')}${empty('st_reg_need_category', link('categories', 'st_add_categories', true))}`;
      const n = people();
      const late = !r.open && r.deadline && new Date(`${r.deadline}T23:59:59`) < new Date();
      const registration = `<div class="signup ${r.open ? 'open' : ''}"><div class="signup-top"><h2>${h(t('st_reg_link'))}</h2><span class="tag ${r.open ? 'open' : ''}">${h(t(r.open ? 'st_reg_is_open' : r.opened ? 'st_reg_is_closed' : 'st_reg_not_yet'))}</span></div>
        <p>${h(late ? tf('st_reg_late', { day: dayText(r.deadline) }) : t(r.open ? 'st_reg_send' : 'st_reg_link_off'))}${r.open && r.deadline ? ` ${h(tf('st_reg_last_day', { day: dayText(r.deadline) }))}` : ''}</p>
        <div class="signup-link"><span class="link-box">${h(registerUrl())}</span>${r.open ? button('copy-registration', 'st_copy_link', 'main') : button('open-registration', 'st_reg_open', 'main')}</div>
        <div class="actions">${r.open ? `${button('share-registration', 'st_share')}${button('qr-registration', 'st_qr')}<a class="btn" target="_blank" rel="noopener" href="${h(registerUrl())}">${h(t('st_reg_view'))}</a>` : ''}<a class="btn" href="#settings">${h(t('st_reg_ask'))}</a>${r.open ? button('close-registration', 'st_reg_close') : ''}</div>${deadlineForm(r)}</div>`;
      return `${title('pf_participants', `${button('add-dancers', 'st_add_dancers')}${n ? button('download', 'pf_excel') : ''}`)}
        ${registration}
        ${n ? `<div class="tools"><input type="search" data-filter="words" placeholder="${h(t('pf_search_dancer'))}" aria-label="${h(t('pf_search_dancer'))}" />
          <select data-filter="category" aria-label="${h(t('pf_category'))}"><option value="">${h(t('pf_all_categories'))} (${n})</option>${inOrder().map((c) => `<option value="${c.id}">${h(c.name)} (${c.dancers.length})</option>`).join('')}</select></div>
        <table class="grid"><thead><tr><th class="n">№</th><th>${h(t('st_name'))}</th><th>${h(t('pf_category'))}</th><th></th></tr></thead><tbody>
          ${inOrder().map((c) => c.dancers.map((d) => participantRow(c, d)).join('')).join('')}</tbody></table><p class="muted" data-none hidden style="margin-top:16px">${h(t('pf_nothing_found'))}</p>${byStudio()}` : empty(r.open ? 'st_reg_nobody' : 'pf_nobody')}`;
    },

    timetable() {
      if (!state.categories.length) return `${title('pf_timetable')}${empty('st_reg_need_category', link('categories', 'st_add_categories', true))}`;
      const cell = (c, key, label, attrs) => `<td><input ${attrs} aria-label="${h(`${t(label)}: ${c.name}`)}" name="${key}_${c.id}" /></td>`;
      return `<form data-form="programme" novalidate>${title('pf_timetable', `<a class="btn" target="_blank" rel="noopener" href="/print/programme?lang=${currentLang}">${h(t('st_print_programme'))}</a><button type="submit" class="btn main">${h(t('st_save'))}</button>`)}
        <p class="muted" style="margin-top:8px">${h(t('st_schedule_hint'))}</p><p class="error" role="alert"></p>
        <table class="grid"><thead><tr><th>${h(t('pf_category'))}</th><th>${h(t('st_day'))}</th><th>${h(t('st_time'))}</th><th>${h(t('st_fee'))}</th></tr></thead><tbody>
        ${inOrder().map((c) => `<tr><td class="wide low">${c.no}. ${h(c.name)}</td>
          ${cell(c, 'day', 'st_day', `type="date" value="${h(c.starts_on || state.competition.event_date || '')}"`)}
          ${cell(c, 'time', 'st_time', `type="time" value="${h(c.session_time || '')}"`)}
          ${cell(c, 'fee', 'st_fee', `type="text" inputmode="decimal" maxlength="9" placeholder="${h(t('st_fee'))}" value="${Number(c.entry_fee) || ''}"`)}</tr>`).join('')}</tbody></table></form>`;
    },

    judges() {
      const { judges, chairmen, competition: c } = state;
      return `${title('pf_judges', `${button('add-judges', 'st_add_judge', 'main')}${chairmen.length ? '' : button('add-chairman', 'st_add_chairman')}`)}
        <section class="tablet"><div><p class="muted">${h(t('pf_tablet_code'))}</p><div class="code bib-paper">${h(c.join_code)}</div></div>
          <div><ol><li>${h(tf('pf_tablet_1', { site: `${new URL(TMSession.server()).host}/judge` }))}</li><li>${h(tf('pf_tablet_2', { code: c.join_code }))}</li><li>${h(t('pf_tablet_3'))}</li></ol>
            <button class="btn small" style="margin-top:12px" data-do="tablet-qr">${h(t('st_qr'))}</button></div></section>
        ${judges.length + chairmen.length ? `<table class="grid"><thead><tr><th class="n"></th><th>${h(t('st_name'))}</th><th>PIN</th><th></th></tr></thead><tbody>
          ${judges.map((j) => official(j)).join('')}${chairmen.map((j) => official(j, true)).join('')}</tbody></table>` : empty('pf_judges_empty')}`;
    },

    run() {
      const list = inOrder();
      if (!list.length) return `${title('pf_run')}${empty('st_reg_need_category', link('categories', 'st_add_categories', true))}`;
      const busy = running();
      const c = list.find((x) => x.id === onFloor) || busy || list.find((x) => !isOver(x) && x.dancers.length) || list[0];
      return `${title('pf_run')}
        ${state.registration.open ? `<div class="notice"><p>${h(t('st_run_open'))}</p><div class="actions">${button('close-registration', 'st_reg_close', 'main')}</div></div>` : ''}
        ${state.judges.length ? '' : `<div class="notice"><p>${h(t('st_need_judge'))}</p><div class="actions">${link('judges', 'st_add_judge', true)}</div></div>`}
        <div class="floor"><ul class="queue">${list.map((x) => `<li><button data-floor="${x.id}" ${x === c ? 'aria-current="true"' : ''}>${h(x.name)}<small><span>${h([x.session_time, tf('st_count', { n: x.dancers.length })].filter(Boolean).join(', '))}</span>
            <span class="${isOver(x) ? 'on' : ''}">${h(isOver(x) ? '✓' : x.rounds.length ? roundName(x.rounds.at(-1).kind) : '')}</span></small></button></li>`).join('')}</ul>
          <div class="work">${categoryCard(c, busy)}</div></div>`;
    },

    results() {
      const c = state.competition;
      const done = inOrder().filter(isOver);
      return `${title('pf_results')}
        <div class="notice"><label class="switch"><input type="checkbox" data-do="public" ${c.results_public ? 'checked' : ''} /><span><b>${h(t('st_public'))}</b><br><span class="muted">${h(t('st_public_hint'))}</span></span></label>
          ${c.results_public ? `<div class="actions"><a class="btn" target="_blank" rel="noopener" href="/t/${h(c.public_slug)}#results">${h(t('st_open'))}</a>${button('share-results', 'st_share', 'main')}</div>` : ''}</div>
        ${done.length ? done.map((x) => `<section class="card"><div class="headline"><h2>${h(x.name)}</h2><a class="btn small" target="_blank" rel="noopener" href="/print/results/${x.rounds.at(-1).id}">${h(t('pf_print'))}</a></div>${resultList(x.rounds.at(-1))}</section>`).join('') : empty('pf_no_results')}`;
    },

    settings() {
      const c = state.competition;
      const r = state.registration;
      return `${title('pf_settings')}<div class="narrow">
        <form data-form="info" novalidate style="margin-top:20px">${input('name', 'tournament_name', `value="${h(c.name)}"`)}
          <div class="pair" style="margin-top:20px"><label class="field"><span>${h(t('event_date'))}</span><input type="date" name="event_date" value="${h(c.event_date || '')}" /></label>${input('location', 'st_location', `value="${h(c.location || '')}"`)}</div>
          <label class="field" style="margin-top:20px"><span>${h(t('pf_description'))}</span><small>${h(t('pf_description_hint'))}</small><textarea name="description" rows="5" maxlength="3000">${h(c.description || '')}</textarea></label>
          <p class="error" role="alert"></p><button type="submit" class="btn main" style="margin-top:16px">${h(t('st_save'))}</button></form>
        <section class="card"><label class="switch"><input type="checkbox" data-do="listed" ${c.listed ? 'checked' : ''} /><span><b>${h(t('pf_in_calendar'))}</b><br><span class="muted">${h(t('pf_in_calendar_hint'))}</span></span></label></section>
        <section class="card"><h2>${h(t('pf_form'))}</h2><p class="muted" style="margin:4px 0 16px">${h(t('st_form_hint'))}</p>
          ${questions(r.fields, r.asked, true)}
          ${deadlineForm(r)}
          <label class="switch" style="margin-top:28px"><input type="checkbox" data-set="list_public" ${r.list_public ? 'checked' : ''} /><span><b>${h(t('st_list_public'))}</b><br><span class="muted">${h(t('st_list_public_hint'))}</span></span></label></section>
        <section class="card"><h2>${h(t('st_advanced'))}</h2><p class="muted" style="margin-top:4px">${h(t('pf_advanced_hint'))}</p><a class="btn" style="margin-top:12px" href="/scrutineer.html">${h(t('st_open'))}</a></section></div>`;
    },
  };

  const FORMS = {
    deadline: (f) => api('/api/studio/registration', 'PUT', { deadline: f.get('deadline') || null }),
    programme: (f) => api('/api/studio/programme', 'PUT', {
      rows: state.categories.map((c) => ({ id: c.id, day: f.get(`day_${c.id}`) || null, time: f.get(`time_${c.id}`), fee: f.get(`fee_${c.id}`) })),
    }),
    info: (f) => {
      if (!f.get('name').trim()) throw new Error(`${t('tournament_name')}: ${t('st_need_name')}`);
      return api('/api/studio/tournament', 'PUT', Object.fromEntries(f));
    },
  };

  const section = () => (SECTIONS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
  const elsewhere = () => ['#new', '#list', '#account'].includes(location.hash);

  function menu() {
    const count = { categories: state.categories.length, participants: people(), judges: state.judges.length, run: state.categories.length ? `${over()}/${state.categories.length}` : '' };
    const html = `<nav><div class="of"><b>${h(state.competition.name)}</b><span>${h(dayText(state.competition.event_date))}</span></div>
      ${SECTIONS.map((s) => `<a href="#${s}" ${s === section() ? 'aria-current="page"' : ''}>${h(t(`pf_${s}`))}<small>${count[s] || ''}</small></a>`).join('')}</nav>`;
    if (side.dataset.html === html) return;
    const x = side.querySelector('nav')?.scrollLeft || 0;
    side.dataset.html = html;
    side.innerHTML = html;
    const nav = side.querySelector('nav');
    nav.scrollLeft = x;
    const now = nav.querySelector('[aria-current]');
    if (now.offsetLeft < nav.scrollLeft || now.offsetLeft + now.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = now.offsetLeft - 40;
  }

  /** Hide the rows the search does not match. */
  function applyFilter() {
    const box = main.querySelector('[data-filter=words]');
    if (!box) return;
    const category = main.querySelector('[data-filter=category]');
    box.value = filter.words;
    category.value = filter.category;
    if (category.selectedIndex < 0) category.value = filter.category = '';
    const words = filter.words.trim().toLowerCase();
    const rows = [...main.querySelectorAll('[data-words]')];
    rows.forEach((x) => { x.hidden = !x.dataset.words.includes(words) || (filter.category && x.dataset.category !== filter.category); });
    main.querySelector('[data-none]').hidden = rows.some((x) => !x.hidden);
  }
  main.addEventListener('input', (e) => {
    const key = e.target.dataset?.filter;
    if (key) { filter[key] = e.target.value; applyFilter(); }
    if (e.target.closest('[data-form]')) main.dataset.typed = '1'; // do not draw over what is not saved
  });

  function render() {
    cabinet.classList.add('inside');
    side.hidden = false;
    menu();
    if (main.dataset.typed && main.dataset.view === section()) return;
    delete main.dataset.typed;
    const html = VIEWS[section()]();
    const active = main.contains(document.activeElement) ? document.activeElement : null;
    if (active?.type === 'date') return; // a date is being typed
    if (html === shown && main.dataset.view === section()) return;
    const searching = active?.dataset.filter === 'words' ? active.selectionStart : null;
    shown = html;
    main.dataset.view = section();
    main.innerHTML = html;
    applyFilter();
    if (searching !== null) { const box = main.querySelector('[data-filter=words]'); box?.focus(); box?.setSelectionRange(searching, searching); }
    main.querySelectorAll('[data-form]').forEach((form) => onSubmit(form, async (f) => {
      await FORMS[form.dataset.form](f);
      delete main.dataset.typed;
      shown = '';
      showToast(t('pf_saved'), 'success');
      await refresh();
    }));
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

  function tabletQr() {
    const d = dialog(`<h2>${h(state.competition.name)}</h2><p class="muted">${h(t('pf_tablet_qr'))}</p><img alt="QR" width="260" height="260" hidden />
      <div class="code bib-paper" style="display:block;text-align:center">${h(state.competition.join_code)}</div><div class="actions"><button class="btn" data-close>${h(t('st_back'))}</button></div>`);
    api('/api/studio/tablet-qr').then(({ src }) => { const img = d.querySelector('img'); img.src = src; img.hidden = false; }, fail);
  }

  function invite(j) {
    const text = state.chairmen.includes(j) ? 'st_invite_chairman' : 'st_invite';
    const d = dialog(`<h2>${h(j.name)}</h2><p class="muted">${h(t('pf_scan'))}</p><img alt="QR" width="260" height="260" hidden />
      <p style="text-align:center">${h(t('pf_tablet_code'))}: <b>${h(state.competition.join_code)}</b>, PIN: <b>${h(j.pin)}</b></p>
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
    'tablet-qr': tabletQr,
    'new-pin': async (id) => {
      const j = find.judge(id);
      if (await asyncConfirm(t('st_new_code_ask'))) await api(`/api/judges/${id}/update`, 'POST', { full_name: j.name, role: state.chairmen.includes(j) ? 'chairman' : 'judge', new_code: true });
    },
    publish: () => api('/api/studio/tournament', 'PUT', { listed: true }),
    listed: (_, el) => api('/api/studio/tournament', 'PUT', { listed: el.checked }),
    'share-page': () => share(state.competition.name, publicUrl()),
    'open-registration': async () => { await api('/api/studio/registration/open', 'POST', {}); showToast(t('st_reg_is_open'), 'success'); },
    'close-registration': async () => { if (await asyncConfirm(t('st_reg_close_ask'))) await api('/api/studio/registration/close', 'POST', {}); },
    'share-registration': () => share(tf('st_reg_message', { tournament: state.competition.name, link: registerUrl() })),
    'copy-registration': () => copy(registerUrl()),
    'qr-registration': registrationQr,
    download,
    'add-dancers': () => {
      const list = inOrder().filter((c) => !c.rounds.length);
      if (!list.length) throw new Error('pf_all_started');
      formDialog(t('st_add_dancers'), `<label class="field"><span>${h(t('pf_category'))}</span><select name="category" style="width:100%;margin-top:8px">${list.map((c) => `<option value="${c.id}" ${String(c.id) === filter.category ? 'selected' : ''}>${h(c.name)}</option>`).join('')}</select></label>
        ${area('dancers', 'st_dancers', 'st_dancers_hint', 6, '')}`, (f) => {
        if (!f.get('dancers').trim()) throw new Error(t('st_need_dancers'));
        return api(`/api/studio/categories/${f.get('category')}/dancers`, 'POST', { dancers: f.get('dancers') });
      });
    },
    'drop-judge': async (id) => { if (await asyncConfirm(tf(state.chairmen.some((c) => c.id === id) ? 'st_remove_dancer' : 'st_remove_judge', { name: find.judge(id).name }))) await api(`/api/judges/${id}`, 'DELETE'); },
    'drop-category': async (id) => { if (await asyncConfirm(tf('st_delete_category', { name: find.category(id).name }))) await api(`/api/categories/${id}`, 'DELETE'); },
    'drop-dancer': async (id) => { if (await asyncConfirm(tf('st_remove_dancer', { name: nameOf(find.dancer(id)) }))) await api(`/api/entries/${id}`, 'DELETE'); },
    start: (id) => { onFloor = id; return api(`/api/studio/categories/${id}/start`, 'POST', {}); },
    finish: async (id, el) => {
      el.textContent = t('st_counting');
      const { results: counted } = await api(`/api/studio/rounds/${id}/finish`, 'POST', {});
      results.set(id, counted); // comes with the answer, so it is on the screen at once
      const round = state.categories.flatMap((c) => c.rounds).find((r) => r.id === id);
      if (round) { round.status = 'closed'; turn++; render(); }
    },
    next: (id) => api(`/api/studio/rounds/${id}/next`, 'POST', {}),
    public: (_, el) => api('/api/studio/results-public', 'PUT', { on: el.checked }),
    'share-results': () => share(`${state.competition.name}. ${t('st_results')}: ${resultsUrl()}`),
  };
  main.addEventListener('change', async (e) => {
    const what = e.target.dataset?.set;
    if (!what) return;
    const value = what === 'fields' ? readQuestions((k) => main.querySelector(`[name="${k}"]:checked:not(:disabled)`)?.value ?? state.registration.fields[k.slice(4)])
      : e.target.checked;
    try { await api('/api/studio/registration', 'PUT', { [what]: value }); showToast(t('pf_saved'), 'success'); } catch (err) { fail(err); shown = ''; }
    await refresh();
  });
  main.addEventListener('click', async (e) => {
    const row = e.target.closest('[data-floor]');
    if (row) { onFloor = +row.dataset.floor; render(); return; }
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
    await Promise.all((next?.categories || []).map((c) => c.rounds.at(-1)).filter((round) => round?.status === 'closed' && !results.has(round.id))
      .map(async (round) => { results.set(round.id, await api(`/api/scrutineer/round/${round.id}/results`)); }));
    return next;
  }
  let turn = 0;
  let asking = null;
  let again = null;
  /**
   * One question at a time. Whoever needs news while one is on its way waits for
   * the next: answers are never thrown away because more judges have confirmed.
   */
  function refresh() {
    if (asking) return (again ||= asking.then(() => { again = null; return refresh(); }));
    asking = update().finally(() => { asking = null; });
    return asking;
  }
  async function update() {
    if (elsewhere()) return;
    const mine = turn;
    try {
      const next = await load();
      if (mine !== turn || elsewhere()) return; // the screen has moved on since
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
  setInterval(() => { if (!document.hidden && !asking) refresh(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  function route() {
    window.scrollTo(0, 0);
    if (location.hash !== '#new') question = reached = 0;
    if (elsewhere()) {
      main.dataset.view = '';
      cabinet.classList.remove('inside');
      side.hidden = true;
      if (location.hash === '#new') showNew(); else (location.hash === '#account' ? showAccount : showList)().catch(fail);
    } else {
      if (state) render();
      refresh();
    }
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('languageChanged', () => {
    const typed = location.hash === '#new' ? new FormData(main.querySelector('form')) : null;
    shown = '';
    delete main.dataset.typed;
    route();
    if (!typed) return;
    putBack(typed);
  });
  whoAmI().catch(() => {});
  connect();
  route();
})();
