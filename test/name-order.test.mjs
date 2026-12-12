import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../src/engine/catalog.js';
import { buildTree } from '../src/engine/resolve.js';
import { Session, walk } from '../src/engine/bind.js';

const pack = (defs, file = 'ui/n.json', ns = 'n') => ({ name: 'p', files: { 'ui/_ui_defs.json': JSON.stringify({ ui_defs: [file] }), [file]: JSON.stringify({ namespace: ns, ...defs }) } });
const src = (v) => ({ type: 'panel', size: [0, 0], property_bag: { '#v': v } });
const reader = (name, extra = {}) => ({ type: 'label', text: '#text', bindings: [{ binding_type: 'view', source_control_name: name, source_property_name: '#v', target_property_name: '#text', ...extra }] });

function run(packs, root = 'n.r', host = { globals: {}, collections: {}, factories: {} }, opts = { measured: true }) {
  const cat = buildCatalog(packs, opts);
  const { tree } = buildTree(cat, root);
  const s = new Session(cat, tree, opts);
  s.run(host);
  const byName = {};
  const errors = [];
  walk(tree, (n) => { byName[n.name] = n; for (const d of n.bindDiags || []) if (d.level === 'error') errors.push(d.msg); });
  return { byName, errors, cat };
}

test('a named source made after the reader is not found (1.26.70.3)', () => {
  const { byName, errors } = run([pack({ r: { type: 'panel', controls: [
    { early: reader('data') },
    { data: src('x') },
    { late: reader('data') },
  ] } })]);
  assert.equal(byName.late.eff.text, 'x');
  assert.equal(byName.early.eff.text, '');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /JSON UI control name could not be resolved: 'data' \(referenced by control 'early'\)/);
});

test('a reader finds its own descendants and its ancestors', () => {
  const { byName, errors } = run([pack({ r: { type: 'panel', property_bag: { '#v': 'root' }, controls: [
    { box: { type: 'label', text: '#text', bindings: [{ binding_type: 'view', source_control_name: 'inner', source_property_name: '#v', target_property_name: '#text' }],
      controls: [{ inner: src('child') }, { up: reader('r') }] } },
  ] } })]);
  assert.equal(byName.box.eff.text, 'child');
  assert.equal(byName.up.eff.text, 'root');
  assert.deepEqual(errors, []);
});

test('a factory cell made in the first build sees only what came before its factory', () => {
  const defs = { cell: reader('ids'), r: { type: 'panel', controls: [
    { moves: { type: 'collection_panel', collection_name: 'items', factory: { name: 'f', control_name: 'n.cell' }, property_bag: { '#collection_length': 2 } } },
    { ids: src('|1|') },
  ] } };
  const { errors } = run([pack(defs)], 'n.r', { globals: {}, collections: { items: [{}, {}] }, factories: {} });
  assert.ok(errors.some((e) => /could not be resolved: 'ids' \(referenced by control 'cell'\)/.test(e)), 'a control_name cell takes the template name, as in the 1.26.70.3 log');
});

// SkyGear sg_quick before 316337c: a path key inserts the quick bar into a nested vanilla panel, and the bar
// named its ids control after the buttons that read it. The 26.70.3 client logged the error on every chest.
test('path key modifications insert into the nested control', () => {
  const vanilla = { name: 'vanilla', vanilla: true, files: {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/chest_screen.json'] }),
    'ui/chest_screen.json': JSON.stringify({ namespace: 'chest', r: { type: 'panel', controls: [
      { 'root_panel': { type: 'panel', controls: [{ chest_panel: { type: 'panel' } }] } },
    ] } }),
  } };
  const user = { name: 'p', files: {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/q.json'] }),
    'ui/chest_screen.json': JSON.stringify({ namespace: 'chest', 'r/root_panel': { modifications: [
      { array_name: 'controls', operation: 'insert_back', value: [{ 'bar@q.bar': {} }] },
    ] } }),
    'ui/q.json': JSON.stringify({ namespace: 'q',
      bar: { type: 'stack_panel', controls: [{ 'put@q.put': {} }, { 'sg_ids@q.ids': {} }] },
      put: reader('sg_ids'),
      ids: src('|1|'),
    }),
  } };
  const { byName, errors } = run([vanilla, user], 'chest.r');
  assert.ok(byName.bar, 'the inserted bar is built');
  assert.equal(byName.r.children[0].children.map((c) => c.name).join(), 'chest_panel,bar');
  assert.ok(errors.some((e) => /could not be resolved: 'sg_ids' \(referenced by control 'put'\)/.test(e)));
});
