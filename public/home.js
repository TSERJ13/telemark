/** Home page: the calendar of published tournaments, and the organizer's account (#register, #login). */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = escapeHtml;
  const FILTERS = ['all', 'open', 'soon', 'over'];
  let list = null; // null: not loaded yet
  let filter = 'all';

  // ── Calendar ──────────────────────────────────────────────────────────
  const month = (iso) => new Date(`${iso}T12:00`).toLocaleDateString(currentLang === 'ru' ? 'ru-RU' : 'en-GB', { month: 'short' }).replace('.', '');
  const monthName = (iso) => (currentLang === 'ka' ? dayText(iso).split(' ')[1].slice(0, 3) : month(iso));
  function row(c) {
    const [y, , d] = (c.event_date || '').split('-');
    return `<li><a href="/t/${encodeURIComponent(c.slug)}">
      <span class="date">${d ? `<strong>${+d}</strong>${h(monthName(c.event_date))} ${y}` : '—'}</span>
      <span><b>${h(c.name)}</b><small>${h([c.location, tf('pf_n_categories', { n: c.categories }), c.dancers && tf('pf_n_entries', { n: c.dancers })].filter(Boolean).join(', '))}</small></span>
      <span class="tag ${c.phase}">${h(t(`pf_phase_${c.phase}`))}</span></a></li>`;
  }
  function calendar() {
    $('published').hidden = $('seeBtn').hidden = !list?.length; // nothing published yet: the page starts with the tour
    if (!list?.length) return;
    $('filters').innerHTML = FILTERS.map((f) => `<label class="chip"><input type="radio" name="filter" value="${f}" ${f === filter ? 'checked' : ''} /><span>${h(t(`pf_filter_${f}`))}</span></label>`).join('');
    $('search').placeholder = t('pf_search_tournament');
    $('search').setAttribute('aria-label', t('pf_search_tournament'));
    const words = $('search').value.trim().toLowerCase();
    const shown = list.filter((c) => (filter === 'all' || c.phase === filter || (filter === 'soon' && c.phase === 'live'))
      && `${c.name} ${c.location || ''}`.toLowerCase().includes(words));
    $('calendar').innerHTML = shown.length ? `<ul class="days">${shown.map(row).join('')}</ul>` : `<div class="empty"><p>${h(t('pf_nothing_found'))}</p></div>`;
  }

  // ── What the site does, each part shown with a small example ──────────
  const NAMES = {
    en: ['Anna Reed', 'Leo Marsh', 'Mia Stone'], ka: ['ანა ბერიძე', 'ლუკა მაისურაძე', 'ნია გელაშვილი'], ru: ['Анна Белова', 'Лев Орлов', 'Мия Соколова'],
  };
  function tour() {
    const names = NAMES[currentLang] || NAMES.en;
    const chip = (key, on) => `<span class="${on ? 'on-chip' : ''}">${h(danceName(key))}</span>`;
    const line = (a, b, c = '') => `<li><span>${a}</span><b>${h(b)}</b><small>${h(c)}</small></li>`;
    const bib = (n) => `<span class="num bib-paper">${n}</span>`;
    const parts = [
      ['pf_how_1', `<div class="picks">${chip('BR', true)}${chip('HH')}<span>${h(t('pf_ex_ballroom'))}</span><span>Salsa</span></div>
        <ul>${line('1', 'Breaking 1 vs 1 Kids', yearsOf(0, 11))}${line('2', 'Breaking 1 vs 1 12–15', yearsOf(12, 15))}${line('3', 'Breaking 1 vs 1 16+', yearsOf(16, 199))}</ul>`],
      ['pf_how_2', `<div class="address">telemark.one/r/spring-cup</div>
        <ul>${names.map((n, i) => line(i + 1, n, `${t('pf_ex_studio')} ${['Rondo', 'Tempo', 'Allegro'][i]}`)).join('')}</ul>`],
      ['pf_how_3', `<ul class="results">${names.map((n, i) => line(`<i>${i + 1}</i>${bib([104, 27, 58][i])}`, n, `${t('pf_ex_studio')} ${['Rondo', 'Tempo', 'Allegro'][i]}`)).join('')}</ul>`],
    ];
    $('tour').innerHTML = parts.map(([key, example]) => `<section><div><h2>${h(t(key))}</h2><p>${h(t(`${key}_text`))}</p></div>
      <div class="example" aria-hidden="true">${example}</div></section>`).join('');
  }
  const yearsOf = (from, to) => yearsText({ min_age: from, max_age: to >= 199 ? Programme.NONE : to }, new Date().getFullYear());
  $('filters').addEventListener('change', (e) => { filter = e.target.value; calendar(); });
  $('search').addEventListener('input', calendar);
  fetch('/api/calendar').then((r) => (r.ok ? r.json() : [])).then((x) => { list = x; calendar(); }, () => {}); // without the list the rest of the page still works
  $('seeBtn').onclick = (e) => { e.preventDefault(); $('published').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };

  // ── Account ───────────────────────────────────────────────────────────
  let registering = true;
  function show() {
    const account = ['#register', '#login'].includes(location.hash);
    const signedIn = !!TMSession.token();
    if (account && signedIn) { location.replace('/studio.html#list'); return; }
    registering = location.hash !== '#login';
    $('home').hidden = account;
    $('accountForm').hidden = !account;
    $('mine').hidden = !signedIn;
    $('loginBtn').hidden = signedIn;
    $('createBtn').href = $('createBtn2').href = signedIn ? '/studio.html#new' : '#register';
    $('formTitle').textContent = $('submitBtn').textContent = t(registering ? 'create_account' : 'log_in');
    $('switchBtn').textContent = t(registering ? 'st_have_account' : 'create_account');
    $('nameField').hidden = !registering;
    $('password').autocomplete = registering ? 'new-password' : 'current-password';
    $('password').minLength = registering ? 10 : 0;
    $('passwordHint').hidden = !registering;
    $('displayName').required = registering;
    $('formHint').textContent = t(registering ? 'st_register_hint' : 'st_login_hint');
    $('accountError').textContent = '';
    if (account) window.scrollTo(0, 0);
  }
  $('switchBtn').onclick = () => { location.hash = registering ? 'login' : 'register'; };
  $('backBtn').onclick = () => { location.hash = ''; };
  window.addEventListener('hashchange', show);
  window.addEventListener('languageChanged', () => { show(); calendar(); tour(); });
  show();
  tour();

  const ERRORS = {
    'Invalid email or password': 'st_bad_login', 'Enter a valid email address': 'st_bad_email',
    'Too many attempts. Try again in 15 minutes.': 'st_too_many', 'Registration is closed': 'st_registration_closed',
    'An account with this email already exists': 'st_email_taken',
  };
  $('accountForm').onsubmit = async (e) => {
    e.preventDefault();
    $('submitBtn').disabled = true;
    $('accountError').textContent = '';
    try {
      const res = await fetch(registering ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('email').value, password: $('password').value, display_name: $('displayName').value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      TMSession.set('organizer', data.token);
      localStorage.setItem('telemark_scrutineer_email', data.email);
      location.href = registering ? '/studio.html#new' : '/studio.html#list';
    } catch (error) {
      $('accountError').textContent = error instanceof TypeError ? t('st_offline_msg') : ERRORS[error.message] ? t(ERRORS[error.message]) : error.message;
      $('submitBtn').disabled = false;
    }
  };
})();
