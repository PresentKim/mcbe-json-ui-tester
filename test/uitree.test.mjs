import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hudHost } from '../src/engine/host.js';
import { analyzeScreen } from '../src/engine/analyze.js';
import { parseUiTree, compareTrees } from '../src/engine/uitree.js';

const image = (extra = {}) => ({ type: 'image', size: [10, 5], anchor_from: 'top_left', anchor_to: 'top_left', ...extra });

function tree(controls, hosts = [{}], defs = {}) {
  const list = typeof controls === 'string' ? controls : JSON.stringify(controls);
  const files = {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }),
    'ui/n.json': `${JSON.stringify({ namespace: 'n', ...defs }).slice(0, -1)},"r":{"type":"panel","size":["100%","100%"],"controls":${list}}}`,
  };
  const shown = hosts.map(hudHost);
  return analyzeScreen({ packs: [{ name: 'p', files }], root: 'n.r', host: shown.at(-1), earlierHosts: shown.slice(0, -1) }).tree;
}

const client = (lines) => parseUiTree(`gui 427x240, client 1708x960\n  r [panel]  0,0 1708x960 layer=0\n${lines}`, 'r');

test('a client tree with the same names and places has no difference', () => {
  const same = compareTrees(client('    a [image]  0,0 40x20 layer=0\n'), tree([{ a: image() }]));
  assert.deepEqual(same.differences, []);
});

test('a moved, a missing and an extra control are told apart', () => {
  const found = compareTrees(client('    a [image]  40,0 40x20 layer=0\n    gone [image]  0,0 40x20 layer=0\n'), tree([{ a: image() }, { more: image() }]));
  assert.deepEqual(found.differences.map((d) => d.kind).sort(), ['extra', 'missing', 'rect']);
});

test('a view binding on its own value stops at 20 steps over several updates (NB-645)', () => {
  const count = { type: 'panel', property_bag: { '#n': 0 }, bindings: [{ binding_type: 'view', source_property_name: '(#n + 1)', target_property_name: '#n' }] };
  const once = tree([{ count }]).children[0].bag.get('#n').v;
  assert.equal(tree([{ count }], [{}, { title: 'A' }, { title: 'B' }]).children[0].bag.get('#n').v, once);
});

test('cells put at the front of a stack already laid out share its start', () => {
  const chat = { type: 'stack_panel', orientation: 'horizontal', size: [100, 5], factory: { name: 'chat_item_factory', control_ids: { chat_item: '@n.cell' }, insert_location: 'front' }, controls: [{ mk: image() }] };
  const xs = (hosts) => tree([{ chat }], hosts, { cell: image() }).children[0].children.map((c) => c.rect.x);
  const start = xs([{}])[0];
  assert.deepEqual(xs([{}, { chat: ['1', '2'] }]), [start, start, start]);
  assert.deepEqual(xs([{ chat: ['1', '2'] }]), [start, start + 10, start + 20]);
});

test('notify_on_ellipses sets #using_ellipses on the named control (NB-538)', () => {
  const label = (text) => ({ type: 'label', text, size: [30, 10], notify_on_ellipses: ['mark'] });
  const mark = { type: 'panel' };
  const flag = (text) => tree([{ a: label(text) }, { mark }]).children[1].bag.get('#using_ellipses').v;
  assert.deepEqual([flag('AAAA AAAA'), flag('AAA')], [true, false]);
});

test('a whole real as #collection_length makes one cell (NB-907)', () => {
  const list = (length) => `{"type":"stack_panel","property_bag":{"#collection_length":${length}},"factory":{"name":"f","control_name":"n.cell"}}`;
  const cells = (length) => tree(`[{"a":${list(length)}}]`, [{}], { cell: image() }).children[0].children.length;
  assert.deepEqual([cells('3'), cells('3.0')], [3, 1]);
});

const counter = (expression, extra = {}, first = []) => ({ type: 'panel', property_bag: { '#n': 0, ...extra }, bindings: [...first, { binding_type: 'view', source_property_name: expression, target_property_name: '#n' }] });
const counterState = (node, index) => node.bindState.get(`counter${index}`);

test('a counter that names itself once stops at 20, twice goes on to its end (NB-645)', () => {
  const [one, two] = tree([{ one: counter('(#n + 1)') }, { two: counter('(#n + (#n < 100))') }]).children;
  assert.deepEqual([one.bag.get('#n').v, counterState(one, 0).loops], [20, 1]);
  assert.deepEqual([two.bag.get('#n').v, counterState(two, 0).loops], [100, 33]);
});

test('a counter reset by another view counts the length of a text (BND-30)', () => {
  const reset = { binding_type: 'view', source_property_name: "(0 * (#s = 'a'))", target_property_name: '#n' };
  const length = (s) => tree([{ c: counter("(#n + (not ((('%.' + #n + 's') * #s) = #s)))", { '#s': s }, [reset]) }]).children[0].bag.get('#n').v;
  assert.deepEqual([3, 19, 40, 100].map((n) => length('q'.repeat(n))), [3, 19, 40, 100]);
});

test('a counter that never settles is reported', () => {
  const node = tree([{ c: counter('(#n + 1 + (#n < 0))') }]).children[0];
  assert.ok(node.bindDiags.some((d) => d.msg.includes('never settles')));
});

test('a view that reads the target of an expression binding gets the global value (BND-26)', () => {
  const from = { type: 'panel', bindings: [{ binding_name: '(not #hotbar_visible)', binding_name_override: '#b' }] };
  const to = { type: 'label', text: '#t', bindings: [{ binding_type: 'view', source_control_name: 'from', source_property_name: "('R' + #b)", target_property_name: '#t' }] };
  assert.equal(tree([{ from }, { to }]).children[1].eff.text, 'Rtrue');
});
