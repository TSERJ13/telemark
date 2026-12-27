/**
 * The bar on top, the same on every page of the site:
 *   <header class="bar"></header><script src="/bar.js"></script>
 * Signed out: links, "Log in". Signed in: links and the profile menu. On a phone the links move into the menu.
 */
(() => {
  'use strict';
  const bar = document.querySelector('header.bar');
  const h = escapeHtml;
  const LANGS = { en: 'Eng', ka: 'ქარ', ru: 'Рус' };
  const link = (href, key, cls = '') => `<a href="${href}" class="${cls}" data-i18n="${key}"></a>`;
  const signedIn = !!localStorage.getItem('telemark_scrutineer_token');

  const links = link('/tournaments.html', 'pf_calendar') + link('/tournaments.html#results', 'pf_results') + link('/studios.html', 'cl_nav') + (signedIn ? '' : link('/', 'nav_organizers'));
  bar.innerHTML = `<a class="wordmark" href="/">telemark <span>judging</span></a>
    <nav class="links">${links}</nav>
    <details class="drop lang"><summary></summary><div class="panel" data-lang-slot="names"></div></details>
    ${signedIn ? '' : `${link('/#login', 'log_in', 'login')}${link('/#register', 'create_account', 'btn main join')}`}
    <details class="drop me ${signedIn ? '' : 'narrow'}"><summary>${signedIn ? '<span class="face"></span>' : '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'}</summary>
      <div class="panel">${signedIn ? '<p class="who"></p>' : ''}<div class="narrow">${links}</div>
        ${signedIn ? `${link('/studio.html#list', 'st_tournaments')}${link('/club.html', 'cl_title')}${link('/studio.html#new', 'st_create')}${link('/studio.html#account', 'pr_title')}<button type="button" data-out data-i18n="st_sign_out"></button>`
    : link('/#login', 'log_in') + link('/#register', 'create_account')}</div></details>`;

  const drops = [...bar.querySelectorAll('details')];
  function draw() {
    const name = localStorage.getItem('telemark_name') || '';
    const email = localStorage.getItem('telemark_scrutineer_email') || '';
    bar.querySelector('.lang summary').textContent = LANGS[currentLang] || LANGS.en;
    bar.querySelector('.lang summary').setAttribute('aria-label', `${t('pr_language')}: ${LANGS[currentLang] || LANGS.en}`);
    bar.querySelector('.me summary').setAttribute('aria-label', t(signedIn ? 'pr_menu' : 'pr_menu_out'));
    if (signedIn) {
      bar.querySelector('.face').textContent = [...(name || email || '?').trim()][0].toUpperCase();
      bar.querySelector('.who').innerHTML = `${name ? `<b>${h(name)}</b>` : ''}<span>${h(email)}</span>`;
    }
    here();
  }
  /** Underline the link of the page that is open. */
  function here() {
    const at = location.pathname.replace(/\.html$/, '');
    const all = [...bar.querySelectorAll('a[href]')];
    const exact = all.some((a) => location.hash && a.getAttribute('href').replace(/\.html/, '') === at + location.hash);
    all.forEach((a) => {
      const [path, hash] = a.getAttribute('href').split('#');
      const same = path.replace(/\.html$/, '') === at && (hash ? location.hash === `#${hash}` : !exact);
      a.toggleAttribute('aria-current', same && !a.classList.contains('wordmark'));
      if (a.hasAttribute('aria-current')) a.setAttribute('aria-current', 'page');
    });
  }
  const shut = (except) => drops.forEach((d) => { if (d !== except) d.open = false; });
  drops.forEach((d) => d.addEventListener('toggle', () => { if (d.open) shut(d); }));
  document.addEventListener('click', (e) => { if (!e.target.closest('header.bar details') || e.target.closest('.panel a, .panel button')) shut(); });
  document.addEventListener('keydown', (e) => {
    const open = e.key === 'Escape' && drops.find((d) => d.open);
    if (open) { open.open = false; open.querySelector('summary').focus(); }
  });
  bar.querySelector('[data-out]')?.addEventListener('click', async () => { await TMSession.signOut('organizer'); location.href = '/'; });
  window.addEventListener('hashchange', here);
  window.addEventListener('languageChanged', draw);
  window.addEventListener('profileChanged', draw);
  draw();
})();
