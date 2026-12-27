/** Categories to tick, for the entry form and for a studio's list. */
(() => {
  'use strict';
  const h = escapeHtml;
  /** "Solo 4-Dance Junior 1" -> "4 dances"; a name the organizer typed stays as it is. */
  function label(c) {
    const words = Programme.shortName(c).replace(/^\d+-Dance/, (x) => x.replace('-', '')).split(' ');
    const known = words.map((w) => {
      const n = /^(\d+)Dance$/.exec(w);
      return n ? tf(n[1] === '1' ? 'rg_n_dance' : n[1] < 5 ? 'rg_n_dances' : 'rg_n_many', { n: n[1] })
        : { Standard: t('st_standard'), Latin: t('st_latin'), Beginners: t('rg_beginners') }[w];
    });
    return known.every(Boolean) ? known.join(', ') : Programme.shortName(c);
  }
  const LETTER = { W: 'W', T: 'T', VW: 'V', F: 'F', Q: 'Q', SB: 'S', CC: 'C', RU: 'R', PD: 'P', JI: 'J' };
  /** Categories as a sheet: a row each, a column for every dance, a dot where it is danced. */
  window.categorySheet = (page, list, own, ticked) => {
    const dances = Programme.DANCES.filter((d) => list.some((c) => c.dances.includes(d)));
    const fees = list.some((c) => Number(c.entry_fee));
    const gap = (d) => (d === 'SB' || (d === dances.find((x) => Programme.DANCES.indexOf(x) > 4) && d !== dances[0]) ? 'latin' : '');
    const row = (c) => {
      const more = [Programme.groupName(c.age_group) !== own && Programme.shortName(c) !== c.name ? Programme.groupName(c.age_group)
        : Programme.isStyle(c.dances) && yearsText(c, page.year) && tf('st_born', { years: yearsText(c, page.year) }),
        c.session_time && [c.starts_on && c.starts_on !== page.event_date ? c.starts_on.split('-').reverse().slice(0, 2).join('.') : '', c.session_time].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      return `<label class="line"><input type="checkbox" name="category" value="${c.id}" ${ticked.has(String(c.id)) ? 'checked' : ''}
          aria-label="${h([c.name, ...categoryFacts(c, page.event_date)].join(', '))}" />
        <span class="what"><b>${h(label(c))}</b>${more ? `<small>${h(more)}</small>` : ''}</span>
        ${dances.map((d) => `<i class="${c.dances.includes(d) ? 'on' : ''} ${gap(d)}"></i>`).join('')}
        ${fees ? `<span class="fee">${Number(c.entry_fee) || ''}</span>` : ''}</label>`;
    };
    return `<div class="sheet" style="--n:${dances.length}"><div class="line top ${dances.length || fees ? '' : 'bare'}" aria-hidden="true"><span></span><span class="what"></span>
        ${dances.map((d) => `<span class="d ${gap(d)}">${LETTER[d]}</span>`).join('')}${fees ? `<span class="fee">${h(t('rg_fee'))}</span>` : ''}</div>
      ${Programme.arrange(list).flatMap((s) => s.categories).map(row).join('')}</div>
      <p class="key" ${dances.length ? '' : 'hidden'}>${dances.map((d) => `<span><b>${LETTER[d]}</b> ${h(danceName(d))}</span>`).join(' ')}</p>`;
  };
  /** Why nothing fits: the dancer's own age group, and the ages this tournament does have. */
  window.noCategory = (list, born, year) => {
    const known = born.length && born.every(Boolean);
    if (!list.length || !known) return t('rg_no_categories');
    const has = [...new Set(list.map((c) => [Programme.groupName(c.age_group) || c.name, yearsText(c, year) && `(${yearsText(c, year)})`].filter(Boolean).join(' ')))];
    return tf('rg_none_fit', { years: born.join(', '), group: Programme.groupName(Programme.groupOf(born.map((y) => year - y))), list: has.join(', ') });
  };
})();
