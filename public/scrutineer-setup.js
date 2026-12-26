/**
 * Setting up a tournament on the scrutineer page: tournament details, sign-in
 * code, public results link, chairman PIN, categories and couples.
 * Uses api/POST/DELETE/showToast/escapeHtml/t from the page and its scripts.
 */
const Setup = (() => {
  'use strict';
  const DANCE_GROUPS = [
    ['st_standard', ['W', 'T', 'VW', 'F', 'Q']],
    ['st_latin', ['SB', 'CC', 'RU', 'PD', 'JI']],
  ];
  const SYSTEMS = [
    ['skating', 'Skating System'],
    ['js3.0', 'WDSF JS 3.0 (Points)'],
    ['grading', 'Grading / Festival'],
    ['criteria', 'Criteria (Artistic)'],
    ['battle', 'Battle (one against one)'],
  ];
  const DIALOG_CSS = 'background:var(--surface2);color:var(--ink);border:1px solid var(--line);border-radius:16px;padding:24px;width:min(520px,92vw);max-height:90vh;overflow-y:auto';
  const INPUT_CSS = 'width:100%;box-sizing:border-box;background:rgba(255,255,255,.05);border:1px solid var(--line);color:var(--ink);padding:10px 12px;border-radius:10px;font:inherit;font-size:14px';
  const LABEL_CSS = 'display:block;font-size:12px;color:var(--muted);margin-bottom:5px;font-weight:600';

  const PUT = (path, body) => api(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const fail = (e) => showToast(e.message, 'error');

  /** Show a form; `save` gets the values and may throw to keep it open. */
  function openForm(title, fields, save) {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = DIALOG_CSS;
    dialog.innerHTML = `
      <form>
        <h3 style="margin:0 0 18px;font-size:18px">${escapeHtml(title)}</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
          ${fields.map((f) => `<div style="grid-column:${f.half ? 'auto' : '1/-1'}">${fieldHtml(f)}</div>`).join('')}
        </div>
        <p role="alert" style="color:var(--danger);font-size:13px;min-height:18px;margin:12px 0"></p>
        <div style="display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn ghost" data-close>${t('cancel')}</button>
          <button type="submit" class="btn primary">${t('save')}</button>
        </div>
      </form>`;
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const form = new FormData(e.target);
      const values = Object.fromEntries(fields.map((f) => [f.name, f.type === 'dances' ? form.getAll(f.name) : form.get(f.name)]));
      const button = dialog.querySelector('[type=submit]');
      button.disabled = true;
      try {
        await save(values);
        dialog.close();
      } catch (err) {
        dialog.querySelector('[role=alert]').textContent = err.message;
        button.disabled = false;
      }
    };
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  function fieldHtml(f) {
    const label = `<label for="f-${f.name}" style="${LABEL_CSS}">${escapeHtml(f.label)}</label>`;
    if (f.type === 'dances') {
      return `<span style="${LABEL_CSS}">${escapeHtml(f.label)}</span>` + [...DANCE_GROUPS, ['st_dances_other', [...Programme.STYLES, ...f.value.filter((c) => c.startsWith('~'))]]].map(([group, codes]) => `
        <fieldset style="border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin:0 0 8px">
          <legend style="font-size:11px;color:var(--muted)">${t(group)}</legend>
          <div style="display:flex;flex-wrap:wrap;gap:6px 14px">
          ${codes.map((c) => `<label style="font-size:13px;display:inline-flex;gap:6px;align-items:center;cursor:pointer">
            <input type="checkbox" name="${f.name}" value="${c}" ${f.value.includes(c) ? 'checked' : ''} /> ${escapeHtml(danceName(c))}</label>`).join('')}
          </div>
        </fieldset>`).join('');
    }
    if (f.type === 'select') {
      return label + `<select id="f-${f.name}" name="${f.name}" style="${INPUT_CSS}">
        ${f.options.map(([v, text]) => `<option value="${v}" style="background:#3c64c0" ${String(v) === String(f.value) ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}
      </select>`;
    }
    const limits = ['min', 'max', 'maxlength'].filter((k) => f[k] != null).map((k) => `${k}="${f[k]}"`).join(' ');
    return label + `<input id="f-${f.name}" name="${f.name}" type="${f.type || 'text'}" value="${escapeHtml(f.value)}"
      ${limits} ${f.required ? 'required' : ''} style="${INPUT_CSS};color-scheme:dark" />`;
  }

  // ── Tournament ────────────────────────────────────────────────────────
  const tournamentFields = (c = {}) => [
    { name: 'name', label: t('tournament_name'), value: c.name, required: true, maxlength: 200 },
    { name: 'event_date', label: t('event_date'), type: 'date', value: c.event_date, half: true },
    { name: 'location', label: t('location'), value: c.location, maxlength: 200, half: true },
    { name: 'organizer_names', label: t('organizers'), value: c.organizer_names, maxlength: 200 },
  ];

  function newTournament() {
    openForm(t('new_tournament'), tournamentFields(), async (values) => {
      await POST('/api/competitions', values);
      location.reload();
    });
  }

  function editTournament(comp) {
    openForm(t('edit_tournament'), tournamentFields(comp), async (values) => {
      await PUT('/api/competition', { ...values, results_public: comp.results_public });
      await boot();
    });
  }

  function setChairmanPin() {
    openForm(t('chairman_pin'), [
      { name: 'pin', label: t('chairman_pin_rule'), type: 'password', required: true, maxlength: 8 },
    ], async ({ pin }) => {
      await POST('/api/chairman/setup', { pin });
      showToast(t('saved'));
    });
  }

  function showTournament(comp) {
    const box = document.getElementById('tournament-details');
    box.hidden = !comp;
    if (!comp) return;
    const link = `${location.origin}/results.html?t=${encodeURIComponent(comp.public_slug)}`;
    const row = 'display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px;background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:12px;margin-top:10px';
    const small = 'padding:7px 12px;font-size:12px;border-radius:8px;white-space:nowrap';
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
        <div>
          <h3 style="margin:0">${escapeHtml(comp.name)}</h3>
          <p class="muted" style="font-size:13px;margin:4px 0 0">${escapeHtml([comp.location, comp.event_date].filter(Boolean).join(' · '))}</p>
        </div>
        ${isOrganizer ? `<button class="btn ghost" data-do="edit" style="${small}">✎ ${t('edit')}</button>` : ''}
      </div>
      <div style="${row}">
        <div>
          <div style="font-weight:600;font-size:14px">${t('tournament_code')}</div>
          <div style="font-size:12px;color:var(--muted)">${t('tournament_code_hint')}</div>
        </div>
        <b id="join-code" style="font-family:var(--num);font-size:22px;letter-spacing:3px;color:var(--accent)">${escapeHtml(comp.join_code)}</b>
      </div>
      ${isOrganizer ? `
      <div style="${row}">
        <div>
          <div style="font-weight:600;font-size:14px">${t('chairman_pin')}</div>
          <div style="font-size:12px;color:var(--muted)">${t('chairman_pin_hint')}</div>
        </div>
        <button class="btn ghost" data-do="pin" style="${small}">${t('set_pin')}</button>
      </div>` : ''}
      <div style="${row}">
        <div style="min-width:0">
          <label style="font-weight:600;font-size:14px;display:flex;gap:8px;align-items:center;cursor:pointer">
            <input type="checkbox" data-do="public" ${comp.results_public ? 'checked' : ''} ${isOrganizer ? '' : 'disabled'} /> ${t('public_results')}
          </label>
          <a href="${escapeHtml(link)}" target="_blank" ${comp.results_public ? '' : 'hidden'}
             style="font-size:12px;color:var(--accent);word-break:break-all">${escapeHtml(link)}</a>
          <div style="font-size:12px;color:var(--muted)" ${comp.results_public ? 'hidden' : ''}>${t('public_results_hint')}</div>
        </div>
        <button class="btn ghost" data-do="copy" style="${small}" ${comp.results_public ? '' : 'hidden'}>${t('copy_link')}</button>
      </div>`;
    const on = (name, event, fn) => { const el = box.querySelector(`[data-do=${name}]`); if (el) el[event] = fn; };
    on('edit', 'onclick', () => editTournament(comp));
    on('pin', 'onclick', setChairmanPin);
    on('copy', 'onclick', () => navigator.clipboard.writeText(link).then(() => showToast(t('copied')), fail));
    on('public', 'onchange', async (e) => {
      const { name, event_date, location: place, organizer_names } = comp;
      try {
        await PUT('/api/competition', { name, event_date, location: place, organizer_names, results_public: e.target.checked });
      } catch (err) { fail(err); }
      await boot();
    });
  }

  // ── Categories ────────────────────────────────────────────────────────
  function editCategory(cat) {
    const c = cat || { dances: '', judging_system: 'skating', finals_count: 6, session_number: 1, min_age: 0, max_age: 99 };
    openForm(cat ? t('edit_category') : t('new_category'), [
      { name: 'name', label: t('category_name'), value: c.name, required: true, maxlength: 200 },
      { name: 'dances', label: t('dances'), type: 'dances', value: String(c.dances || '').split(',') },
      { name: 'judging_system', label: t('judging_system'), type: 'select', options: SYSTEMS, value: c.judging_system, half: true },
      { name: 'finals_count', label: t('finalists'), type: 'select', options: [[6, '6'], [7, '7'], [8, '8']], value: c.finals_count, half: true },
      { name: 'session_number', label: t('session'), type: 'number', min: 0, max: 99, value: c.session_number, half: true },
      { name: 'session_time', label: t('start_time'), value: c.session_time, maxlength: 40, half: true },
      { name: 'min_age', label: t('min_age'), type: 'number', min: 0, max: 120, value: c.min_age, half: true },
      { name: 'max_age', label: t('max_age'), type: 'number', min: 0, max: 120, value: c.max_age, half: true },
    ], async (values) => {
      const id = cat ? cat.id : (await POST('/api/categories', values)).id;
      if (cat) await PUT(`/api/categories/${id}`, values);
      await boot();
      activeCat = data.categories.find((x) => x.id === id);
      renderTree();
      switchTab('scrutineer');
    });
  }

  async function deleteCategory(cat) {
    if (!(await asyncConfirm(`${t('delete_category_question')}\n\n${cat.name}`))) return;
    try {
      await DELETE(`/api/categories/${cat.id}`);
      activeCat = null;
      document.getElementById('main').innerHTML = `<div class="empty">${t('select_category')}</div>`;
      await boot();
    } catch (e) { fail(e); }
  }

  // ── Couples ───────────────────────────────────────────────────────────
  function couplesPanel(cat) {
    const panel = document.createElement('details');
    panel.className = 'round';
    panel.open = !cat.rounds.length;
    const field = 'flex:1;min-width:130px;width:auto';
    panel.innerHTML = `
      <summary style="cursor:pointer;font-weight:700;font-size:15px">${t('couples')} (<span data-count>${cat.entry_count}</span>)</summary>
      <form style="display:flex;gap:8px;flex-wrap:wrap;margin:16px 0">
        <input name="name1" required maxlength="120" placeholder="${t('dancer_1')}" style="${INPUT_CSS};${field}" />
        <input name="name2" maxlength="120" placeholder="${t('dancer_2')}" style="${INPUT_CSS};${field}" />
        <input name="studio_name" maxlength="120" placeholder="${t('studio')}" style="${INPUT_CSS};${field}" />
        <button class="btn primary" style="padding:8px 16px">${t('add_couple')}</button>
      </form>
      <div data-list></div>`;

    const load = async () => {
      const list = panel.querySelector('[data-list]');
      try {
        const entries = await api(`/api/categories/${cat.id}/entries`);
        panel.querySelector('[data-count]').textContent = entries.filter((e) => e.status !== 'withdrawn').length;
        list.innerHTML = entries.length ? `<table><thead><tr><th>No.</th><th class="l">${t('couple')}</th><th class="l">${t('studio')}</th><th></th></tr></thead><tbody>
          ${entries.map((e) => {
            const out = e.status === 'withdrawn';
            return `<tr style="${out ? 'opacity:.45' : ''}">
              <td class="bib">${e.start_number ?? '—'}</td>
              <td class="l">${escapeHtml(name(e))}${out ? ` (${t('withdrawn')})` : ''}</td>
              <td class="l">${escapeHtml(e.studio_name)}</td>
              <td style="text-align:right"><button type="button" class="btn ghost" data-id="${e.id}" data-out="${out ? 1 : ''}" style="padding:4px 10px;font-size:12px">
                ${out ? t('restore') : cat.rounds.length ? t('withdraw') : t('delete')}</button></td></tr>`;
          }).join('')}</tbody></table>` : `<p class="muted" style="font-size:13px">${t('no_couples_yet')}</p>`;
      } catch (e) { list.textContent = e.message; }
    };

    panel.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      try {
        await POST(`/api/categories/${cat.id}/entries`, Object.fromEntries(new FormData(form)));
        form.reset();
        form.name1.focus();
        await load();
      } catch (err) { fail(err); }
    };
    panel.querySelector('[data-list]').onclick = async (e) => {
      const { id, out } = e.target.dataset;
      if (!id) return;
      e.target.disabled = true;
      try {
        if (out) await POST(`/api/entries/${id}/status`, { status: 'active' });
        else if (cat.rounds.length) await POST(`/api/entries/${id}/status`, { status: 'withdrawn' });
        else await DELETE(`/api/entries/${id}`);
      } catch (err) { fail(err); }
      await load();
    };
    load();
    return panel;
  }

  return { newTournament, showTournament, editCategory, deleteCategory, couplesPanel };
})();
