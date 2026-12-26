'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { places } = require('../public/demo');
const { placeFinal } = require('../src/core/skating');

test('the demonstration on the home page counts like the real final', () => {
  const orders = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  const all = orders([1, 2, 3, 4]);
  for (let n = 0; n < 3000; n++) {
    const judges = Array.from({ length: 5 }, (_, j) => all[(n * (j * 7 + 3) + j * 5 + Math.floor(n / 24) * j) % 24]);
    const marks = Object.fromEntries([1, 2, 3, 4].map((c, i) => [c, judges.map((j) => j[i])]));
    const real = placeFinal(Object.entries(marks).map(([id, m]) => ({ id, marks: m })), 5);
    const mine = places(marks);
    for (const r of real) assert.strictEqual(mine[r.id], r.place, JSON.stringify(marks));
  }
});
