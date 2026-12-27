/**
 * A dance studio and its dancers.
 *   Club.page(host)          the page "My studio": details, the list, open tournaments
 *   Club.entry(host, tools)  on a tournament's page: pick dancers from the list and register them
 */
window.Club = (() => {
  'use strict';
  const h = escapeHtml;
  const DETAILS = ['city', 'country', 'coach', 'phone', 'email'];
  const LIMIT = { name: 120, coach: 120, email: 200, phone: 40, licence: 40, class: 40 };
  const label = (k) => t(k === 'name' ? 'cl_name' : `rg_${k}`);

  async function call(method, path, body) {
    const res = await fetch(`/api/club${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
      .catch(() => { throw new Error(t('st_offline_msg')); });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${data?.who ? `${data.who}: ` : ''}${t(data?.error || 'st_offline_msg')}`);
    return data;
  }
  const input = (k, value, must) => `<label class="field"><span>${h(label(k))}${must ? '' : ` <small class="inline">${h(t('rg_optional'))}</small>`}</span>
    <input type="text" name="${k}" value="${h(value ?? '')}" maxlength="${LIMIT[k] || 60}" ${must ? 'required' : ''} ${{ phone: 'inputmode="tel" autocomplete="tel"', email: 'inputmode="email" autocomplete="email" autocapitalize="off"' }[k] || ''} /></label>`;
  const personal = (d, must = {}) => `
    <label class="field"><span>${h(t('rg_first'))}</span><input type="text" name="first" maxlength="50" autocomplete="off" required value="${h(d.first || '')}" /></label>
    <label class="field"><span>${h(t('rg_last'))}</span><input type="text" name="last" maxlength="50" autocomplete="off" required value="${h(d.last || '')}" /></label>
    <label class="field"><span>${h(t('rg_birth_year'))}</span><input type="text" name="birth_year" inputmode="numeric" maxlength="4" autocomplete="off" ${must.birth_year === false ? '' : 'required'} value="${h(d.birth_year || '')}" /></label>`;
  const addForm = () => `<form class="add-dancer" data-act="add">${personal({})}<button type="submit" class="btn">${h(t('st_add'))}</button><p class="error" role="alert"></p></form>`;
  const nameOf = (d) => `${d.last} ${d.first}`;
  const createForm = () => `<form class="studio-new" data-act="create"><h2>${h(t('cl_create'))}</h2><p class="muted">${h(t('cl_create_hint'))}</p>
    <div class="fields">${input('name', '', true)}${input('city', '')}${input('phone', '')}</div>
    <p class="error" role="alert"></p><button type="submit" class="btn main">${h(t('cl_create_go'))}</button></form>`;

  /** Every form here: check, send, show what is wrong next to the button. */
  function forms(host, acts) {
    host.addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-act]');
      if (!form) return;
      e.preventDefault();
      const error = form.querySelector('.error');
      const button = form.querySelector('[type=submit]');
      error.textContent = '';
      button.disabled = true;
      try { await acts[form.dataset.act](Object.fromEntries(new FormData(form)), form); } catch (err) { error.textContent = err.message; }
      button.disabled = false;
    });
    // the browser's own bubble would speak the browser's language
    host.addEventListener('invalid', (e) => {
      e.preventDefault();
      e.target.setAttribute('aria-invalid', 'true');
      const form = e.target.closest('form');
      if (form.querySelector(':invalid') !== e.target) return;
      form.querySelector('.error').textContent = t('error_rg_required');
      e.target.focus();
    }, true);
    host.addEventListener('input', (e) => {
      e.target.removeAttribute('aria-invalid');
      const error = e.target.closest('form')?.querySelector('.error');
      if (error) error.textContent = '';
    });
  }
  const words = (host) => {
    const q = (host.querySelector('[type=search]')?.value || '').trim().toLowerCase();
    host.querySelectorAll('.roster > li').forEach((li) => { li.hidden = q && !li.dataset.name.includes(q); });
  };
  const search = (n) => (n > 8 ? `<input type="search" placeholder="${h(t('cl_find'))}" aria-label="${h(t('cl_find'))}" />` : '');

  // ── My studio: #register, #dancers, #details ─────────────────────────
  const intro = (back) => `<div class="studio-new"><h2>${h(t('cl_intro'))}</h2><p>${h(t('cl_intro_text'))}</p>
    <div class="actions"><a class="btn main" href="/#register=${encodeURIComponent(back)}">${h(t('cl_home'))}</a><a class="btn" href="/#login=${encodeURIComponent(back)}">${h(t('log_in'))}</a></div></div>`;
  async function page(host) {
    let club;
    let cups;
    let past; // every tournament entered
    [club, cups, past] = await Promise.all([call('GET', ''), fetch('/api/calendar').then((r) => r.json()).catch(() => []), call('GET', '/competitions')]);
    cups = cups.filter((x) => x.phase === 'open');
    let cup = cups[0]?.slug;
    let open = null; // the dancer being changed
    host.innerHTML = '<div class="club-top"></div><div class="club-pane"></div>';
    const top = host.firstChild;
    const TABS = ['competitions', 'register', 'dancers', 'details'];
    const tab = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : past.length ? 'competitions' : club.dancers.length && cups.length ? 'register' : 'dancers');
    /** A new element for every view, so that what one view listens to ends with it. */
    const fresh = () => { const el = document.createElement('div'); el.className = 'club-pane'; host.lastChild.replaceWith(el); return el; };
    const load = async () => { [club, past] = await Promise.all([call('GET', ''), call('GET', '/competitions')]); };

    const place = (e) => (e.place ? `<span class="num bib-paper ${e.place === 1 ? 'hit' : ''}">${e.place}</span>` : e.grade ? h(t(`st_medal_${e.grade}`)) : '');
    /** One tournament: who dances when, with the start number; afterwards the places. */
    const day = (x) => {
      const fee = x.entries.reduce((sum, e) => sum + e.fee, 0);
      const days = [...new Set(x.entries.map((e) => e.day))];
      const [times, numbers, places] = [(e) => e.time, (e) => e.number, (e) => e.place || e.grade].map((f) => x.entries.some(f));
      return `<section class="meet ${x.past ? '' : 'coming'}"><header>${dateBox(x.event_date)}<div><h2><a href="/tournament.html?t=${encodeURIComponent(x.slug)}">${h(x.name)}</a></h2>
          <p>${h([x.location, tf('cl_total', { people: new Set(x.entries.flatMap((e) => (e.dancers.length ? e.dancers : [e.name1]))).size, n: x.count }), fee && tf('rg_total', { fee })].filter(Boolean).join('. '))}</p></div>
          ${x.open && !x.past ? `<a class="btn" href="/tournament.html?t=${encodeURIComponent(x.slug)}#register">${h(t('cl_change_entries'))}</a>` : ''}</header>
        ${x.past || (times && numbers) ? '' : `<p class="muted note">${h(t('cl_wait'))}</p>`}
        <table class="grid"><thead><tr>${times ? `<th>${h(t('cl_time'))}</th>` : ''}${numbers ? `<th>${h(t('cl_number'))}</th>` : ''}<th>${h(t('st_name'))}</th>${places ? `<th class="end">${h(t('pf_demo_col'))}</th>` : ''}</tr></thead><tbody>
          ${x.entries.map((e) => `<tr>${times ? `<td class="n">${h([days.length > 1 && e.day ? e.day.slice(5).split('-').reverse().join('.') : '', e.time].filter(Boolean).join(' ') || '–')}</td>` : ''}${numbers ? `<td class="n">${e.number ? `<span class="num bib-paper">${e.number}</span>` : '–'}</td>` : ''}
            <td class="wide"><b>${h([e.name1, e.name2].filter(Boolean).join(' & '))}</b><small>${h(e.category)}</small></td>${places ? `<td class="end">${place(e) || '–'}</td>` : ''}</tr>`).join('')}</tbody></table></section>`;
    };
    const medals = (entries) => [1, 2, 3].map((n) => entries.filter((e) => e.place === n || e.grade === 'I'.repeat(n)).length);

    const VIEWS = {
      competitions(pane) {
        if (!past.length) {
          pane.innerHTML = `<div class="empty"><p>${h(t('cl_no_meets'))}</p>${cups.length ? `<a class="btn main" href="#register">${h(t('cl_go_register'))}</a>` : ''}</div>`;
          return;
        }
        const coming = past.filter((x) => !x.past).reverse();
        const done = past.filter((x) => x.past);
        const won = medals(past.flatMap((x) => x.entries));
        pane.innerHTML = `<div class="tally"><dl>${[[past.length, 'cl_n_meets'], [won[0], 'st_medal_I'], [won[1], 'st_medal_II'], [won[2], 'st_medal_III']].map(([n, k]) => `<div><dd>${n}</dd><dt>${h(t(k))}</dt></div>`).join('')}</dl>
          <button type="button" class="btn small" data-print>${h(t('cl_print'))}</button></div>
          ${coming.map(day).join('')}${done.length ? `<h2 class="group-title">${h(t('cl_past'))}</h2>${done.map(day).join('')}` : ''}`;
        pane.querySelector('[data-print]').onclick = () => window.print();
      },
      async register(pane) {
        if (!cups.length) { pane.innerHTML = `<div class="empty"><p>${h(t('cl_none_open'))}</p></div>`; return; }
        pane.innerHTML = `<div class="cups" role="radiogroup" aria-label="${h(t('cl_open_now'))}">${cups.map((x) => `<label class="option"><input type="radio" name="cup" value="${h(x.slug)}" ${x.slug === cup ? 'checked' : ''} />
          <span><b>${h(x.name)}</b><small>${h([dayText(x.event_date), x.location].filter(Boolean).join(', '))}</small></span></label>`).join('')}</div><div id="entry"></div>`;
        const show = async () => {
          const box = document.createElement('div');
          box.id = 'entry';
          pane.lastChild.replaceWith(box);
          const slug = cup;
          try {
            const res = await fetch(`/api/register/${encodeURIComponent(slug)}`);
            const data = await res.json();
            if (!res.ok) throw new Error(t(data.error));
            if (box.isConnected) await entry(box, { slug, page: data, inside: true, changed: () => {} });
          } catch (e) { box.innerHTML = `<p class="error" role="alert">${h(e instanceof TypeError ? t('st_offline_msg') : e.message)}</p>`; }
        };
        pane.querySelector('.cups').onchange = (e) => { cup = e.target.value; show(); };
        await show();
      },
      dancers(pane) {
        /** Everything this dancer has entered. */
        const history = (d) => {
          const list = past.flatMap((x) => x.entries.filter((e) => e.dancers.includes(d.id)).map((e) => ({ ...e, x })));
          return list.length ? `<h3>${h(t('cl_history'))}</h3><table class="grid"><tbody>${list.map((e) => `<tr><td class="wide">${h(e.category)}${e.name2 ? ` <span class="muted">${h([e.name1, e.name2].join(' & '))}</span>` : ''}<small>${h([e.x.name, dayText(e.x.event_date)].filter(Boolean).join(', '))}</small></td><td class="end">${place(e)}</td></tr>`).join('')}</tbody></table>` : '';
        };
        const draw = () => {
          const typed = pane.querySelector('[type=search]')?.value || '';
          const pasting = pane.querySelector('details')?.open;
          pane.innerHTML = `${addForm()}
            <details><summary>${h(t('cl_paste'))}</summary><form data-act="paste"><label class="field"><span>${h(t('cl_paste_hint'))}</span>
              <textarea name="list" rows="6" required placeholder="${h(t('cl_paste_example'))}"></textarea></label><p class="error" role="alert"></p>
              <button type="submit" class="btn" style="margin-top:12px">${h(t('cl_paste_go'))}</button></form></details>
            ${club.dancers.length ? '' : `<div class="empty"><p>${h(t('cl_first'))}</p></div>`}${search(club.dancers.length)}
            <ul class="roster">${club.dancers.map((d) => `<li data-name="${h(`${d.first} ${d.last}`.toLowerCase())}" class="${open === d.id ? 'open' : ''}">
              <button type="button" class="row-btn" data-open="${d.id}" aria-expanded="${open === d.id}"><b>${h(nameOf(d))}</b><span>${h(d.birth_year || t('cl_no_year'))}</span></button>
              ${open === d.id ? `<form class="inner" data-act="change"><div class="fields">${personal(d, { birth_year: false })}${input('licence', d.licence)}${input('class', d.class)}</div>
                <p class="error" role="alert"></p><div class="row"><button type="submit" class="btn main">${h(t('st_save'))}</button><button type="button" class="btn link danger" data-remove>${h(t('cl_remove'))}</button></div>${history(d)}</form>` : ''}</li>`).join('')}</ul>
            ${club.dancers.length && cups.length ? `<p style="margin-top:24px"><a class="btn main" href="#register">${h(t('cl_go_register'))}</a></p>` : ''}`;
          if (pane.querySelector('[type=search]')) pane.querySelector('[type=search]').value = typed;
          pane.querySelector('details').open = !!pasting;
          words(pane);
          header();
        };
        const again = async () => { await load(); draw(); };
        forms(pane, {
          add: async (f) => { await call('POST', '/dancers', { dancers: [f] }); await again(); pane.querySelector('.add-dancer [name=first]').focus(); },
          change: async (f) => { await call('PUT', `/dancers/${open}`, f); open = null; showToast(t('pf_saved'), 'success'); await again(); },
          paste: async (f, form) => {
            const dancers = f.list.split('\n').map((x) => x.replace(/^\s*\d{1,3}[.)]\s+/, '').replace(/[,;\t]+/g, ' ').trim()).filter(Boolean).map((x) => {
              const m = /^(\S+)\s+(.+?)(?:\s+(\d{4}))?$/.exec(x);
              if (!m) throw new Error(tf('cl_bad_line', { line: x }));
              return { first: m[1], last: m[2], birth_year: m[3] };
            });
            const { added } = await call('POST', '/dancers', { dancers });
            form.closest('details').open = false;
            showToast(tf('cl_added', { n: added }), 'success');
            await again();
          },
        });
        pane.addEventListener('input', (e) => { if (e.target.type === 'search') words(pane); });
        pane.addEventListener('click', async (e) => {
          const row = e.target.closest('[data-open]');
          if (row) { open = open === +row.dataset.open ? null : +row.dataset.open; draw(); pane.querySelector(`[data-open="${row.dataset.open}"]`).focus(); }
          if (e.target.closest('[data-remove]')) {
            const d = club.dancers.find((x) => x.id === open);
            if (!await asyncConfirm(tf('cl_remove_sure', { name: `${d.first} ${d.last}` }))) return;
            try { await call('DELETE', `/dancers/${d.id}`); open = null; await again(); } catch (err) { showToast(err.message, 'error'); }
          }
        });
        draw();
      },
      details(pane) {
        pane.innerHTML = `<form data-act="details"><div class="fields studio-fields">${input('name', club.name, true)}${DETAILS.map((k) => input(k, club[k])).join('')}</div>
          <div class="public-page"><h2>${h(t('cl_page'))}</h2><label class="switch"><input type="checkbox" name="listed" ${club.listed ? 'checked' : ''} /><span><b>${h(t('cl_listed'))}</b><br><span class="muted">${h(t('cl_listed_hint'))}</span></span></label>
          <label class="field"><span>${h(t('cl_about'))} <small class="inline">${h(t('rg_optional'))}</small></span><textarea name="about" rows="4" maxlength="1000" placeholder="${h(t('cl_about_example'))}">${h(club.about || '')}</textarea></label></div>
          <p class="error" role="alert"></p><div class="actions wrap-left"><button type="submit" class="btn main">${h(t('st_save'))}</button>${club.listed ? `<a class="btn" href="/studios.html?s=${h(club.slug)}">${h(t('cl_see_page'))}</a>` : ''}</div></form>`;
        forms(pane, { details: async (f) => { await call('PUT', '', { ...f, listed: f.listed === 'on' }); showToast(t('pf_saved'), 'success'); await load(); header(); VIEWS.details(fresh()); } });
      },
    };
    function header() {
      top.innerHTML = club ? `<h1>${h(club.name)}</h1><nav class="tabs">${TABS.map((x) => `<a href="#${x}" ${x === tab() ? 'aria-current="page"' : ''}>${h(t(`cl_tab_${x}`))}${x === 'dancers' && club.dancers.length ? ` ${club.dancers.length}` : ''}</a>`).join('')}</nav>` : `<h1>${h(t('cl_title'))}</h1>`;
      const now = top.querySelector('[aria-current]');
      if (now) now.parentNode.scrollLeft = now.offsetLeft - now.parentNode.offsetLeft - 60; // on a phone not all tabs fit
    }
    function draw() {
      header();
      const pane = fresh();
      if (club) { VIEWS[tab()](pane); return; }
      pane.innerHTML = createForm();
      forms(pane, { create: async (f) => { await call('PUT', '', f); await load(); draw(); host.querySelector('.add-dancer [name=first]')?.focus(); } });
    }
    window.addEventListener('languageChanged', draw);
    window.addEventListener('hashchange', async () => { await load().catch(() => {}); draw(); });
    draw();
  }

  // ── On a tournament's page ────────────────────────────────────────────
  const memories = {}; // by tournament: what is chosen survives a change of tab or language
  async function entry(host, { slug, page: cup, changed, inside }) {
    const m = memories[slug] ||= { picked: new Map(), partner: {}, open: null, club: undefined, sent: [], done: 0, note: '', consent: false };
    const refresh = async () => { [m.club, m.sent] = await Promise.all([call('GET', ''), call('GET', `/entries/${slug}`)]); };
    if (!m.club || inside) { // inside: the list may have changed on another tab
      host.innerHTML = `<p class="muted">${h(t('pf_loading'))}</p>`;
      try { await refresh(); } catch (e) { host.innerHTML = `<p class="error" role="alert">${h(e.message)}</p>`; return; }
      if (!host.isConnected) return;
      for (const d of m.club?.dancers || []) if (d.partner_id) m.partner[d.id] ??= d.partner_id;
    }
    const free = cup.categories.filter((c) => !c.started && c.participants !== 'group');
    const need = (k) => cup.fields[k] === 'required';
    const find = (id) => m.club.dancers.find((d) => d.id === +id);
    const lacks = (d) => ['birth_year', 'licence', 'class'].filter((k) => need(k) && !d[k]);
    const keyOf = (a, b) => (b ? [a, b].sort((x, y) => x - y).join('+') : `${a}`);
    const idsOf = (key) => key.split('+').map(Number);
    const sentFor = (key) => m.sent.filter((e) => e.dancer1_id && keyOf(e.dancer1_id, e.dancer2_id) === key);
    const fitting = (key) => {
      const people = idsOf(key).map(find);
      const kind = people.length === 2 ? 'couple' : 'solo';
      const ages = people.every((p) => p.birth_year) ? people.map((p) => cup.year - p.birth_year) : null;
      const gone = new Set(sentFor(key).map((e) => e.category_id));
      const list = free.filter((c) => (!c.participants || c.participants === kind) && !gone.has(c.id) && (ages ? Programme.fits(c, ages) : !Programme.hasAgeLimit(c)));
      return { list, own: ages && list.some((c) => !Programme.isStyle(c.dances)) ? Programme.groupName(Programme.groupOf(ages)) : '' };
    };
    const couples = free.some((c) => c.participants === 'couple' || !c.participants);
    const solos = free.some((c) => c.participants === 'solo' || !c.participants);
    /** How many categories a dancer has: chosen now, and sent before. */
    const counts = (id) => [[...m.picked].filter(([k]) => idsOf(k).includes(id)).reduce((n, [, set]) => n + set.size, 0),
      m.sent.filter((e) => e.dancer1_id === id || e.dancer2_id === id).length];
    const status = (d) => {
      const [now, before] = counts(d.id);
      if (!now && !before && d.birth_year) {
        const n = fitting(`${d.id}`).list.length;
        return `<small>${h(n ? tf('cl_fits', { n }) : t(suits(d) ? 'cl_fits_couple' : 'cl_fits_none'))}</small>`;
      }
      return `${now ? `<em>${h(tf('rg_chosen', { n: now }))}</em>` : ''}${before ? `<i>${h(tf('cl_sent_n', { n: before }))}</i>` : ''}`;
    };
    const kindOf = (key) => free.filter((c) => !c.participants || c.participants === (idsOf(key).length === 2 ? 'couple' : 'solo'));
    /** Is there anything for this dancer? Alone, or in a couple with somebody. */
    const suits = (d) => fitting(`${d.id}`).list.length || (couples && m.club.dancers.some((x) => x.id !== d.id && fitting(keyOf(d.id, x.id)).list.length));
    const block = (key) => {
      const { list, own } = fitting(key);
      const before = sentFor(key);
      return `<div data-key="${key}">${before.length ? `<p class="before">${h(tf('cl_before', { list: before.map((e) => e.category).join(', ') }))}</p>` : ''}
        ${list.length ? categorySheet(cup, list, own, new Set([...(m.picked.get(key) || [])].map(String))) : before.length ? '' : `<p class="muted">${h(noCategory(kindOf(key), idsOf(key).map((id) => find(id).birth_year), cup.year))}</p>`}</div>`;
    };
    function panel(d) {
      const missing = lacks(d);
      if (missing.length) {
        return `<form class="inner" data-act="complete"><p class="muted">${h(t('cl_complete'))}</p><div class="fields">${missing.map((k) => (k === 'birth_year'
          ? `<label class="field"><span>${h(t('rg_birth_year'))}</span><input type="text" name="birth_year" inputmode="numeric" maxlength="4" required /></label>` : input(k, '', true))).join('')}</div>
          <p class="error" role="alert"></p><button type="submit" class="btn">${h(t('st_save'))}</button></form>`;
      }
      const mate = find(m.partner[d.id]);
      const alone = solos && (!couples || fitting(`${d.id}`).list.length || sentFor(`${d.id}`).length || !mate);
      return `<div class="inner">${alone ? `<h3>${h(t('cl_solo'))}</h3>${block(`${d.id}`)}` : ''}
        ${couples ? `<label class="field mate"><span>${h(t('cl_partner'))}</span><select data-mate><option value="">${h(t('cl_no_partner'))}</option>
          ${m.club.dancers.filter((x) => x.id !== d.id).map((x) => `<option value="${x.id}" ${x.id === mate?.id ? 'selected' : ''}>${h(nameOf(x))}${x.birth_year ? `, ${x.birth_year}` : ''}</option>`).join('')}</select></label>
          ${mate ? (lacks(mate).length ? `<p class="muted">${h(tf('cl_mate_lacks', { name: nameOf(mate) }))}</p>` : block(keyOf(d.id, mate.id))) : ''}` : ''}</div>`;
    }
    const totals = () => {
      const all = [...m.picked].flatMap(([k, set]) => [...set].map((id) => ({ k, c: free.find((c) => c.id === id) })));
      return { entries: all.length, people: new Set(all.flatMap((x) => idsOf(x.k))).size, fee: all.reduce((sum, x) => sum + Number(x.c?.entry_fee || 0), 0) };
    };
    function summary() {
      const s = totals();
      host.querySelector('#summary').innerHTML = `<b>${h(s.entries ? tf('cl_total', { people: s.people, n: s.entries }) : t('cl_nobody'))}</b><span>${s.fee ? h(tf('rg_total', { fee: s.fee })) : ''}</span>`;
      host.querySelector('.ticket [type=submit]').disabled = !s.entries;
    }
    function draw() {
      if (!m.club) { host.innerHTML = createForm(); return; }
      const typed = host.querySelector('[type=search]')?.value || '';
      const can = new Map(m.club.dancers.map((d) => [d.id, !d.birth_year || counts(d.id).some(Boolean) || suits(d)]));
      const [able, rest] = [true, false].map((x) => m.club.dancers.filter((d) => !!can.get(d.id) === x)); // whoever can dance here comes first
      const lost = DETAILS.filter((k) => need(k) && !m.club[k]);
      const names = [...new Map(m.sent.map((e) => [[e.name1, e.name2].filter(Boolean).join(' & '), []]))].map(([who]) => who);
      host.innerHTML = `${inside ? '' : `<div class="headline"><h2>${h(m.club.name)}</h2><a class="btn link" href="/club.html#dancers">${h(t('cl_manage'))}</a></div>`}
        ${m.done ? `<div class="notice good" role="status"><p><b>${h(tf('cl_done', { n: m.done }))}</b></p></div>` : ''}
        ${lost.length ? `<form class="notice" data-act="details"><div><p>${h(t('cl_lost'))}</p><div class="fields">${lost.map((k) => input(k, '', true)).join('')}</div><p class="error" role="alert"></p></div><button type="submit" class="btn">${h(t('st_save'))}</button></form>` : ''}
        <p class="muted" style="margin-top:12px">${h(t(m.club.dancers.length ? 'cl_tap' : 'cl_first'))}</p>${search(m.club.dancers.length)}
        <ul class="roster">${[...able, ...rest].map((d) => `<li data-name="${h(`${d.first} ${d.last}`.toLowerCase())}" data-id="${d.id}" class="${m.open === d.id ? 'open' : ''}">
          <button type="button" class="row-btn" data-open="${d.id}" aria-expanded="${m.open === d.id}"><b>${h(nameOf(d))}</b><span>${h(d.birth_year || '')}</span><span class="count">${status(d)}</span></button>${m.open === d.id ? panel(d) : ''}</li>`).join('')}</ul>
        <h3 class="add-title">${h(t('cl_add'))}</h3>${addForm()}
        ${names.length ? `<h2 style="margin-top:36px">${h(t('cl_sent'))}: ${m.sent.length}</h2><table class="grid"><tbody>${m.sent.map((e) => `<tr><td class="wide">${h([e.name1, e.name2].filter(Boolean).join(' & '))}<small>${h(e.category)}</small></td>
          <td class="end">${e.started ? '' : `<button type="button" class="btn link small danger" data-cancel="${e.id}">${h(t('cl_cancel'))}</button>`}</td></tr>`).join('')}</tbody></table>` : ''}
        <form class="entry-form" data-act="send">${cup.fields.note ? `<label class="field"><span>${h(t('rg_note'))}</span><input type="text" name="note" maxlength="500" value="${h(m.note)}" ${need('note') ? 'required' : ''} /></label>` : ''}
          <label class="switch"><input type="checkbox" name="consent" ${m.consent ? 'checked' : ''} /><span>${h(t('cl_consent'))}</span></label>
          <div class="ticket"><p class="error" role="alert"></p><div class="row"><p id="summary"></p><button type="submit" class="btn main">${h(t('rg_submit'))}</button></div></div></form>`;
      if (host.querySelector('[type=search]')) host.querySelector('[type=search]').value = typed;
      words(host);
      summary();
    }
    /** Choices that no longer fit (another birth year, a dancer taken off the list) are dropped. */
    const tidy = () => { for (const [k, set] of m.picked) {
      const ok = idsOf(k).every(find) ? new Set(fitting(k).list.map((c) => c.id)) : new Set();
      for (const id of set) if (!ok.has(id)) set.delete(id);
      if (!set.size) m.picked.delete(k);
    } };
    const load = async () => { await refresh(); if (m.club) tidy(); draw(); };

    if (!host.dataset.ready) {
      host.dataset.ready = '1';
      forms(host, {
        create: async (f) => { await call('PUT', '', f); await load(); host.querySelector('.add-dancer [name=first]').focus(); },
        details: async (f) => { await call('PUT', '', f); await load(); },
        add: async (f) => {
          const { ids: [id] } = await call('POST', '/dancers', { dancers: [f] });
          m.open = id;
          await load();
          host.querySelector(`[data-open="${id}"]`).focus();
        },
        complete: async (f) => { await call('PUT', `/dancers/${m.open}`, f); await load(); },
        send: async (f) => {
          const lost = host.querySelector('[data-act=details] input');
          if (lost) { lost.focus(); throw new Error(t('cl_lost')); }
          const items = [...m.picked].map(([k, set]) => ({ dancers: idsOf(k), categoryIds: [...set] }));
          const n = totals().entries;
          await call('POST', `/entries/${slug}`, { items, consent: f.consent === 'on', note: f.note });
          Object.assign(m, { picked: new Map(), open: null, done: n, consent: false, note: '' });
          await load();
          changed();
          host.querySelector('.good').scrollIntoView({ block: 'center' });
        },
      });
      host.addEventListener('input', (e) => { if (e.target.type === 'search') words(host); if (e.target.name === 'note') m.note = e.target.value; });
      host.addEventListener('change', (e) => {
        const el = e.target;
        if (el.name === 'consent') m.consent = el.checked;
        if (el.dataset.mate !== undefined) {
          const old = m.partner[m.open];
          if (old) m.picked.delete(keyOf(m.open, old));
          m.partner[m.open] = +el.value || null;
          draw();
          host.querySelector('[data-mate]').focus();
        }
        const key = el.name === 'category' && el.closest('[data-key]')?.dataset.key;
        if (!key) return;
        const set = m.picked.get(key) || new Set();
        el.checked ? set.add(+el.value) : set.delete(+el.value);
        set.size ? m.picked.set(key, set) : m.picked.delete(key);
        host.querySelectorAll('.roster > li').forEach((li) => { li.querySelector('.count').innerHTML = status(find(li.dataset.id)); });
        host.querySelector('.ticket .error').textContent = '';
        summary();
      });
      host.addEventListener('click', async (e) => {
        const row = e.target.closest('[data-open]');
        if (row) { m.open = m.open === +row.dataset.open ? null : +row.dataset.open; m.done = 0; draw(); host.querySelector(`[data-open="${row.dataset.open}"]`).focus(); }
        const off = e.target.closest('[data-cancel]');
        if (!off) return;
        const x = m.sent.find((s) => s.id === +off.dataset.cancel);
        if (!await asyncConfirm(tf('cl_cancel_sure', { name: [x.name1, x.name2].filter(Boolean).join(' & '), category: x.category }))) return;
        try { await call('DELETE', `/entries/${slug}/${x.id}`); m.done = 0; await load(); changed(); } catch (err) { showToast(err.message, 'error'); }
      });
    }
    draw();
  }
  return { page, entry, intro };
})();
