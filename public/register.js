/**
 * The page dancers open from the organizer's link. The server says what to ask
 * and checks everything again; this page only helps to fill it in.
 */
(() => {
  'use strict';
  const main = document.getElementById('main');
  const h = escapeHtml;
  const link = new URLSearchParams(location.search);
  const url = `/api/register/${encodeURIComponent(link.get('t') || '')}`;
  if (['en', 'ka', 'ru'].includes(link.get('lang')) && !localStorage.getItem('tm_lang')) setLanguage(link.get('lang'));

  const SHARED = ['studio', 'coach', 'class', 'country', 'city', 'phone', 'email', 'note'];
  const ATTRS = {
    birth_year: 'inputmode="numeric" maxlength="4"', licence: 'maxlength="40"', class: 'maxlength="40"', studio: 'maxlength="120"', coach: 'maxlength="120"',
    country: 'maxlength="60"', city: 'maxlength="60"', note: 'maxlength="500"',
    phone: 'maxlength="40" inputmode="tel" autocomplete="tel"', email: 'maxlength="200" inputmode="email" autocomplete="email" autocapitalize="off"',
  };
  let page = null;
  let problem = null;
  let done = null; // what was just sent, for the thank-you screen

  async function call(method, body) {
    const res = await fetch(url, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
      .catch(() => { throw new Error('st_offline_msg'); });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(res.status === 429 ? 'st_too_many' : data?.error || 'st_offline_msg');
    return data;
  }

  const field = (key, name = key) => (page.fields[key] ? `
    <label class="field"><span>${h(t(`rg_${key}`))}${page.fields[key] === 'optional' ? ` <small class="inline">${h(t('rg_optional'))}</small>` : ''}</span>
      <input type="text" name="${name}" ${ATTRS[key]} ${page.fields[key] === 'required' ? 'required' : ''} /></label>` : '');
  const person = (n, title) => `<div class="who" role="group" aria-label="${h(title || t('rg_dancer'))}">${title ? `<b class="who-title">${h(title)}</b>` : ''}
    <label class="field"><span>${h(t('rg_first'))}</span><input type="text" name="first${n}" maxlength="50" autocomplete="off" required /></label>
    <label class="field"><span>${h(t('rg_last'))}</span><input type="text" name="last${n}" maxlength="50" autocomplete="off" required /></label>
    ${field('birth_year', `birth_year${n}`)}${field('licence', `licence${n}`)}</div>`;

  /** "Solo 4-Dance Junior 1" -> "4 dances"; a name the organizer typed stays as it is. */
  function label(c) {
    const words = Programme.shortName(c).replace(/^\d+-Dance/, (x) => x.replace('-', '')).split(' ');
    const known = words.map((w) => {
      const n = /^(\d+)Dance$/.exec(w);
      return n ? tf(n[1] === '1' ? 'rg_n_dance' : n[1] < 5 ? 'rg_n_dances' : 'rg_n_many', { n: n[1] })
        : { Standard: t('st_standard'), Latin: t('st_latin'), Beginners: t('rg_beginners') }[w];
    });
    return known.every(Boolean) ? known.join(', ') : Programme.shortName(c);
  }
  const crew = () => `<div class="who" role="group" aria-label="${h(t('rg_group'))}">
    <label class="field wide"><span>${h(t('rg_team'))}</span><input type="text" name="team" maxlength="100" autocomplete="off" required /></label>
    <label class="field all"><span>${h(t('rg_members'))} <small class="inline">${h(t('rg_optional'))}</small></span><input type="text" name="members" maxlength="500" autocomplete="off" /></label></div>`;
  const LETTER = { W: 'W', T: 'T', VW: 'V', F: 'F', Q: 'Q', SB: 'S', CC: 'C', RU: 'R', PD: 'P', JI: 'J' };
  /** Categories as a sheet: a row each, a column for every dance, a dot where it is danced. */
  function sheet(list, own, ticked) {
    const dances = Programme.DANCES.filter((d) => list.some((c) => c.dances.includes(d)));
    const fees = list.some((c) => Number(c.entry_fee));
    const gap = (d) => (d === 'SB' || (d === dances.find((x) => Programme.DANCES.indexOf(x) > 4) && d !== dances[0]) ? 'latin' : '');
    const row = (c) => {
      const more = [Programme.groupName(c.age_group) !== own && Programme.shortName(c) !== c.name ? Programme.groupName(c.age_group)
        : Programme.isStyle(c.dances) && yearsText(c, page.year) && tf('st_born', { years: yearsText(c, page.year) }),
        c.session_time && [c.starts_on && c.starts_on !== page.event_date ? c.starts_on.split('-').reverse().slice(0, 2).join('.') : '', c.session_time].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      return `<label class="line"><input type="checkbox" name="category" value="${c.id}" ${ticked.has(String(c.id)) ? 'checked' : ''}
          aria-label="${h([c.name, ...categoryFacts(c, page.event_date)].join(', '))}" />
        <span class="what"><b>${h(label(c))}</b>${more ? `<small>${h(more)}</small>` : ''}</span>
        ${dances.map((d) => `<i class="${c.dances.includes(d) ? 'on' : ''} ${gap(d)}"></i>`).join('')}
        ${fees ? `<span class="fee">${Number(c.entry_fee) || ''}</span>` : ''}</label>`;
    };
    return `<div class="sheet" style="--n:${dances.length}"><div class="line top ${dances.length || fees ? '' : 'bare'}" aria-hidden="true"><span></span><span class="what"></span>
        ${dances.map((d) => `<span class="d ${gap(d)}">${LETTER[d]}</span>`).join('')}${fees ? `<span class="fee">${h(t('rg_fee'))}</span>` : ''}</div>
      ${Programme.arrange(list).flatMap((s) => s.categories).map(row).join('')}</div>
      <p class="key" ${dances.length ? '' : 'hidden'}>${dances.map((d) => `<span><b>${LETTER[d]}</b> ${h(danceName(d))}</span>`).join(' ')}</p>`;
  }

  function heading() {
    return `<h1>${h(page.name)}</h1><p class="muted">${h([dayText(page.event_date), page.location].filter(Boolean).join(', '))}${page.open && page.deadline && !done ? `. <b>${h(tf('rg_until', { day: dayText(page.deadline) }))}</b>` : ''}</p>`;
  }
  function board() {
    const lists = page.categories.filter((c) => c.dancers?.length);
    return lists.length ? `<section class="card"><h2>${h(t('st_reg_people'))}</h2>
      ${lists.map((c) => `<h3 class="small">${h(c.name)}</h3><ul class="list">${c.dancers.map((d) => `<li><span>${h([d.name1, d.name2].filter(Boolean).join(' & '))}</span>
        <span class="muted">${h(d.studio || '')}</span></li>`).join('')}</ul>`).join('')}</section>` : '';
  }

  function render() {
    document.title = page ? `${page.name} · ${t('rg_title')}` : 'Telemark';
    if (problem) { main.innerHTML = `<p style="font-size:20px">${h(t(problem))}</p>`; return; }
    if (!page) return;
    if (done) {
      main.innerHTML = `${heading()}<section class="card" role="status"><h2>${h(t('rg_done'))}</h2>
        <p style="font-size:20px;margin-top:12px"><b>${h(done.names)}</b></p>
        <ul class="list">${done.categories.map((c) => `<li>${h(c)}</li>`).join('')}</ul>
        <p class="muted" style="margin-top:12px">${h(t('rg_done_hint'))}</p>
        ${page.open ? `<button class="btn main big" style="margin-top:20px" id="another">${h(t('rg_another'))}</button>` : ''}</section>${board()}`;
      const again = document.getElementById('another');
      if (again) again.onclick = () => { const keep = done.shared; done = null; render(); fill(keep); main.querySelector('[name=first1], [name=team]').focus({ preventScroll: true }); window.scrollTo(0, 0); };
      return;
    }
    if (!page.open) { main.innerHTML = `${heading()}<section class="card"><h2>${h(t('error_rg_closed'))}</h2></section>${board()}`; return; }

    const free = page.categories.filter((c) => !c.started);
    const kinds = [['solo', 'rg_solo'], ['couple', 'rg_couple'], ['group', 'rg_group']]
      .filter(([k]) => free.some((c) => (c.participants ? c.participants === k : k !== 'group')));
    main.innerHTML = `${heading()}
      <form class="entry-form" novalidate>
        <div class="chips two" role="radiogroup" aria-label="${h(t('rg_kind'))}" ${kinds.length > 1 ? '' : 'hidden'}>${kinds.map(([k, name], i) => `
          <label class="chip"><input type="radio" name="kind" value="${k}" ${i ? '' : 'checked'} /><span>${h(t(name))}</span></label>`).join('')}</div>
        <div class="fields"><div id="people"></div>${SHARED.map((k) => field(k)).join('')}</div>
        <div id="categories" aria-live="polite"></div>
        <label class="switch"><input type="checkbox" name="consent" /><span>${h(t('rg_consent'))}</span></label>
        <div class="ticket"><p class="error" role="alert"></p><div class="row"><p id="summary"></p>
          <button type="submit" class="btn main">${h(t('rg_submit'))}</button></div></div>
      </form>${board()}`;
    const form = main.querySelector('form');
    const kind = () => form.elements.kind.value;

    function people() {
      const typed = Object.fromEntries(new FormData(form));
      form.querySelector('#people').innerHTML = kind() === 'group' ? crew() : kind() === 'couple'
        ? person(1, tf('rg_dancer_n', { n: 1 })) + person(2, tf('rg_dancer_n', { n: 2 })) : person(1, '');
      fill(typed);
    }
    /** Categories of this kind; if ages matter, only after the birth years and only those they fit. */
    function categories() {
      const ticked = new Set([...form.querySelectorAll('[name=category]:checked')].map((x) => x.value));
      const born = [...form.querySelectorAll('[name^=birth_year]')].map((x) => x.value.trim());
      const ages = born.length && born.every((y) => /^(19|20)\d\d$/.test(y) && y <= page.year) ? born.map((y) => page.year - y) : null;
      const all = free.filter((c) => (c.participants ? c.participants === kind() : kind() !== 'group'));
      const list = ages ? all.filter((c) => Programme.fits(c, ages)) : all;
      const own = ages && list.some((c) => !Programme.isStyle(c.dances)) ? Programme.groupName(Programme.groupOf(ages)) : '';
      const wait = born.length > 0 && !ages && all.some(Programme.hasAgeLimit);
      form.querySelector('#categories').innerHTML = `<h2>${h(t('rg_categories'))}${own ? `: ${h(own)}` : ''}</h2>
        <p class="muted">${h(t(wait ? (born.length > 1 ? 'rg_need_years' : 'rg_need_year') : list.length ? 'rg_tap' : 'rg_no_categories'))}</p>
        ${wait || !list.length ? '' : sheet(list, own, ticked)}`;
    }
    /** What is about to be sent, always in sight next to the button. */
    function summary() {
      const f = Object.fromEntries(new FormData(form));
      const names = f.team !== undefined ? f.team.trim() : [1, 2].map((n) => [f[`first${n}`], f[`last${n}`]].map((x) => (x || '').trim()).filter(Boolean).join(' ')).filter(Boolean).join(' & ');
      const picked = [...form.querySelectorAll('[name=category]:checked')].map((x) => free.find((c) => c.id === +x.value));
      const fee = picked.reduce((sum, c) => sum + Number(c.entry_fee || 0), 0);
      form.querySelector('#summary').innerHTML = `<b>${h(names)}</b><span>${h([tf('rg_chosen', { n: picked.length }), fee && tf('rg_total', { fee })].filter(Boolean).join(', '))}</span>`;
    }
    people();
    categories();
    summary();
    form.addEventListener('change', (e) => { if (e.target.name === 'kind') { people(); categories(); } summary(); });
    form.addEventListener('input', (e) => { if (e.target.name.startsWith('birth_year')) categories(); summary(); });
    form.onsubmit = (e) => { e.preventDefault(); send(form); };
  }

  /** Put typed values back into the form. */
  function fill(values) {
    const form = main.querySelector('form');
    for (const el of form?.elements || []) {
      if (el.name && el.type === 'text' && values[el.name] !== undefined) el.value = values[el.name];
    }
  }

  async function send(form) {
    const error = form.querySelector('.error');
    const button = form.querySelector('[type=submit]');
    const f = Object.fromEntries(new FormData(form));
    error.textContent = '';
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    const empty = [...form.querySelectorAll('input[required]')].filter((x) => !x.value.trim());
    if (empty.length) {
      empty.forEach((x) => x.setAttribute('aria-invalid', 'true'));
      error.textContent = t('error_rg_required');
      empty[0].focus();
      return;
    }
    const people = [1, 2].filter((n) => f[`first${n}`] !== undefined)
      .map((n) => ({ first: f[`first${n}`], last: f[`last${n}`], birth_year: f[`birth_year${n}`], licence: f[`licence${n}`] }));
    const shared = Object.fromEntries(SHARED.filter((k) => f[k] !== undefined && k !== 'note').map((k) => [k, f[k]]));
    button.disabled = true;
    try {
      const r = await call('POST', { ...shared, note: f.note, people, kind: f.kind, team: f.team, members: f.members, consent: f.consent === 'on', categoryIds: new FormData(form).getAll('category').map(Number) });
      done = { names: f.team?.trim() || people.map((p) => `${p.first.trim()} ${p.last.trim()}`).join(' & '), categories: r.categories, shared };
      page = await call('GET').catch(() => page);
      render();
      window.scrollTo(0, 0);
    } catch (e) {
      error.textContent = t(e.message);
      button.disabled = false;
    }
  }

  window.addEventListener('languageChanged', () => {
    const form = main.querySelector('form');
    const typed = form && new FormData(form);
    render();
    if (!typed || !main.querySelector('form')) return;
    const now = main.querySelector('form');
    const kind = now.querySelector(`[name=kind][value="${typed.get('kind')}"]`);
    if (kind && !kind.checked) { kind.checked = true; kind.dispatchEvent(new Event('change', { bubbles: true })); }
    fill(Object.fromEntries(typed));
    now.querySelector('[name^=birth_year]')?.dispatchEvent(new Event('input', { bubbles: true }));
    for (const el of now.elements) if (el.type === 'checkbox' && !el.disabled) el.checked = typed.getAll(el.name).includes(el.value);
    now.dispatchEvent(new Event('change'));
  });
  call('GET').then((p) => { page = p; }, (e) => { problem = e.message; }).then(render);
})();
