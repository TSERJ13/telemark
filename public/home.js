/** Home page: the calendar of published tournaments, and the organizer's account (#register, #login). */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = escapeHtml;
  const FILTERS = ['all', 'open', 'soon', 'over'];
  let list = null; // null: not loaded yet
  let failed = false;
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
    $('filters').innerHTML = FILTERS.map((f) => `<label class="chip"><input type="radio" name="filter" value="${f}" ${f === filter ? 'checked' : ''} /><span>${h(t(`pf_filter_${f}`))}</span></label>`).join('');
    const words = $('search').value.trim().toLowerCase();
    const shown = (list || []).filter((c) => (filter === 'all' || c.phase === filter || (filter === 'soon' && c.phase === 'live'))
      && `${c.name} ${c.location || ''}`.toLowerCase().includes(words));
    $('tools').hidden = !list?.length;
    $('search').placeholder = t('pf_search_tournament');
    $('search').setAttribute('aria-label', t('pf_search_tournament'));
    $('calendar').innerHTML = !list ? `<p class="muted" style="margin-top:16px">${h(t(failed ? 'st_offline_msg' : 'pf_loading'))}</p>`
      : shown.length ? `<ul class="days">${shown.map(row).join('')}</ul>`
      : `<div class="empty"><p>${h(t(list.length ? 'pf_nothing_found' : 'pf_calendar_empty'))}</p></div>`;
  }
  $('filters').addEventListener('change', (e) => { filter = e.target.value; calendar(); });
  $('search').addEventListener('input', calendar);
  fetch('/api/calendar').then((r) => (r.ok ? r.json() : Promise.reject())).then((x) => { list = x; }, () => { failed = true; }).then(calendar);

  $('judgeForm').onsubmit = (e) => {
    e.preventDefault();
    const code = $('judgeCode').value.replace(/\D/g, '');
    if (code.length === 5) location.href = `/judge.html#t=${code}`;
    else if (code.length === 6) location.href = `/judge.html#code=${code}`;
    else $('judgeError').textContent = t('error_no_tournament');
  };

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
    $('createBtn').href = signedIn ? '/studio.html#new' : '#register';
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
  window.addEventListener('languageChanged', () => { show(); calendar(); });
  show();
  calendar();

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
