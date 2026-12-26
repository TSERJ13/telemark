/**
 * The demonstration on the home page: a final where four judges are split and
 * the visitor is the fifth. Places follow the skating system for one dance,
 * the same rules as src/core/skating.js (tests/demo.test.js compares them).
 */
(() => {
  'use strict';

  /** marks: { couple: [place from every judge] } → { couple: place } */
  function places(marks) {
    const all = Object.keys(marks);
    const need = Math.floor(marks[all[0]].length / 2) + 1;
    const upTo = (c, n) => marks[c].filter((m) => m <= n);
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const result = {};
    let next = 1;
    /** Couples with a majority at this column, best first; equal ones are compared in the next column. */
    function order(group, column) {
      if (group.length === 1 || column > all.length) {
        group.forEach((c) => { result[c] = next; });
        next += group.length;
        return;
      }
      const key = (c) => upTo(c, column).length * 1000 - sum(upTo(c, column));
      for (const k of [...new Set(group.map(key))].sort((a, b) => b - a)) order(group.filter((c) => key(c) === k), column + 1);
    }
    for (let column = 1; column <= all.length; column++) {
      const group = all.filter((c) => !(c in result) && upTo(c, column).length >= need);
      if (group.length) order(group, column);
    }
    return result;
  }
  if (typeof module !== 'undefined') { module.exports = { places }; return; }

  const box = document.getElementById('demo');
  const h = escapeHtml;
  const JUDGES = { 104: [1, 1, 2, 2], 27: [2, 2, 1, 1], 58: [3, 4, 3, 4], 12: [4, 3, 4, 3] };
  const COUPLES = ['12', '27', '58', '104'];
  let mine = {}; // the visitor's places

  function choose(couple, place) {
    for (const c of COUPLES) if (mine[c] === place) delete mine[c];
    mine[couple] = place;
    const left = COUPLES.filter((c) => !mine[c]);
    if (left.length === 1) mine[left[0]] = [1, 2, 3, 4].find((p) => !Object.values(mine).includes(p)); // only one place is left
    draw(`${couple}-${place}`);
    if (COUPLES.every((c) => mine[c])) box.querySelector('.sheet-paper').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); // on a phone the result is below
  }

  function draw(focus) {
    const before = Object.fromEntries([...box.querySelectorAll('[data-row]')].map((x) => [x.dataset.row, x.getBoundingClientRect().top]));
    const ready = COUPLES.every((c) => mine[c]);
    const result = ready ? places(Object.fromEntries(COUPLES.map((c) => [c, [...JUDGES[c], mine[c]]]))) : null;
    const rows = ready ? [...COUPLES].sort((a, b) => result[a] - result[b]) : COUPLES;
    box.innerHTML = `
      <section class="pad" aria-label="${h(t('pf_demo_pad'))}"><header><b>E</b><span>${h(t('pf_demo_you'))}</span></header>
        ${COUPLES.map((c) => `<div class="mark"><span class="bib-paper">${c}</span>${[1, 2, 3, 4].map((p) => `<button data-c="${c}" data-p="${p}" aria-pressed="${mine[c] === p}" aria-label="${h(tf('pf_demo_place', { n: c, p }))}">${p}</button>`).join('')}</div>`).join('')}</section>
      <section class="sheet-paper" aria-label="${h(t('pf_results'))}"><p aria-live="polite">${ready ? `<b>${h(tf('pf_demo_wins', { n: rows[0] }))}</b> <button data-again>${h(t('pf_demo_again'))}</button>` : `<b>${h(t('pf_demo_split'))}</b>`}</p>
        <table><thead><tr><th></th>${['A', 'B', 'C', 'D', 'E'].map((x) => `<th class="${x === 'E' ? 'me' : ''}">${x}</th>`).join('')}<th>${h(t('pf_demo_col'))}</th></tr></thead><tbody>
          ${rows.map((c) => `<tr data-row="${c}" class="${ready && result[c] === 1 ? 'won' : ''}"><th scope="row">${c}</th>${JUDGES[c].map((m) => `<td>${m}</td>`).join('')}<td class="me">${mine[c] || ''}</td><td class="final">${ready ? result[c] : ''}</td></tr>`).join('')}</tbody></table></section>`;
    if (focus) box.querySelector(`[data-c="${focus.split('-')[0]}"][data-p="${focus.split('-')[1]}"]`).focus({ preventScroll: true });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    box.querySelectorAll('[data-row]').forEach((x) => {
      const moved = before[x.dataset.row] - x.getBoundingClientRect().top;
      if (moved) x.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  }
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.again !== undefined) { mine = {}; draw(); box.querySelector('.pad button').focus({ preventScroll: true }); } else choose(b.dataset.c, +b.dataset.p);
  });
  window.addEventListener('languageChanged', () => draw());
  draw();
})();
