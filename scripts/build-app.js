'use strict';
/**
 * Collects the judge's app in ./www for the phone and tablet build (npm run app).
 * The website for organizers is left out: the app only opens the code page,
 * and the head judge's page for a head judge's code.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const from = path.join(root, 'public');
const to = path.join(root, 'www');
const PAGES = ['judge.html', 'chairman.html'];

fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to);
const copy = (name, as = name) => fs.cpSync(path.join(from, name), path.join(to, as), { recursive: true });

const files = new Set(PAGES);
for (const page of PAGES) {
  const html = fs.readFileSync(path.join(from, page), 'utf8');
  for (const [, name] of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="\/([^"]+)"/g)) files.add(name);
}
files.forEach((name) => copy(name));
copy('fonts');
copy('judge.html', 'index.html');
console.log(`www: ${[...files].join(', ')}, fonts`);
