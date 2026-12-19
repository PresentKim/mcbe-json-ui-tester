import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../src/engine/catalog.js';
import { buildTree } from '../src/engine/resolve.js';
import { Session, walk } from '../src/engine/bind.js';
import { layoutTree, findRendererIssues, findLayoutIssues } from '../src/engine/layout.js';
import { chestHost, PLATFORMS } from '../src/engine/host.js';
import { fromJson, num } from '../src/engine/expr.js';

const pack = (defs) => ({ name: 'p', files: { 'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }), 'ui/n.json': JSON.stringify({ namespace: 'n', ...defs }) } });
const label = (props) => ({ type: 'label', text: '#text', ...props });
const view = (src) => ({ binding_type: 'view', source_property_name: src, target_property_name: '#text' });

// The client computes a view binding only from the source control's property bag (NB-149), so a screen binds the
// globals a view reads first, as vanilla always does. These fixtures write only the view; this adds the global
// binding for each global it reads.
function bindGlobals(o, globals) {
  if (Array.isArray(o)) { o.forEach((x) => bindGlobals(x, globals)); return o; }
  if (!o || typeof o !== 'object') return o;
  if (Array.isArray(o.bindings)) {
    const have = new Set(o.bindings.map((b) => b?.binding_name_override || b?.binding_name).filter(Boolean));
    const add = [];
    for (const b of o.bindings) if (b?.binding_type === 'view' && !b.source_control_name && typeof b.source_property_name === 'string') {
      for (const m of b.source_property_name.match(/#[\w.]+/g) || []) if (m in globals && !have.has(m)) { have.add(m); add.push({ binding_name: m }); }
    }
    o.bindings = [...add, ...o.bindings];
  }
  for (const v of Object.values(o)) bindGlobals(v, globals);
  return o;
}

function run(defs, globals = {}, opts = { measured: true }, env = {}, collections = {}) {
  const cat = buildCatalog([pack(bindGlobals(structuredClone(defs), globals))]);
  const { tree } = buildTree(cat, 'n.r', env);
  const s = new Session(cat, tree, opts);
  s.run({ globals, collections, factories: {} });
  const byName = {};
  walk(tree, (n) => { byName[n.name] = n; });
  return { tree, s, byName };
}

for (const measured of [true, false]) {
  test(`$ inside a view expression is substituted as text (measured: ${measured})`, () => {
    const { byName } = run({ r: { type: 'panel', controls: [
      { a: label({ $v: 'hover_text', bindings: [{ binding_name: '#hover_text' }, view("('#' + $v)")] }) },
      { b: label({ $skip: '%.3s', bindings: [view('($skip * #hover_text)')] }) },
      { c: label({ $m: "'ab'", bindings: [view('(#marked - $m)')] }) },
    ] } }, { '#hover_text': 'hello', '#marked': 'abcd' }, { measured });
    assert.equal(byName.a.eff.text, 'hello');
    assert.equal(byName.b.eff.text, 'hel');
    assert.equal(byName.c.eff.text, 'abcd');
    assert.ok(!byName.a.bindDiags.some((d) => /BND-33/.test(d.msg)));
  });
}

test('variables block expressions take string and number variables', () => {
  const { byName } = run({
    cell: { type: 'label', variables: [
      { requires: '(true)', $cut: '($skip * $t)', $cutn: "(('%.' + $n + 's') * $t)" },
    ], controls: [{ s: { type: 'label', text: '$cut' } }, { n: { type: 'label', text: '$cutn' } }] },
    r: { type: 'panel', $t: 'abcdef', controls: [{ 'x@n.cell': { $skip: '%.2s', $n: 4 } }] },
  });
  assert.equal(byName.s.props.text, 'ab');
  assert.equal(byName.n.props.text, 'abcd');
});

test('a variable holding an expression gives its result to another expression (NB-232)', () => {
  const { byName } = run({ r: { type: 'label', $e: "('a' + 'b')", text: "('x' + $e)" } });
  assert.equal(byName.r.props.text, 'xab');
});

test('a $ property does not see the others of its definition (NB-232)', () => {
  const { byName } = run({ r: { type: 'label', $n: 'kc', $f: "('x' + $n)", text: '$f' } });
  assert.equal(byName.r.props.text, 'x');
});

test('a view expression without #property fails only that binding (BND-05)', () => {
  const { byName } = run({ r: label({ $v: 'x', bindings: [
    { binding_name: '#title_text', binding_name_override: '#text' },
    view("('a' + $v)"),
  ] }) }, { '#title_text': 'ok' });
  assert.equal(byName.r.eff.text, 'ok');
  assert.ok(byName.r.bindDiags.some((d) => /Must define a source property name/.test(d.msg)));
});

test('a binding whose ignored holds is skipped before it is checked', () => {
  const { byName } = run({ r: label({ $f: '', bindings: [
    { binding_name: '#title_text', binding_name_override: '#text' },
    { ignored: "($f = '')", binding_type: 'view', source_property_name: '$f', target_property_name: '#visible' },
  ] }) }, { '#title_text': 'ok' });
  assert.equal(byName.r.eff.text, 'ok');
  assert.equal(byName.r.effVisible, true);
  assert.ok(!byName.r.bindDiags.some((d) => d.level === 'error'));
});

test('labels draw only text values', () => {
  const { byName } = run({ r: { type: 'panel', controls: [
    { int: label({ bindings: [{ binding_name: '#i', binding_name_override: '#text' }] }) },
    { float: label({ bindings: [{ binding_name: '#f', binding_name_override: '#text' }] }) },
    { vfloat: label({ bindings: [view("('v' + #f)")] }) },
    { rint: label({ bindings: [view("('§r' + #i)")] }) },
    { lead: label({ bindings: [view("('§r' + (#s - 'x'))")] }) },
    { vbool: label({ bindings: [view("('v' + (#s = ''))")] }) },
    { reread: label({ bindings: [view("(#s - 'x')")] }) },
  ] } }, { '#i': 219, '#f': 2.5, '#s': ' 1,532/4,096x' });
  const t = (n) => byName[n].eff.text;
  assert.deepEqual([t('int'), t('float'), t('vfloat'), t('rint'), t('lead'), t('vbool'), t('reread')], ['', '', 'v', '§r219', '§r1', 'vfalse', '']);
});

test('$container_title is not substituted in a binding expression (HOST-19)', () => {
  const { byName } = run({ r: label({ bindings: [view('(#t + $container_title)')] }) }, { '#t': 'a' }, { measured: true }, { hostVars: { $container_title: 'Box' } });
  assert.equal(byName.r.eff.text, 'a');
  assert.ok(byName.r.bindDiags.some((d) => /HOST-19/.test(d.msg)));
});

test('chest stack count is empty for 0 and 1; durability bindings give the max as a float', () => {
  const items = chestHost({ slots: [{ count: 0 }, { count: 1 }, { count: 2 }, { count: 64, durability: 4242 }] }).collections.container_items;
  assert.deepEqual(items.map((s) => s['#inventory_stack_count']), ['', '', '2', '64']);
  assert.deepEqual(fromJson(items[3]['#item_durability_total_amount']), num(4242));
  assert.deepEqual(fromJson(items[3]['#item_durability_current_amount']), num(4242));
  assert.equal(items[0]['#item_durability_total_amount'], undefined);
});

test('touch slot press picks first and swaps with the next slot; auto place moves', () => {
  const btn = (to) => ({ type: 'button', button_mappings: [{ from_button_id: 'button.menu_select', to_button_id: to, mapping_type: 'pressed' }] });
  const defs = { r: { type: 'panel', controls: [{ take: btn('button.container_take_all_place_all') }, { auto: btn('button.container_auto_place') }] } };
  const touch = run(defs, {}, { measured: true }, { platform: PLATFORMS.pocket });
  assert.match(touch.s.press(touch.byName.take).msg, /swaps/);
  assert.match(touch.s.press(touch.byName.auto).msg, /moves at once/);
  const desk = run(defs, {}, { measured: true }, { platform: PLATFORMS.desktop });
  assert.doesNotMatch(desk.s.press(desk.byName.take).msg, /swaps/);
});

test('item and player renderers above an ancestor layer sum of 94 are reported; horse renderer is not', () => {
  const r = (renderer, layer) => ({ type: 'custom', renderer, size: [16, 16], layer });
  const { tree } = run({ r: { type: 'panel', layer: 50, controls: [
    { low: r('inventory_item_renderer', 44) },
    { mid: r('live_player_renderer', 46) },
    { high: r('inventory_item_renderer', 49) },
    { horse: r('live_horse_renderer', 900) },
  ] } });
  const issues = findRendererIssues(layoutTree(tree, { w: 100, h: 100 })).map((i) => [i.node.name, i.level]);
  assert.deepEqual(issues, [['mid', 'info'], ['high', 'warn']]);
});

test('a digits-only #entity_id on a horse renderer is reported (EXP-30)', () => {
  const horse = (id) => ({ type: 'custom', renderer: 'live_horse_renderer', size: [16, 16], bindings: [{ binding_type: 'view', source_property_name: `(#id_${id} - 'x')`, target_property_name: '#entity_id' }] });
  const { tree } = run({ r: { type: 'panel', controls: [{ digits: horse('d') }, { quoted: horse('q') }] } }, { '#id_d': '-4294967295x', '#id_q': '"-4294967295"x' });
  const issues = findRendererIssues(layoutTree(tree, { w: 100, h: 100 })).map((i) => i.node.name);
  assert.deepEqual(issues, ['digits']);
});

test('alpha and size values in a property_bag apply only when a binding writes them (FILE-24)', () => {
  const box = (bindings) => ({ type: 'image', size: [20, 20], property_bag: { '#alpha': 0, '#size_binding_x': 0.5, '#size_binding_y': 0.5 }, bindings });
  const { byName } = run({ r: { type: 'panel', controls: [
    { bag: box([]) },
    { bound: box([{ binding_type: 'view', source_property_name: '((#alpha = #alpha) * 0)', target_property_name: '#alpha' }]) },
  ] } });
  assert.deepEqual([byName.bag.eff.alpha, byName.bag.eff['#size_binding_x'], byName.bound.eff.alpha], [1, undefined, 0]);
});

test('a factory inside a pack factory cell builds only with an always length (COL-48)', () => {
  const len = (cond) => [{ binding_name: '#n', binding_name_override: '#collection_length', ...(cond && { binding_condition: cond }) }];
  const cat = buildCatalog([pack({
    r: { type: 'panel', controls: [{ outer: { type: 'factory', control_ids: { x: '@n.layout' } } }] },
    layout: { type: 'panel', controls: [
      { fa: { type: 'stack_panel', factory: { name: 'fa', control_name: '@n.cell_default' }, bindings: len() } },
      { fb: { type: 'stack_panel', factory: { name: 'fb', control_name: '@n.cell_always' }, bindings: len() } },
    ] },
    cell_default: { type: 'panel', controls: [{ inner: { type: 'stack_panel', factory: { name: 'g', control_name: '@n.leaf' }, bindings: len() } }] },
    cell_always: { type: 'panel', controls: [{ inner: { type: 'stack_panel', factory: { name: 'g', control_name: '@n.leaf' }, bindings: len('always') } }] },
    leaf: { type: 'panel', size: [1, 1] },
  })]);
  const { tree } = buildTree(cat, 'n.r');
  new Session(cat, tree, { measured: true }).run({ globals: { '#n': 2 }, collections: {}, factories: { outer: { roles: ['x'], vars: {} } } });
  const leaves = (name) => { let n = 0; walk(tree, (c) => { if (c.name === 'leaf' && c.parent.parent.parent.name === name) n++; }); return n; };
  assert.deepEqual([leaves('fa'), leaves('fb')], [0, 4]);
});

test('a length computed from #form_button_contents builds nothing (COL-36)', () => {
  const cat = buildCatalog([pack({
    r: { type: 'stack_panel', factory: { name: 'f', control_name: '@n.leaf' }, bindings: [{ binding_name: '(#form_button_length * 1)', binding_name_override: '#collection_length' }] },
    leaf: { type: 'panel', size: [1, 1] },
  })]);
  const { tree } = buildTree(cat, 'n.r');
  new Session(cat, tree, { measured: true }).run({ globals: { '#form_button_length': 3 }, collections: {}, factories: {} });
  assert.equal(tree.children.length, 0);
  assert.ok(tree.bindDiags.some((d) => /COL-36/.test(d.msg)));
});

test('#form_button_length keeps the largest form seen in the session (COL-34)', () => {
  const cat = buildCatalog([pack({ r: label({ bindings: [{ binding_name: '#form_button_length' }, { binding_type: 'view', source_property_name: "('n' + #form_button_length)", target_property_name: '#text' }] }) })]);
  const { tree } = buildTree(cat, 'n.r');
  const s = new Session(cat, tree, { measured: true });
  const host = (n) => ({ globals: { '#form_button_length': n }, collections: {}, factories: {} });
  s.run(host(93));
  s.run(host(4));
  assert.equal(tree.eff.text, 'n93');
  assert.ok(tree.bindDiags.some((d) => /COL-34/.test(d.msg)));
});

test('radio toggles group by toggle_name across parents and start at the default index (INP-12, INP-35)', () => {
  const radio = (extra = {}) => ({ type: 'toggle', radio_toggle_group: true, toggle_name: 'tab', toggle_group_default_selected: 1, toggle_on_button: 'on', toggle_off_button: 'off', button_mappings: [{ from_button_id: 'button.menu_select', to_button_id: 'button.menu_select', mapping_type: 'pressed' }], ...extra });
  const { byName, s } = run({ r: { type: 'panel', controls: [
    { row1: { type: 'stack_panel', controls: [{ a: radio() }, { b: radio() }] } },
    { row2: { type: 'stack_panel', controls: [{ c: radio() }] } },
    { none: radio({ toggle_name: 'other', toggle_group_default_selected: -1 }) },
  ] } });
  const state = () => ['a', 'b', 'c', 'none'].map((n) => byName[n].eff.toggle_state);
  assert.deepEqual(state(), [false, true, false, false]);
  s.press(byName.c);
  s.applyAll();
  assert.deepEqual(state(), [false, false, true, false]);
});

test('100%c across a horizontal stack adds the children heights (LAY-52)', () => {
  const { tree, byName } = run({ r: { type: 'panel', controls: [{ row: { type: 'stack_panel', orientation: 'horizontal', size: [100, '100%c'], controls: [
    { a: { type: 'panel', size: [40, 30] } }, { b: { type: 'panel', size: [40, 50] } },
  ] } }] } });
  layoutTree(tree, { w: 200, h: 200 });
  assert.deepEqual(byName.row.size, [100, 80]);
});

test('scroll cells with a label on its background layer, scroll areas over buttons and tall grids are reported (LAY-55, LAY-57, COL-49)', () => {
  const cell = (layer) => ({ type: 'panel', size: [40, 20], controls: [
    { bg: { type: 'image', texture: 'textures/ui/white', size: ['100%', '100%'] } },
    { t: { type: 'label', text: 'x', layer } },
  ] });
  const grid = (tmpl, rows, h = 20) => ({ type: 'grid', grid_dimensions: [1, rows], grid_item_template: tmpl, size: [40, rows * h] });
  const { tree } = run({
    same: cell(0), above: cell(3), tall: { type: 'panel', size: [10, 31] },
    r: { type: 'panel', controls: [
      { sv: { type: 'scroll_view', size: [100, 100], anchor_from: 'top_left', anchor_to: 'top_left', controls: [{ g1: grid('n.same', 1) }, { g2: { ...grid('n.above', 1), offset: [50, 0] } }] } },
      { btn: { type: 'button', size: [10, 10], offset: [20, 20], anchor_from: 'top_left', anchor_to: 'top_left' } },
      { big: grid('n.tall', 1000, 31) },
    ] },
  });
  const issues = findLayoutIssues(layoutTree(tree, { w: 200, h: 200 }));
  assert.deepEqual(issues.map((i) => [i.node.parent.name, /LAY-55|LAY-57|COL-49/.exec(i.msg)[0]]), [['same', 'LAY-55'], ['r', 'LAY-57'], ['r', 'COL-49']]);
});

test('string divided by a number, * 1 on a string and an expression collection binding are reported (EXP-49, EXP-16, BND-37)', () => {
  const coll = { binding_type: 'collection', binding_collection_name: 'form_buttons', binding_name: "('%.2s' * #form_button_text)", binding_name_override: '#text' };
  const { byName } = run({ r: { type: 'stack_panel', collection_name: 'form_buttons', controls: [
    { div: label({ bindings: [view("('' + (#s / 100))")] }) },
    { empty: label({ bindings: [view("('' + (#s / ''))")] }) },
    { num: label({ bindings: [view("('n' + ((#s - 0) / 100))")] }) },
    { mul: label({ bindings: [view("('' + (#s * 1))")] }) },
    { col: { type: 'panel', collection_index: 0, controls: [{ t: label({ bindings: [coll] }) }] } },
  ] } }, { '#s': '350' }, { measured: true }, {}, { form_buttons: [{ '#form_button_text': 'abc' }] });
  const rules = (n) => byName[n].bindDiags?.map((d) => /\[(EXP-49|NB-736|EXP-16|BND-37)\]/.exec(d.msg)?.[1]).filter(Boolean) ?? [];
  assert.deepEqual([rules('div'), rules('empty'), rules('num'), rules('mul'), rules('t')], [['EXP-49'], ['NB-736'], [], ['EXP-16'], ['BND-37']]);
  assert.equal(byName.num.eff.text, 'n3');
});

test('a fixed grid splits its width into equal cells and wraps templates wider than a cell (LAY-41)', () => {
  const grid = (tmpl) => ({ type: 'grid', grid_dimensions: [5, 1], grid_item_template: tmpl, size: [100, 14] });
  const { tree, byName } = run({
    small: { type: 'panel', size: [12, 14] }, full: { type: 'panel', size: ['100%', '100%'] },
    r: { type: 'panel', controls: [{ g: grid('n.small') }, { h: grid('n.full') }] },
  });
  layoutTree(tree, { w: 200, h: 200 });
  const xs = (g) => byName[g].children.map((c) => [c.rect.x - byName[g].rect.x, c.rect.y - byName[g].rect.y]);
  assert.deepEqual(xs('g'), [[0, 0], [20, 0], [40, 0], [60, 0], [80, 0]]);
  assert.deepEqual(xs('h').map(([x]) => x), [0, 0, 0, 0, 0]);
});

test('modifications on variables are skipped in measured mode (MOD-03)', () => {
  const files = (mods) => ({ name: 'p', files: { 'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }), 'ui/n.json': JSON.stringify({ namespace: 'n', r: { type: 'panel', variables: [{ requires: '(true)', $a: 1 }], modifications: mods } }) } });
  const mods = [{ array_name: 'variables', operation: 'insert_back', value: [{ requires: '(true)', $b: 2 }] }];
  const count = (measured) => buildCatalog([files(mods)], { measured }).defs.get('n.r').props.variables.length;
  assert.deepEqual([count(true), count(false)], [1, 2]);
});

test('collection_index reads only right under a collection parent, whatever the type (COL-02, COL-38, COL-50)', () => {
  const cell = (i, type = 'panel') => ({ [`c${type}${i}`]: { type, collection_index: i, size: [10, 10], controls: [{ [`t${type}${i}`]: label({ bindings: [{ binding_type: 'collection', binding_collection_name: 'form_buttons', binding_name: '#form_button_text', binding_name_override: '#text' }] }) }] } });
  const lab = (i) => ({ [`l${i}`]: label({ collection_index: i, bindings: [{ binding_type: 'collection', binding_collection_name: 'form_buttons', binding_name: '#form_button_text', binding_name_override: '#text' }] }) });
  const { byName } = run({ r: { type: 'panel', controls: [
    { s: { type: 'stack_panel', collection_name: 'form_buttons', controls: [cell(1), lab(2)] } },
    { p: { type: 'panel', collection_name: 'form_buttons', controls: [cell(2)] } },
  ] } }, {}, { measured: true }, {}, { form_buttons: [{ '#form_button_text': 'a' }, { '#form_button_text': 'b' }, { '#form_button_text': 'c' }] });
  assert.deepEqual([byName.tpanel1.eff.text, byName.tpanel2.eff.text, byName.l2.eff.text], ['b', 'a', 'c']);
  assert.ok(byName.p.bindDiags.some((d) => /COL-01/.test(d.msg)));
  assert.ok(byName.cpanel2.bindDiags.some((d) => /COL-38/.test(d.msg)));
});
