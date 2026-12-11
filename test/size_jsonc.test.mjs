// Size cases from the Cinnabar evaluator run results (section 2, CN-run 2026-10-21), jsonc rules from FILE-30.
// "0%cm" follows the 1.26.70.3 client (golden zero-cm), which dropped the term; the Cinnabar run gave 12.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, resolveTerms } from '../src/engine/size.js';
import { parseJsonc } from '../src/engine/jsonc.js';

const env = { parent: 200, selfW: 80, selfH: 40, childSum: 30, childMax: 12, siblingMax: 50 };
const px = (x) => {
  const s = parseSize(x);
  if (s.kind !== 'terms') return s.kind;
  return resolveTerms(s, env);
};

const cases = [
  ['100c%', 200], ['50c%', 100], ['10', 0], ['10px', 10], ['50%cm', 12], ['200%cm', 12], ['0%cm', 0],
  ['100% - 10px 5px', 185], ['Fill', 0], ['fill', 'fill'], ['DEFAULT', 0], ['default', 'default'],
  ['100%sm - 4px', 46], ['56.25%x', 45], ['100 % - 2 px', 198], ['%', 0], [24, 24], ['100%c + 5px', 35],
];
for (const [input, want] of cases) test(`size ${JSON.stringify(input)}`, () => assert.equal(px(input), want));

test('jsonc accepts comments and leading zeros', () => {
  const r = parseJsonc('// head\n{ "a": 007, /* c */ "b": [1, 2] }');
  assert.equal(r.error, null);
  assert.deepEqual(r.value, { a: 7, b: [1, 2] });
});
test('trailing comma is an error and keeps earlier members', () => {
  const r = parseJsonc('{ "a": 1, "b": { "x": 2, }, "c": 3 }');
  assert.match(r.error, /Trailing comma/);
  assert.equal(r.value.a, 1);
  assert.equal(r.value.c, undefined);
});
test('unquoted key is an error', () => {
  assert.match(parseJsonc('{ a: 1 }').error, /Unquoted key/);
});

test('font layout: words wrap at spaces, a trailing newline adds no line', async () => {
  const { layoutText } = await import('../src/engine/font.js');
  const adv = () => 5;
  const r = layoutText('aaa bbb ccc\n', 1, 40, adv);
  assert.deepEqual(r.lineTexts.map((l) => l.text), ['aaa bbb', 'ccc']);
  assert.equal(r.h, 20);
});

test('font: in a Korean UI, ASCII in a text with Korean takes the unicode font, ASCII-only text keeps default8 (measured in game)', async () => {
  const { createMeasure } = await import('../src/engine/font.js');
  const fs = await import('node:fs');
  const metrics = JSON.parse(fs.readFileSync(new URL('../data/font-metrics.json', import.meta.url), 'utf8'));
  const ko = createMeasure(metrics, { unicodeAscii: true }), en = createMeasure(metrics);
  // "/menu" in a Korean sentence is 20 GUI px in game; alone, as an invite code is, it stays default8
  assert.equal(ko('/menu 또는').w - ko(' 또는').w, 21);
  assert.equal(ko('§eQHJUJB').w, 36);
  assert.equal(en('/menu 또는').w - en(' 또는').w, 30);
});
