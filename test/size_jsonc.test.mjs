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

test('font: one glyph page character moves the whole text to the glyph pages (NB-527, NB-541)', async () => {
  const { createMeasure } = await import('../src/engine/font.js');
  const fs = await import('node:fs');
  const metrics = JSON.parse(fs.readFileSync(new URL('../data/font-metrics.json', import.meta.url), 'utf8'));
  const width = (text, scale) => createMeasure(metrics)(text, scale).w;
  assert.equal(width('§eQHJUJB'), 36);
  const measured = { '一': 8, '一一': 16, 'ㄱ': 7, 'ㄱㄱ': 13, 'あ': 7, 'ᄀ': 9, '☃': 9, 'AA一': 16, '§lA一': 14, 가나: 14, 완료: 14 };
  for (const [text, want] of Object.entries(measured)) assert.equal(width(text), want, text);
  assert.equal(width('가', 1.5), 11);
});

test('font: font_type widths and line heights match the client (kit jui70-km-2)', async () => {
  const { createMeasure } = await import('../src/engine/font.js');
  const fs = await import('node:fs');
  const measure = createMeasure(JSON.parse(fs.readFileSync(new URL('../data/font-metrics.json', import.meta.url), 'utf8')));
  const size = (font, text, scale = 1) => { const { w, h } = measure(text, scale, Infinity, { font }); return [w, Math.round(h * 4)]; };
  const measured = [
    ['MinecraftTen', 'ABCD', [23, 47]], ['MinecraftTen', 'Hello World 123', [77, 47]], ['MinecraftTen', 'A가B', [15, 40]],
    ['MinecraftTen', 'ABCD\nABCD', [24, 80]], ['MinecraftTenEmoticon', 'ABCD', [23, 60]],
    ['smooth', 'ABCD', [21, 53]], ['smooth', 'Hello World 123', [59, 53]], ['smooth', 'A가B', [19, 53]], ['smooth', 'A\nA\nA', [6, 160]],
    ['SmoothSmall', 'ABCD', [21, 40]], ['unicode', 'ABCD', [16, 40]], ['rune', 'ABCD', [21, 40]],
    [undefined, "x('a' + 'b')", [48, 40]], [undefined, '(1 + 2)', [34, 40]],
  ];
  for (const [font, text, want] of measured) assert.deepEqual(size(font, text), want, `${font} ${text}`);
  assert.equal(measure('ABCD', 2, Infinity, { font: 'MinecraftTen' }).w, 45);
});
