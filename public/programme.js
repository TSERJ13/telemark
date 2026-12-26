/**
 * Dances, age groups, the parts of a programme and the ready-made programme;
 * used by the pages and by the server.
 *
 * Ages follow WDSF Competition Rules, Rule E.2 (the same in the 2026 and 2027
 * editions; Rule I.6 applies them to solo). An age is the birthday reached in
 * the calendar year of the tournament, so every group moves on 1 January.
 * In a couple the older partner decides; seniors also have a lowest age for
 * the other partner. Rising Stars belong to the adult age group (Rule D.4.9).
 */
((root, make) => {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.Programme = make();
})(typeof self === 'undefined' ? this : self, () => {
  'use strict';
  const NONE = 99; // max_age of a group without an upper limit

  // id: [name, from, to, lowest age of the other partner]
  const GROUPS = {
    juv1: ['Juvenile 1', 0, 9],
    juv2: ['Juvenile 2', 10, 11],
    jun1: ['Junior 1', 12, 13],
    jun2: ['Junior 2', 14, 15],
    youth: ['Youth', 16, 18],
    u21: ['Under 21', 16, 20],
    adult: ['Adult', 19, NONE],
    rising: ['Rising Stars', 19, NONE],
    sen1: ['Senior 1', 35, NONE, 30],
    sen2: ['Senior 2', 45, NONE, 40],
    sen3: ['Senior 3', 55, NONE, 50],
    sen4: ['Senior 4', 65, NONE, 60],
    sen5: ['Senior 5', 70, NONE, 70],
    juv12: ['Juvenile 1+2', 0, 11],
    jun12: ['Junior 1+2', 12, 15],
    jun2plus: ['Junior 2+', 14, NONE],
    youthadult: ['Youth + Adult', 16, NONE],
    proam: ['Pro-Am', 0, NONE],
    // plain groups for dances that have no official ones here
    kids: ['Kids', 0, 11],
    teens: ['Juniors', 12, 15],
    plus16: ['16+', 16, NONE],
  };
  const STYLE_GROUPS = ['', 'kids', 'teens', 'plus16'];
  const CHOICES = [
    ['st_groups_wdsf', ['juv1', 'juv2', 'jun1', 'jun2', 'youth', 'u21', 'adult', 'rising', 'sen1', 'sen2', 'sen3', 'sen4', 'sen5']],
    ['st_groups_joint', ['juv12', 'jun12', 'jun2plus', 'youthadult']],
    ['st_groups_other', ['', 'proam']],
  ];
  const groupName = (id) => (Object.hasOwn(GROUPS, id || '') ? GROUPS[id][0] : '');
  /** { min_age, max_age } of a group, or null for an unknown one. */
  const agesOf = (id) => (groupName(id) ? { min_age: GROUPS[id][1], max_age: GROUPS[id][2] } : null);

  const hasAgeLimit = (c) => c.min_age > 0 || c.max_age < NONE;
  /** May dancers of these ages enter? One age for a solo dancer, two for a couple. */
  function fits(c, ages) {
    const older = Math.max(...ages);
    if (older < c.min_age || (c.max_age < NONE && older > c.max_age)) return false;
    const partner = groupName(c.age_group) && GROUPS[c.age_group][3];
    return !partner || Math.min(...ages) >= partner;
  }
  /** First and last birth year; null where there is no limit. */
  const yearsOf = (c, year) => [c.max_age < NONE ? year - c.max_age : null, c.min_age > 0 ? year - c.min_age : null];
  const yearOf = (date) => Number(String(date || '').slice(0, 4)) || new Date().getFullYear();

  const STANDARD = ['W', 'T', 'VW', 'F', 'Q'];
  const LATIN = ['SB', 'CC', 'RU', 'PD', 'JI'];
  const BALLROOM = [...STANDARD, ...LATIN];
  const NAMES = {
    W: 'Waltz', T: 'Tango', VW: 'Viennese Waltz', F: 'Foxtrot', Q: 'Quickstep', SB: 'Samba', CC: 'Cha Cha', RU: 'Rumba', PD: 'Paso Doble', JI: 'Jive',
    BR: 'Breaking', HH: 'Hip-Hop', AS: 'All Styles', HO: 'House', PO: 'Popping', LO: 'Locking', DH: 'Dancehall', CO: 'Contemporary',
    JZ: 'Jazz', BA: 'Ballet', FO: 'Folk dance', SA: 'Salsa', BC: 'Bachata',
  };
  // Every dance that is not ballroom is a style: one category, one style
  const STYLES = Object.keys(NAMES).filter((d) => !BALLROOM.includes(d));
  // Styles usually danced one against another
  const BATTLE_STYLES = ['BR', 'AS', 'HO', 'PO', 'LO'];
  /** Code of a dance the organizer typed: "Krump" -> "~Krump"; null if it cannot be a name. */
  const ownDance = (name) => {
    const s = String(name || '').replace(/\s+/g, ' ').trim();
    const known = Object.keys(NAMES).find((d) => NAMES[d].toLowerCase() === s.toLowerCase());
    return known || (/^[\p{L}\p{M}\p{N} .+-]{1,30}$/u.test(s) ? `~${s}` : null);
  };
  /** The code if there is such a dance, otherwise null. */
  const danceCode = (code) => (Object.hasOwn(NAMES, code) ? code : String(code).startsWith('~') ? ownDance(String(code).slice(1)) : null);
  const danceName = (code) => (Object.hasOwn(NAMES, code) ? NAMES[code] : String(code).replace(/^~/, ''));
  const isStyle = (dances) => dances.length > 0 && !dances.some((d) => BALLROOM.includes(d));

  const SHORT = { W: 'W', T: 'T', VW: 'V', F: 'F', Q: 'Q', SB: 'S', CC: 'Cha', RU: 'R', PD: 'Pd', JI: 'J' };
  const shortDances = (dances) => dances.map((d) => SHORT[d] || danceName(d)).join(' ');

  const PARTS = ['basic', 'combination', 'standard', 'latin'];
  const SECTIONS = [...PARTS.map((p) => `solo_${p}`), ...PARTS.map((p) => `couple_${p}`), 'proam', ...PARTS.map((p) => `open_${p}`)];
  function partOf(dances) {
    const only = (list) => dances.length > 2 && dances.every((d) => list.includes(d));
    return only(STANDARD) ? 'standard' : only(LATIN) ? 'latin' : dances.length <= 4 ? 'basic' : 'combination';
  }
  const sectionOf = (c) => (isStyle(c.dances) ? `dance_${c.dances[0]}` : c.age_group === 'proam' ? 'proam' : `${c.participants || 'open'}_${partOf(c.dances)}`);

  /** Categories by section, each with its number in the programme. */
  function arrange(categories) {
    let n = 0;
    const styles = categories.filter((c) => isStyle(c.dances)).map(sectionOf);
    return [...new Set([...SECTIONS, ...styles])].map((id) => ({ id, categories: categories.filter((c) => sectionOf(c) === id) }))
      .filter((s) => s.categories.length)
      .map((s) => ({ ...s, categories: s.categories.map((c) => ({ ...c, no: ++n })) }));
  }

  const AGAINST = { solo: '1 vs 1', couple: '2 vs 2', group: 'Crew vs Crew' };
  const ALONE = { solo: 'Solo', couple: 'Duo', group: 'Group' };
  /** "Solo 4-Dance Junior 1", "Youth Latin", "Breaking 1 vs 1 Kids": the usual name of such a category. */
  function nameOf({ participants, age_group, dances, judging_system, min_age = 0, max_age = NONE }) {
    const ages = groupName(age_group) || (hasAgeLimit({ min_age, max_age }) ? (max_age < NONE ? `${min_age}–${max_age}` : `${min_age}+`) : '');
    if (isStyle(dances)) return [danceName(dances[0]), (judging_system === 'battle' ? AGAINST : ALONE)[participants], ages].filter(Boolean).join(' ');
    const part = partOf(dances);
    const style = { standard: 'Standard', latin: 'Latin' }[part];
    return [participants === 'solo' && 'Solo', dances.length && !(style && dances.length === 5) && `${dances.length}-Dance`,
      ages, style].filter(Boolean).join(' ');
  }

  /** WDSF group of a dancer or couple of these ages. */
  const groupOf = (ages) => ['juv1', 'juv2', 'jun1', 'jun2', 'youth', 'sen5', 'sen4', 'sen3', 'sen2', 'sen1', 'adult']
    .find((id) => fits({ age_group: id, ...agesOf(id) }, ages));
  /** The name without what the reader already knows: "Solo 4-Dance Junior 1" -> "4-Dance". */
  function shortName(c) {
    if (isStyle(c.dances || [])) return c.name;
    const group = groupName(c.age_group);
    const rest = c.participants === 'solo' ? c.name.replace(/^Solo /, '') : c.name;
    if (!group || !` ${rest} `.includes(` ${group} `)) return c.name;
    return ` ${rest} `.replace(` ${group} `, ' ').trim() || c.name;
  }

  // Ballroom dances usually put together in one category
  const SETS = [['W', 'CC'], ['W', 'Q', 'CC', 'JI'], ['W', 'T', 'Q', 'SB', 'CC', 'JI'], ['W', 'T', 'VW', 'Q', 'SB', 'CC', 'RU', 'JI'], STANDARD, LATIN, BALLROOM];

  /**
   * All categories that follow from a few answers: every dance (or set of
   * ballroom dances) for everyone who dances, in every age group.
   *   styles: codes; sets: lists of ballroom dances; who: solo, couple, group;
   *   groups / styleGroups: age groups; own: { min_age, max_age }; system
   */
  function combine({ styles = [], sets = [], who = [], groups = [], styleGroups = [], own = null, system }) {
    const ages = (ids) => [...ids.map((id) => ({ age_group: id, ...(agesOf(id) || { min_age: 0, max_age: NONE }) })), ...(own ? [{ age_group: '', ...own }] : [])];
    const all = [
      ...sets.flatMap((dances) => who.filter((w) => w !== 'group').flatMap((participants) => ages(groups)
        .map((a) => ({ participants, dances, judging_system: system === 'battle' ? 'skating' : system, ...a })))),
      ...styles.flatMap((d) => who.flatMap((participants) => ages(styleGroups).map((a) => ({ participants, dances: [d], judging_system: system, ...a })))),
    ];
    return all.map((c) => ({ ...c, name: nameOf(c) }));
  }

  // Battles: from how many on there is a selection round first, and which round it is with so many dancers
  const BATTLE_FROM_SELECTION = 16;
  const battleRound = (dancers, selected) => (dancers > BATTLE_FROM_SELECTION && !selected ? 'qualification'
    : dancers <= 2 ? 'final' : dancers <= 4 ? 'semifinal' : dancers <= 8 ? 'quarterfinal' : `r${2 ** Math.ceil(Math.log2(dancers)) / 2}`);

  // Ready-made programme: [participants, dances, groups, name]; off = not ticked at first
  const TEMPLATE = [
    ['solo', ['CC'], ['juv1', 'juv2', 'jun1', 'jun2plus'], 'Solo 1-Dance Beginners {group}'],
    ['solo', ['W', 'CC'], ['juv1', 'juv2', 'jun1', 'jun2plus']],
    ['solo', ['W', 'Q', 'CC', 'JI'], ['juv12', 'jun1', 'jun2plus']],
    ['solo', ['W', 'T', 'Q', 'SB', 'CC', 'JI'], ['juv12', 'jun1', 'jun2plus']],
    ['solo', ['W', 'T', 'VW', 'Q', 'SB', 'CC', 'RU', 'JI'], ['juv12', 'jun1', 'jun2plus']],
    ['solo', STANDARD, ['jun1', 'jun2', 'youthadult']],
    ['solo', ['SB', 'CC', 'RU', 'JI'], ['juv12']],
    ['solo', LATIN, ['jun1', 'jun2', 'youth', 'adult']],
    ['couple', ['CC'], ['juv12', 'jun12']],
    ['couple', ['W', 'CC'], ['juv12', 'jun12']],
    ['couple', ['W', 'Q', 'CC', 'JI'], ['juv12', 'jun12']],
    ['couple', ['W', 'T', 'Q', 'SB', 'CC', 'JI'], ['juv12', 'jun12']],
    ['couple', ['W', 'T', 'VW', 'Q', 'SB', 'CC', 'RU', 'JI'], ['juv12', 'jun12']],
    ['couple', [...STANDARD, ...LATIN], ['jun12']],
    ['couple', STANDARD, ['youth', 'adult']],
    ['couple', ['SB', 'CC', 'RU', 'JI'], ['rising'], 'Rising Stars Latin'],
    ['couple', LATIN, ['youth', 'adult']],
    ['couple', STANDARD, ['sen1', 'sen2', 'sen3', 'sen4', 'sen5'], null, 'off'],
    ['couple', LATIN, ['sen1', 'sen2', 'sen3', 'sen4', 'sen5'], null, 'off'],
    ...[['SB', 'Samba'], ['CC', 'Cha Cha'], ['RU', 'Rumba'], ['JI', 'Jive']].map(([d, name]) => ['couple', [d], ['proam'], `Pro-Am ${name}`, 'off']),
    ['couple', LATIN, ['proam'], 'Pro-Am Latin', 'off'],
  ].flatMap(([participants, dances, groups, name, off]) => groups.map((age_group) => {
    const c = { participants, dances, age_group, ...agesOf(age_group) };
    return { ...c, name: name ? name.replace('{group}', groupName(age_group)) : nameOf(c), off: !!off };
  }));

  return {
    DANCES: BALLROOM, STYLES, BATTLE_STYLES, STYLE_GROUPS, SETS, NONE, ownDance, danceCode, danceName, isStyle, combine, BATTLE_FROM_SELECTION, battleRound,
    GROUPS, CHOICES, TEMPLATE, groupName, agesOf, hasAgeLimit, fits, yearsOf, yearOf, shortDances, sectionOf, arrange, nameOf, groupOf, shortName,
  };
});
