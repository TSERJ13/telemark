/** All published tournaments, with a filter and a search. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = escapeHtml;
  const FILTERS = ['all', 'open', 'soon', 'over'];
  let list = null; // null: not loaded yet
  let failed = false;
  let filter = 'all';
  $('mine').hidden = !TMSession.token();
  $('loginBtn').hidden = !!TMSession.token();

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
    $('tools').hidden = !list?.length;
    $('filters').innerHTML = FILTERS.map((f) => `<label class="chip"><input type="radio" name="filter" value="${f}" ${f === filter ? 'checked' : ''} /><span>${h(t(`pf_filter_${f}`))}</span></label>`).join('');
    $('search').placeholder = t('pf_search_tournament');
    $('search').setAttribute('aria-label', t('pf_search_tournament'));
    const words = $('search').value.trim().toLowerCase();
    const shown = (list || []).filter((c) => (filter === 'all' || c.phase === filter || (filter === 'soon' && c.phase === 'live'))
      && `${c.name} ${c.location || ''}`.toLowerCase().includes(words));
    $('calendar').innerHTML = !list ? `<p class="muted" style="margin-top:16px">${h(t(failed ? 'st_offline_msg' : 'pf_loading'))}</p>`
      : shown.length ? `<ul class="days">${shown.map(row).join('')}</ul>`
      : `<div class="empty"><p>${h(t(list.length ? 'pf_nothing_found' : 'pf_calendar_empty'))}</p>${list.length ? '' : `<a class="btn main" href="${TMSession.token() ? '/studio.html#new' : '/#register'}">${h(t('st_create'))}</a>`}</div>`;
  }
  $('filters').addEventListener('change', (e) => { filter = e.target.value; calendar(); });
  $('search').addEventListener('input', calendar);
  window.addEventListener('languageChanged', calendar);
  calendar();
  fetch('/api/calendar').then((r) => (r.ok ? r.json() : Promise.reject())).then((x) => { list = x; }, () => { failed = true; }).then(calendar);
})();
