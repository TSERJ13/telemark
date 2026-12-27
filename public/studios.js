/** Dance studios: what Telemark does for them, signing up, the list, and the public page of one studio (?s=…). */
(() => {
  'use strict';
  const host = document.getElementById('studios');
  const h = escapeHtml;
  const slug = new URLSearchParams(location.search).get('s');
  const signedIn = !!TMSession.token();
  const get = async (url) => { const r = await fetch(url).catch(() => { throw new Error('st_offline_msg'); }); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; };

  // ── The demonstration: tap a dancer, and the categories that fit light up ──
  const YEAR = new Date().getFullYear();
  const PEOPLE = {
    en: ['Emma Reed', 'Leo Marsh', 'Ida Bloom', 'Max Ford'], ka: ['ელენე ლომიძე', 'ლუკა კაპანაძე', 'ნია ხარაძე', 'საბა მელაძე'], ru: ['Алиса Лебедева', 'Лев Зимин', 'Ника Котова', 'Марк Орлов'],
  };
  const AGES = [8, 11, 13, 17];
  const CATS = [['juv1', ['W', 'CC']], ['juv2', ['W', 'T', 'CC', 'JI']], ['jun1', ['W', 'T', 'Q']], ['jun12', ['CC', 'RU', 'JI']], ['youth', ['W', 'T', 'VW', 'F', 'Q']], ['kids', ['BR']], ['plus16', ['BR']]]
    .map(([age_group, dances]) => ({ age_group, dances, ...Programme.agesOf(age_group) }));
  let who = 0;
  const entered = new Set(['0-0']);
  function demo(focus) {
    const box = host.querySelector('#demo');
    const names = PEOPLE[PEOPLE[currentLang] ? currentLang : 'en'];
    const fits = (c) => Programme.fits(c, [AGES[who]]);
    box.innerHTML = `<section class="pad team" aria-label="${h(t('cl_tab_dancers'))}"><header><span>${h(t('sd_pick'))}</span></header>
        ${names.map((n, i) => { const count = [...entered].filter((x) => x.startsWith(`${i}-`)).length; return `<button data-who="${i}" aria-pressed="${i === who}"><b>${h(n)}</b><span>${YEAR - AGES[i]}</span>${count ? `<em>${count}</em>` : ''}</button>`; }).join('')}</section>
      <section class="sheet-paper fits"><p aria-live="polite"><b>${h(tf('sd_fits', { name: names[who].split(' ')[0] }))}</b></p>
        <ul>${CATS.map((c, i) => `<li class="${fits(c) ? 'yes' : ''}"><button data-cat="${i}" ${fits(c) ? '' : 'disabled'} aria-pressed="${entered.has(`${who}-${i}`)}"><i></i><b>${h(Programme.groupName(c.age_group))}</b><span>${h(Programme.isStyle(c.dances) ? danceName(c.dances[0]) : c.dances.map((d) => danceName(d)).join(', '))}</span></button></li>`).join('')}</ul>
        <p class="count">${h(tf('sd_entered', { n: entered.size }))}</p></section>`;
    if (focus) box.querySelector(focus)?.focus({ preventScroll: true });
  }

  const DAY = [['10:30', 27, 0, 'juv1', 1], ['11:15', 41, 1, 'juv2', 3], ['12:40', 58, 2, 'jun1', 2], ['15:20', 104, 3, 'youth', null]];
  const field = (id, key, extra) => `<label class="field"><span>${h(t(key))}</span><input id="${id}" name="${id}" ${extra} /></label>`;
  let list = null;

  function landing() {
    const names = PEOPLE[PEOPLE[currentLang] ? currentLang : 'en'];
    const typed = Object.fromEntries(new FormData(host.querySelector('#join') || undefined));
    host.innerHTML = `<section class="hero"><div class="stage"><div class="pitch"><h1>${h(t('sd_title'))}</h1><p>${h(t('sd_lead'))}</p>
        <a class="btn main big" href="${signedIn ? '/club.html' : '#join'}">${h(t(signedIn ? 'cl_title' : 'sd_start'))}</a></div><div class="demo" id="demo"></div></div></section>
      <section class="block match"><div><h2>${h(t('sd_day'))}</h2><p class="lead">${h(t('sd_day_text'))}</p></div>
        <ol aria-hidden="true">${DAY.map(([time, n, i, g, place]) => `<li><time>${time}</time><span class="bib-paper">${n}</span><div><b>${h(names[i])}</b><small>${h(Programme.groupName(g))}</small></div>${place ? `<strong class="${place === 1 ? 'first-place' : ''}">${place}<small>${h(t('sd_place'))}</small></strong>` : ''}</li>`).join('')}</ol></section>
      ${signedIn ? '' : `<section class="pocket join" id="join-place"><div><h2>${h(t('sd_form'))}</h2><p>${h(t('sd_form_text'))}</p></div>
        <form id="join" novalidate>${field('studio', 'cl_name', 'type="text" maxlength="120" required autocomplete="organization"')}<div class="pair">${field('city', 'rg_city', 'type="text" maxlength="60" autocomplete="address-level2"')}${field('person', 'your_name', 'type="text" maxlength="120" required autocomplete="name"')}</div>
          ${field('email', 'email', 'type="email" maxlength="200" required autocomplete="username" autocapitalize="off"')}<label class="field"><span>${h(t('password'))}</span><small>${h(t('password_rule'))}</small><input id="password" name="password" type="password" minlength="10" required autocomplete="new-password" /></label>
          <p class="error" role="alert"></p><button type="submit" class="btn main big">${h(t('sd_start'))}</button><a class="btn link" href="/#login=/club.html">${h(t('sd_have'))}</a></form></section>`}
      <section class="block directory" id="list"><h2>${h(t('sd_list'))}</h2><div></div></section>`;
    demo();
    directory();
    const form = host.querySelector('#join');
    if (!form) return;
    for (const el of form.elements) if (el.name && typed[el.name]) el.value = typed[el.name];
    form.onsubmit = (e) => { e.preventDefault(); join(form); };
  }
  function directory() {
    const box = host.querySelector('.directory > div');
    if (!list?.length) { box.innerHTML = `<p class="lead">${h(t(list ? 'sd_list_empty' : 'pf_loading'))}</p>`; return; }
    box.innerHTML = `${list.length > 6 ? `<input type="search" placeholder="${h(t('sd_find'))}" aria-label="${h(t('sd_find'))}" />` : ''}<ul>${list.map((s) => `<li data-words="${h(`${s.name} ${s.city || ''}`.toLowerCase())}"><a href="?s=${encodeURIComponent(s.slug)}"><b>${h(s.name)}</b><span>${h([s.city, s.country].filter(Boolean).join(', '))}</span><small>${s.tournaments ? h(tf('sd_n', { n: s.tournaments })) : ''}</small></a></li>`).join('')}</ul>`;
    const search = box.querySelector('input');
    if (search) search.oninput = () => box.querySelectorAll('li').forEach((li) => { li.hidden = !li.dataset.words.includes(search.value.trim().toLowerCase()); });
  }

  const ERRORS = { 'Enter a valid email address': 'st_bad_email', 'Password must be at least 10 characters': 'password_rule', 'An account with this email already exists': 'st_email_taken', 'Too many attempts. Try again in 15 minutes.': 'st_too_many', 'Registration is closed': 'st_registration_closed' };
  async function join(form) {
    const error = form.querySelector('.error');
    const button = form.querySelector('[type=submit]');
    const f = Object.fromEntries(new FormData(form));
    error.textContent = '';
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    const wrong = [...form.querySelectorAll('input')].filter((x) => !x.checkValidity() || (x.required && !x.value.trim()));
    if (wrong.length) {
      wrong.forEach((x) => x.setAttribute('aria-invalid', 'true'));
      error.textContent = t(!wrong[0].value.trim() ? 'error_rg_required' : wrong[0].type === 'email' ? 'st_bad_email' : 'password_rule');
      wrong[0].focus();
      return;
    }
    button.disabled = true;
    try {
      const res = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: f.email, password: f.password, display_name: f.person, studio: { name: f.studio, city: f.city } }) });
      const data = await res.json();
      if (!res.ok) throw new Error(ERRORS[data.error] || data.error);
      TMSession.set('organizer', data.token);
      localStorage.setItem('telemark_scrutineer_email', data.email);
      localStorage.setItem('telemark_name', data.name || '');
      location.href = '/club.html#dancers';
    } catch (e) {
      error.textContent = t(e instanceof TypeError ? 'st_offline_msg' : e.message);
      button.disabled = false;
    }
  }

  // ── One studio ────────────────────────────────────────────────────────
  let studio = null;
  let problem = null;
  function profile() {
    if (problem || !studio) { host.innerHTML = `<section class="block"><h1>${h(t(problem || 'pf_loading'))}</h1>${problem ? `<p class="lead"><a href="/studios.html#list">${h(t('sd_all'))}</a></p>` : ''}</section>`; return; }
    document.title = `${studio.name}: Telemark`;
    const all = studio.tournaments.flatMap((x) => x.entries);
    const won = [1, 2, 3].map((n) => all.filter((e) => e.place === n || e.grade === 'I'.repeat(n)).length);
    host.innerHTML = `<section class="hero studio-hero"><p><a href="/studios.html#list">${h(t('sd_all'))}</a></p><h1>${h(studio.name)}</h1><p>${h([studio.city, studio.country].filter(Boolean).join(', '))}</p>
        ${studio.tournaments.length ? `<dl>${[[studio.tournaments.length, 'cl_n_meets'], [won[0], 'st_medal_I'], [won[1], 'st_medal_II'], [won[2], 'st_medal_III']].map(([n, k]) => `<div><dd class="bib-paper">${n}</dd><dt>${h(t(k))}</dt></div>`).join('')}</dl>` : ''}</section>
      <section class="block studio-body">${studio.about ? `<p class="about">${h(studio.about)}</p>` : ''}
        ${studio.tournaments.length ? studio.tournaments.map((x) => `<section class="meet"><header>${dateBox(x.event_date)}<div><h2><a href="/tournament.html?t=${encodeURIComponent(x.slug)}">${h(x.name)}</a></h2><p>${h([x.location, tf('pf_n_entries', { n: x.count })].filter(Boolean).join(', '))}</p></div></header>
          ${x.entries.length ? `<table class="grid"><tbody>${[...x.entries].sort((a, b) => (a.place || 99) - (b.place || 99)).map((e) => `<tr><td class="wide"><b>${h([e.name1, e.name2].filter(Boolean).join(' & '))}</b><small>${h(e.category)}</small></td><td class="end">${e.place ? `<span class="num bib-paper ${e.place === 1 ? 'hit' : ''}">${e.place}</span>` : h(t(`st_medal_${e.grade}`))}</td></tr>`).join('')}</tbody></table>` : ''}</section>`).join('') : `<p class="lead">${h(t('sd_no_meets'))}</p>`}</section>`;
  }

  host.addEventListener('click', (e) => {
    const b = e.target.closest('#demo button');
    if (b?.dataset.who) { who = +b.dataset.who; demo(`[data-who="${who}"]`); }
    if (b?.dataset.cat) { const k = `${who}-${b.dataset.cat}`; entered.has(k) ? entered.delete(k) : entered.add(k); demo(`[data-cat="${b.dataset.cat}"]`); }
    if (e.target.closest('a[href="#join"]')) { e.preventDefault(); host.querySelector('#join-place').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); host.querySelector('#studio').focus({ preventScroll: true }); }
  });
  const draw = slug ? profile : landing;
  window.addEventListener('languageChanged', draw);
  draw();
  if (slug) get(`/api/studios/${encodeURIComponent(slug)}`).then((x) => { studio = x; }, (e) => { problem = e.message; }).then(profile);
  else get('/api/studios').then((x) => { list = x; }, () => { list = []; }).then(() => { directory(); if (['#join', '#list'].includes(location.hash)) host.querySelector(location.hash === '#join' ? '#join-place' : '#list')?.scrollIntoView(); });
})();
