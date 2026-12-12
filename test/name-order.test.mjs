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

test('an ordinary control finds a source made after it: the screen looks sources up once it is made (NB-107)', () => {
  const { byName, errors } = run([pack({ r: { type: 'panel', controls: [
    { early: reader('data') },
    { data: src('x') },
    { late: reader('data') },
    { sib: reader('data', { resolve_sibling_scope: true }) },
  ] } })]);
  assert.equal(byName.early.eff.text, 'x');
  assert.equal(byName.late.eff.text, 'x');
  assert.equal(byName.sib.eff.text, 'x');
  assert.deepEqual(errors, []);
});

test('a name that is nowhere is logged as the client does, once per control (NB-102)', () => {
  const { errors } = run([pack({ r: { type: 'panel', controls: [{ a: reader('nothing') }] } })]);
  assert.deepEqual(errors, ["JSON UI control name could not be resolved: 'nothing' (referenced by control 'a')"]);
});

test('ancestor scope looks at the control itself and its ancestors only (NB-102)', () => {
  const { byName, errors } = run([pack({ r: { type: 'panel', property_bag: { '#v': 'root' }, controls: [
    { me: { ...reader('me', { resolve_ancestor_scope: true }), property_bag: { '#v': 'self' } } },
    { other: reader('data', { resolve_ancestor_scope: true }) },
    { data: src('x') },
  ] } })]);
  assert.equal(byName.me.eff.text, 'self');
  assert.equal(byName.other.eff.text, '');
  assert.equal(errors.length, 1);
});

test('the screen cannot see inside cells that a factory adds later (NB-107, NB-109)', () => {
  const defs = { cell: { type: 'panel', controls: [{ inside: src('c') }] }, r: { type: 'panel', controls: [
    { reader: reader('inside') },
    { list: { type: 'collection_panel', collection_name: 'items', factory: { name: 'f', control_name: 'n.cell' } } },
  ] } };
  const { byName, errors } = run([pack(defs)], 'n.r', { globals: {}, collections: { items: [{}] }, factories: {} });
  assert.equal(byName.reader.eff.text, '');
  assert.ok(errors.some((e) => /could not be resolved: 'inside' \(referenced by control 'reader'\)\. .*NB-107/.test(e)));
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

test('a factory template looks its sources up while the screen is still being made (NB-108)', () => {
  const defs = { cell: reader('ids'), r: { type: 'panel', controls: [
    { moves: { type: 'collection_panel', collection_name: 'items', factory: { name: 'f', control_name: 'n.cell' } } },
    { ids: src('|1|') },
  ] } };
  const { byName, errors } = run([pack(defs)], 'n.r', { globals: {}, collections: { items: [{}, {}] }, factories: {} });
  const proto = errors.filter((e) => /could not be resolved: 'ids' \(referenced by control 'cell'\)/.test(e));
  assert.equal(proto.length, 1, 'the template logs once, named by its definition');
  assert.match(proto[0], /NB-108/);
  const cells = byName.moves.children;
  assert.equal(cells.length, 2);
  assert.ok(cells.every((c) => c.eff.text === '|1|'), 'the cells look again and find it');
});

test('a factory template finds what is made before it, its owner\'s controls included, and a grid template does not (NB-106)', () => {
  const defs = { cell: reader('mine'), gcell: reader('gmine'), r: { type: 'panel', controls: [
    { before: src('b') },
    { moves: { type: 'collection_panel', collection_name: 'items', factory: { name: 'f', control_ids: { button: 'n.cell' } }, controls: [{ mine: src('m') }] } },
    { g: { type: 'grid', grid_dimensions: [2, 1], grid_item_template: 'n.gcell', controls: [{ gmine: src('g') }] } },
  ] } };
  const { errors } = run([pack(defs)], 'n.r', { globals: {}, collections: { items: [{ role: 'button' }, { role: 'button' }] }, factories: {} });
  assert.ok(!errors.some((e) => /'mine'/.test(e)));
  assert.ok(errors.some((e) => /could not be resolved: 'gmine' \(referenced by control 'gcell'\)/.test(e)));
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
  assert.equal(byName.put.eff.text, '|1|');
  assert.deepEqual(errors, []);
});
