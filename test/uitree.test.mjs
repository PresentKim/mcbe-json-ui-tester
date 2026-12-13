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

const view = (source, target, extra = {}) => ({ binding_type: 'view', source_property_name: source, target_property_name: target, ...extra });
const MINE = "(not ((#text - 'my:') = #text))";
const line = (name) => ({ [name]: { type: 'label', text: '#msg', bindings: [view("(#text - 'my:')", '#msg')] } });
const chatRows = (cell) => {
  const chat = { type: 'stack_panel', size: [100, '100%c'], factory: { name: 'chat_item_factory', control_ids: { chat_item: '@n.cell' } } };
  return tree([{ chat }], [{ chat: ['my:one', 'two'] }], { cell: { type: 'panel', size: ['100%', 11], ...cell } }).children[0].children;
};

test('a control inside a chat row reads the line from #text (measured, kit jui70-kn-2)', () => {
  assert.deepEqual(chatRows({ controls: [line('m')] }).map((row) => row.children[0].eff.text), ['one', 'two']);
});

test('a literal label in a chat row keeps its text', () => {
  assert.equal(chatRows({ controls: [{ m: { type: 'label', text: 'fixed' } }] })[0].children[0].eff.text, 'fixed');
});

for (const [where, cell, shown] of [
  ['its own #text', { controls: [line('m')], bindings: [view(MINE, '#visible')] }, [true, true]],
  ['a bag default', { property_bag: { '#text': '' }, controls: [line('m')], bindings: [view(MINE, '#visible')] }, [false, false]],
  ['a label inside it', { controls: [line('m')], bindings: [view(MINE, '#visible', { source_control_name: 'm' })] }, [false, false]],
]) test(`a chat row that filters on ${where} shows ${shown[0] ? 'every' : 'no'} line (measured, kit jui70-kn-5)`, () => {
  assert.deepEqual(chatRows(cell).map((row) => row.effVisible), shown);
});

test('a panel inside a chat row filters the lines (measured, kit jui70-kn-5)', () => {
  const inner = { type: 'panel', size: ['100%', 11], controls: [line('m')], bindings: [view(MINE, '#visible')] };
  assert.deepEqual(chatRows({ size: ['100%', '100%c'], controls: [{ inner }] }).map((row) => row.rect.h), [11, 0]);
});

test('a control_ids cell sees the variables another factory passed, not those of its own factory (measured, kit jui70-kn-2)', () => {
  const host = (name, id, value, extra) => ({ type: 'panel', $v: value, factory: { name, control_ids: { [id]: '@n.cell' }, ...extra } });
  const controls = [
    { a: host('hud_actionbar_text_factory', 'hud_actionbar_text', 'one', { factory_variables: ['$v'] }) },
    { b: host('hud_actionbar_text_factory', 'hud_actionbar_text', 'two') },
  ];
  const texts = (list) => tree(list, [{ actionbar: 'x' }], { cell: { type: 'label', '$v|default': 'none', text: '$v' } }).children.map((c) => c.children[0].eff.text);
  assert.deepEqual([texts(controls), texts([controls[1]])], [['one', 'one'], ['none']]);
});

test('a failed #visible expression shows a hidden control, a missing property does not (measured, kit jui70-kn-1)', () => {
  const hidden = (source) => ({ type: 'panel', visible: false, property_bag: { '#n': 3 }, bindings: [view(source, '#visible')] });
  assert.deepEqual(tree([{ a: hidden('(#n >= 2)') }, { b: hidden('(#nothing * 1)') }]).children.map((c) => c.effVisible), [true, false]);
});

test('an inherited sibling width passes max_size (measured, kit jui70-kn-1)', () => {
  const controls = [{ wide: image({ size: [60, 6] }) }, { own: image({ max_size: [40, 6], inherit_max_sibling_width: true }) }];
  assert.equal(tree(controls).children[1].rect.w, 60);
});

test('a declared grid child past the cell count sits one cell before the first (measured, kit jui70-kn-1)', () => {
  const g = { type: 'grid', size: [28, 8], anchor_from: 'top_left', anchor_to: 'top_left', grid_dimensions: [2, 1], grid_item_template: 'n.cell', controls: [{ a: image() }, { b: image() }, { c: image() }] };
  assert.deepEqual(tree([{ g }], [{}], { cell: image() }).children[0].children.map((c) => [c.rect.x, c.rect.y]), [[0, 0], [14, 0], [-14, 0]]);
});

test('a %cm panel around an unsolvable button has no size (measured, kit jui70-kn-1)', () => {
  const button = { type: 'button', size: ['100%c', '100%c'], controls: [{ d: image({ size: ['100%', '100%'] }) }] };
  const { rect } = tree([{ p: { type: 'panel', size: ['100%cm', '100%cm'], controls: [{ wide: image({ size: [48, 10] }) }, { button }] } }]).children[0];
  assert.deepEqual([rect.w, rect.h], [0, 0]);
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
