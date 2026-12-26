/** Home page: what Telemark Judging does, and the organizer's account (#register, #login). */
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
  let registering = true;
  function show() {
    const account = ['#register', '#login'].includes(location.hash);
    const signedIn = !!TMSession.token();
    if (account && signedIn) { location.replace('/studio.html#list'); return; }
    registering = location.hash !== '#login';
    $('home').hidden = account;
    $('accountForm').hidden = document.querySelector('main').hidden = !account;
    $('mine').hidden = !signedIn;
    $('loginBtn').hidden = signedIn;
    document.querySelectorAll('[data-create]').forEach((a) => { a.href = signedIn ? '/studio.html#new' : '#register'; });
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
  window.addEventListener('languageChanged', () => { sections(); show(); });
  sections();
  show();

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
