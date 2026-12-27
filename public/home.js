/** Home page: what Telemark Judging does, and the organizer's account (#register, #login, #forgot, #reset=…). */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = escapeHtml;

  // ── What is on the page below the demonstration ───────────────────────
  const bib = (n, cls = '') => `<span class="bib-paper ${cls}">${n}</span>`;
  const WAYS = {
    recall: [12, 27, 41, 58, 73, 104].map((n) => bib(n, [27, 58, 104].includes(n) ? 'hit' : '')).join(''),
    place: [[104, 1], [27, 2], [58, 3]].map(([n, p]) => `<div>${bib(n)}${[1, 2, 3].map((x) => `<i class="${x === p ? 'hit' : ''}">${x}</i>`).join('')}</div>`).join(''),
    battle: `${bib(7, 'hit')}${bib(16)}`,
    points: [['TQ', '8.5'], ['MM', '9.0'], ['PS', '7.5']].map(([k, v]) => `<div><b>${k}</b><u style="--v:${(v - 5) * 20}%"></u><strong>${v}</strong></div>`).join(''),
  };
  const NAMES = { en: ['Claire Hart', 'Tom Weller', 'Ida Bloom'], ka: ['ეკა ლომიძე', 'დათო კაპანაძე', 'თეა ხარაძე'], ru: ['Ольга Лебедева', 'Павел Зимин', 'Ирина Котова'] };
  function sections() {
    const lang = ['en', 'ka', 'ru'].includes(currentLang) ? currentLang : 'en';
    $('sections').innerHTML = `
      <section class="block ways"><h2>${h(t('pf_ways'))}</h2><p class="lead">${h(t('pf_ways_text'))}</p>
        <ul>${Object.entries(WAYS).map(([k, screen]) => `<li><div class="screen ${k}" aria-hidden="true">${screen}</div><h3>${h(t(`pf_way_${k}`))}</h3><p>${h(t(`pf_way_${k}_text`))}</p></li>`).join('')}</ul></section>
      <section class="pocket"><div><h2>${h(t('pf_pocket'))}</h2><p>${h(t('pf_pocket_text'))}</p></div>
        <div class="phone" aria-hidden="true"><div class="bib-paper">48213</div><p>${h(t('pf_j_name'))}</p><ul>${NAMES[lang].map((n, i) => `<li class="${i === 1 ? 'hit' : ''}"><b>${'ABC'[i]}</b>${h(n)}</li>`).join('')}</ul></div></section>
      <section class="block window"><h2>${h(t('pf_window'))}</h2><p class="lead">${h(t('pf_window_text'))}</p>
        <img src="/img/desk-${lang}.webp" width="2560" height="1500" loading="lazy" alt="${h(t('pf_window_alt'))}" />
        <ul>${['entries', 'times', 'results'].map((k) => `<li><h3>${h(t(`pf_w_${k}`))}</h3><p>${h(t(`pf_w_${k}_text`))}</p></li>`).join('')}</ul></section>
      <section class="block faq"><h2>${h(t('pf_faq'))}</h2><div>${[1, 2, 3, 4, 5].map((n) => `<details><summary>${h(t(`pf_q${n}`))}</summary><p>${h(t(`pf_a${n}`))}</p></details>`).join('')}</div></section>
      <section class="closing"><h2>${h(t('pf_last'))}</h2><a class="btn main big" data-create href="#register">${h(t('st_create'))}</a></section>`;
  }

  // ── Account ───────────────────────────────────────────────────────────
  let mode = null; // register, login, forgot (asks for a letter) or reset (came from the letter)
  const MODES = {
    register: { title: 'create_account', hint: 'st_register_hint', other: ['login', 'st_have_account'], url: '/api/auth/register' },
    login: { title: 'log_in', hint: 'st_login_hint', other: ['register', 'create_account'], url: '/api/auth/login' },
    forgot: { title: 'pw_forgot_title', hint: 'pw_forgot_hint', button: 'pw_send', other: ['login', 'log_in'], url: '/api/auth/forgot' },
    reset: { title: 'pw_new_title', hint: 'pw_new_hint', button: 'pw_save', other: ['forgot', 'pw_again'], url: '/api/auth/reset' },
  };
  /** Where to go afterwards: #login=/club.html. Only a page of this site. */
  const next = () => { const to = ['login', 'register'].includes(mode) ? decodeURIComponent(location.hash.split('=')[1] || '') : ''; return /^\/[a-z]+\.html(\?t=[\w-]+)?(#[a-z]+)?$/.test(to) ? to : ''; };
  function show() {
    const asked = location.hash.slice(1).split('=')[0];
    mode = Object.hasOwn(MODES, asked) ? asked : null;
    const signedIn = !!TMSession.token();
    if (signedIn && ['register', 'login'].includes(mode)) { location.replace(next() || '/studio.html#list'); return; }
    $('home').hidden = !!mode;
    $('accountForm').hidden = document.querySelector('main').hidden = !mode;
    document.querySelectorAll('[data-create]').forEach((a) => { a.href = signedIn ? '/studio.html#new' : '#register'; });
    if (!mode) return;
    const m = MODES[mode];
    const newPassword = mode === 'register' || mode === 'reset';
    $('formTitle').textContent = t(m.title);
    $('formHint').textContent = t(next() ? 'cl_account_hint' : m.hint);
    $('submitBtn').textContent = t(m.button || m.title);
    $('submitBtn').hidden = false;
    $('submitBtn').disabled = false;
    $('switchBtn').textContent = t(m.other[1]);
    $('forgotBtn').hidden = mode !== 'login';
    $('nameField').hidden = mode !== 'register';
    $('displayName').required = mode === 'register';
    $('emailField').hidden = mode === 'reset';
    $('email').required = mode !== 'reset';
    $('passwordField').hidden = mode === 'forgot';
    $('password').required = mode !== 'forgot';
    $('password').autocomplete = newPassword ? 'new-password' : 'current-password';
    $('password').minLength = newPassword ? 10 : 0;
    $('passwordHint').hidden = !newPassword;
    $('accountError').textContent = '';
    window.scrollTo(0, 0);
  }
  $('switchBtn').onclick = () => { location.hash = MODES[mode].other[0] + (next() ? `=${encodeURIComponent(next())}` : ''); };
  $('forgotBtn').onclick = () => { location.hash = 'forgot'; };
  $('backBtn').onclick = () => { location.hash = ''; };
  window.addEventListener('hashchange', show);
  window.addEventListener('languageChanged', () => { sections(); show(); });
  sections();
  show();

  const ERRORS = {
    'Invalid email or password': 'st_bad_login', 'Enter a valid email address': 'st_bad_email',
    'Too many attempts. Try again in 15 minutes.': 'st_too_many', 'Registration is closed': 'st_registration_closed',
    'Password must be at least 10 characters': 'password_rule',
    'An account with this email already exists': 'st_email_taken',
  };
  $('accountForm').onsubmit = async (e) => {
    e.preventDefault();
    $('submitBtn').disabled = true;
    $('accountError').textContent = '';
    try {
      const res = await fetch(MODES[mode].url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('email').value, password: $('password').value, display_name: $('displayName').value, lang: currentLang, token: location.hash.split('=')[1] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      if (mode === 'forgot') {
        $('formTitle').textContent = t('pw_sent_title');
        $('formHint').textContent = tf('pw_sent', { email: $('email').value.trim() });
        $('emailField').hidden = $('submitBtn').hidden = true;
        return;
      }
      TMSession.set('organizer', data.token);
      localStorage.setItem('telemark_scrutineer_email', data.email);
      localStorage.setItem('telemark_name', data.name || '');
      location.href = next() || (mode === 'register' ? '/studio.html#new' : '/studio.html#list');
    } catch (error) {
      $('accountError').textContent = error instanceof TypeError ? t('st_offline_msg') : t(ERRORS[error.message] || error.message);
      $('submitBtn').disabled = false;
    }
  };
})();
