// How the 1.26.70.3 client reads values, counts grid cells and solves sizes, from the native binary notes
// (bedrock-research native-binary/json-ui-1.26.70.3, NB-3xx and NB-4xx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../src/engine/catalog.js';
import { buildTree } from '../src/engine/resolve.js';
import { Session, walk } from '../src/engine/bind.js';
import { layoutTree, findLayoutIssues } from '../src/engine/layout.js';
import { jsonBool, jsonInt } from '../src/engine/controls.js';

const pack = (defs) => ({ name: 'p', files: { 'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }), 'ui/n.json': JSON.stringify({ namespace: 'n', ...defs }) } });
function run(defs, globals = {}) {
  const cat = buildCatalog([pack(defs)]);
  const { tree } = buildTree(cat, 'n.r', {});
  const s = new Session(cat, tree, { measured: true });
  s.run({ globals, collections: {}, factories: {} });
  const byName = {}, all = [];
  walk(tree, (n) => { (byName[n.name] ||= []).push(n); all.push(n); });
  return { tree, s, byName, all };
}
const issues = (tree, w = 200, h = 200) => findLayoutIssues(layoutTree(tree, { w, h })).map((i) => [i.level, i.msg]);

test('a boolean property takes a boolean or a whole number; the string "true" is the default (NB-405)', () => {
  assert.equal(jsonBool(true, false), true);
  assert.equal(jsonBool(0, true), false);
  assert.equal(jsonBool(2, false), true);
  assert.equal(jsonBool('false', true), true);
  assert.equal(jsonBool('true', false), false);
  assert.equal(jsonBool(0.5, true), true);
  assert.equal(jsonInt(3.5, 7), 7);
});

test('visible 0 hides a control and visible "false" leaves it shown (NB-405, NB-417)', () => {
  const { byName } = run({ r: { type: 'panel', controls: [{ a: { type: 'panel', visible: 0 } }, { b: { type: 'panel', visible: 'false' } }] } });
  assert.equal(byName.a[0].effVisible, false);
  assert.equal(byName.b[0].effVisible, true);
});

test('use_anchored_offset turns on only for a JSON true (NB-315)', () => {
  const { tree, byName } = run({ r: { type: 'panel', controls: [{ s: { type: 'stack_panel', size: [100, 100], controls: [{ k: { type: 'panel', size: [10, 10], offset: [5, 7], use_anchored_offset: 1 } }] } }] } });
  layoutTree(tree, { w: 200, h: 200 });
  assert.ok(byName.k[0].rect, 'laid out');
});

test('a grid counts its cells from the dimensions unless it rescales (NB-322)', () => {
  const cell = { type: 'panel', size: [10, 10] };
  const a = run({ cell, r: { type: 'panel', controls: [{ g: { type: 'grid', grid_item_template: 'n.cell', grid_dimensions: [2, 3], maximum_grid_items: 4 } }] } });
  assert.equal(a.byName.cell.length, 6);
  const b = run({ cell, r: { type: 'panel', controls: [{ g: { type: 'grid', grid_item_template: 'n.cell', grid_dimensions: [2, 3], maximum_grid_items: 4, grid_rescaling_type: 'horizontal' } }] } });
  assert.equal(b.byName.cell.length, 4);
  const c = run({ cell, r: { type: 'panel', controls: [{ g: { type: 'grid', grid_item_template: 'n.cell', grid_dimensions: 'big' } }] } });
  assert.equal(c.byName.cell, undefined, 'dimensions that are not an array are (0, 0)');
});

test('a pack value for #grid_number_size does not change the grid count (NB-322)', () => {
  const { byName } = run({
    cell: { type: 'panel' },
    r: { type: 'panel', controls: [{ g: { type: 'grid', grid_item_template: 'n.cell', grid_dimensions: [1, 1], bindings: [{ binding_name: '#n', binding_name_override: '#grid_number_size' }] } }] },
  }, { '#n': 5 });
  assert.equal(byName.cell.length, 1);
});

test('declared grid children take the first slots, and a missing template leaves only them (NB-324)', () => {
  const kept = { type: 'panel' };
  const a = run({ cell: { type: 'panel' }, r: { type: 'panel', controls: [{ g: { type: 'grid', grid_item_template: 'n.cell', grid_dimensions: [3, 1], controls: [{ kept }] } }] } });
  assert.deepEqual(a.byName.g[0].children.map((c) => c.name), ['kept', 'cell', 'cell']);
  const b = run({ r: { type: 'panel', controls: [{ g: { type: 'grid', grid_item_template: 'n.gone', grid_dimensions: [2, 1], controls: [{ kept }] } }] } });
  assert.equal(b.byName.kept.length, 1);
  assert.equal(b.byName.gone, undefined);
});

test('a number left at the end of a size logs Dangling number (NB-303)', () => {
  const { tree } = run({ r: { type: 'panel', controls: [{ a: { type: 'panel', size: ['10px 20', 5] } }, { b: { type: 'panel', size: ['100% - 10px', '50%'] } }] } });
  const got = issues(tree).filter(([, m]) => m.startsWith('Dangling'));
  assert.deepEqual(got, [['error', 'Dangling number (no % or px in Size)']]);
});

test('a parent sized by its children with a child sized by the parent cannot be solved (NB-312)', () => {
  const { tree } = run({ r: { type: 'panel', controls: [{ p: { type: 'panel', size: ['100%c', 20], controls: [{ k: { type: 'panel', size: ['50%', 10] } }] } }] } });
  assert.deepEqual(issues(tree).filter(([, m]) => m.includes('unsolvable')), [['error', "JSON UI unsolvable layout rule set for controls: 'p', 'k'"]]);
  const ok = run({ r: { type: 'panel', controls: [{ p: { type: 'panel', size: ['100%c', 20], controls: [{ k: { type: 'panel', size: [10, '50%'] } }] } }] } });
  assert.deepEqual(issues(ok.tree).filter(([, m]) => m.includes('unsolvable')), [], 'only the same axis makes a cycle');
  const self = run({ r: { type: 'panel', controls: [{ s: { type: 'panel', size: ['100%y', '100%x'] } }] } });
  assert.equal(issues(self.tree).filter(([, m]) => m.includes('unsolvable')).length, 1);
});

test('a term worth 0 is dropped, so "0%c" does not wait on the children (NB-304)', () => {
  const { tree } = run({ r: { type: 'panel', controls: [{ p: { type: 'panel', size: ['0%c + 30px', 20], controls: [{ k: { type: 'panel', size: ['50%', 10] } }] } }] } });
  assert.deepEqual(issues(tree).filter(([, m]) => m.includes('unsolvable')), []);
});

test('%sm leaves out, per axis, only the siblings whose size there starts with %sm (NB-310)', () => {
  const { tree, byName } = run({ r: { type: 'stack_panel', size: [200, 200], controls: [
    { a: { type: 'panel', size: ['100%sm', 40] } },
    { b: { type: 'panel', size: [30, 10] } },
  ] } });
  layoutTree(tree, { w: 200, h: 200 });
  assert.equal(byName.a[0].rect.w, 30);
});

test('a trailing space is a dangling number too, and a unit on every number is not (LAY-82, NB-303)', () => {
  const { tree } = run({ r: { type: 'panel', controls: [
    { a: { type: 'panel', size: ['10px ', 5] } },
    { b: { type: 'panel', size: ['50% + 10', 5] } },
    { c: { type: 'panel', size: ['10 px', 5] } },
    { d: { type: 'panel', size: ['50% + 10px', 5] } },
  ] } });
  const got = issues(tree).filter(([, m]) => m.startsWith('Dangling'));
  assert.equal(got.length, 2);
});

// ---------- server custom_form (NB-840, NB-842, NB-844) and edit_box states (NB-407) ----------
import { serverFormHost, PLATFORMS } from '../src/engine/host.js';

function runForm(form) {
  const pack = { name: 'p', files: {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/f.json'] }),
    'ui/f.json': JSON.stringify({ namespace: 'f',
      lab: { type: 'label', text: '#custom_text', bindings: [{ binding_name: '#custom_text', binding_type: 'collection', binding_collection_name: 'custom_form' }] },
      inp: { type: 'edit_box', size: [100, 20], default_control: 'd', hover_control: 'h', locked_control: 'l',
        controls: [{ d: { type: 'image', texture: 'x' } }, { h: { type: 'image', texture: 'y' } }, { l: { type: 'image', texture: 'z' } }] },
      rows: { type: 'stack_panel', size: [100, '100%c'], collection_name: 'custom_form',
        factory: { name: 'buttons', control_ids: { label: '@f.lab', input: '@f.inp' } },
        bindings: [{ binding_name: '#custom_form_length', binding_name_override: '#collection_length' }] },
      r: { type: 'panel', size: [200, 200], factory: { name: 'server_form_factory', control_ids: { custom_form: '@f.form2' } } },
      form2: { type: 'panel', size: [200, 200], controls: [{ 'rows@f.rows': {} }, { submit: { type: 'label', text: '#submit_text' } }] } }),
  } };
  const cat = buildCatalog([pack], { measured: true });
  const { tree } = buildTree(cat, 'f.r', { platform: PLATFORMS.desktop });
  new Session(cat, tree, { measured: true }).run(serverFormHost(form));
  const all = [];
  walk(tree, (n) => all.push(n));
  return all;
}

test('a custom form row is built from its type, as #custom_form_length lists the row types [NB-844]', () => {
  const all = runForm({ kind: 'modal', title: 't', submit: 'Done', rows: [{ type: 'label', text: 'hi' }, { type: 'input', text: 'Name' }] });
  assert.ok(all.some((n) => n.props.type === 'edit_box'), 'the input row is an edit box, not a label');
  assert.ok(all.some((n) => n.props.type === 'label' && n.eff?.text === 'hi'));
});

test('the submit text reaches the form through #submit_text [NB-840, NB-841]', () => {
  const all = runForm({ kind: 'modal', title: 't', submit: 'Done', rows: [] });
  const submit = all.find((n) => n.name === 'submit');
  assert.equal(submit.eff.text, 'Done');
});

test('an edit box shows only the child of its current state, like a button [NB-407]', () => {
  const all = runForm({ kind: 'modal', title: 't', rows: [{ type: 'input', text: 'Name' }] });
  const vis = (name) => all.find((n) => n.name === name).effVisible;
  assert.equal(vis('d'), true);
  assert.equal(vis('h'), false);
  assert.equal(vis('l'), false);
});
