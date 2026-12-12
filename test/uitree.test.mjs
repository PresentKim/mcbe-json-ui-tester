import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hudHost } from '../src/engine/host.js';
import { analyzeScreen } from '../src/engine/analyze.js';
import { parseUiTree, compareTrees } from '../src/engine/uitree.js';

const image = (extra = {}) => ({ type: 'image', size: [10, 5], anchor_from: 'top_left', anchor_to: 'top_left', ...extra });

function tree(controls, hosts = [{}]) {
  const files = {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }),
    'ui/n.json': JSON.stringify({ namespace: 'n', r: { type: 'panel', size: ['100%', '100%'], controls } }),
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

test('a view that reads the target of an expression binding gets the global value (BND-26)', () => {
  const from = { type: 'panel', bindings: [{ binding_name: '(not #hotbar_visible)', binding_name_override: '#b' }] };
  const to = { type: 'label', text: '#t', bindings: [{ binding_type: 'view', source_control_name: 'from', source_property_name: "('R' + #b)", target_property_name: '#t' }] };
  assert.equal(tree([{ from }, { to }]).children[1].eff.text, 'Rtrue');
});
