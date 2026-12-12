import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeScreen } from '../src/engine/analyze.js';
import { findHazards } from '../src/engine/hazards.js';
import { chestHost, hudHost } from '../src/engine/host.js';

const view = (from, to, extra = {}) => ({ binding_type: 'view', source_property_name: from, target_property_name: to, ...extra });
const slotName = (extra = {}) => ({ binding_type: 'collection', binding_collection_name: 'container_items', binding_name: '#hover_text', ...extra });
const chest = chestHost({ slots: [{ id_aux: 1, count: 4, name: 'a' }] });
const slots = (controls) => [{ s: { type: 'stack_panel', collection_name: 'container_items', controls } }];

function hazards(controls, { host = chest, defs = {} } = {}) {
  const files = {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }),
    'ui/n.json': JSON.stringify({ namespace: 'n', cell: { type: 'image', size: [10, 10] }, ...defs, r: { type: 'panel', size: ['100%', '100%'], controls } }),
  };
  const run = analyzeScreen({ packs: [{ name: 'p', files }], root: 'n.r', host });
  return [...findHazards(run.session).map((h) => `${h.node.name} ${h.level} ${h.msg.match(/\[([^\]]+)\]$/)[1]}`), ...run.findings.filter((f) => f.msg.includes('EXP-17')).map(() => 'EXP-17')];
}

const rebuilt = (bindings) => slots([{ f: { type: 'panel', collection_index: 0, property_bag: { '#l_a': ['x'] }, factory: { name: 'ff', control_ids: { x: '@n.cell' } }, bindings } }]);

test('a factory keyed by a slot name is made again on every slot press', () => {
  assert.deepEqual(hazards(rebuilt([slotName(), view("('#l_' + #hover_text)", '#collection_length')])), ['f warn HOST-50, BND-18']);
});

test('a factory keyed by a kept slot name is left alone', () => {
  assert.deepEqual(hazards(rebuilt([slotName({ binding_name_override: '#kept', binding_condition: 'visibility_changed' }), view("('#l_' + #kept)", '#collection_length')])), []);
});

test('a control shown by a slot name through another control flickers', () => {
  const source = { type: 'panel', collection_index: 0, bindings: [slotName({ binding_name_override: '#n' })] };
  const reader = { type: 'image', bindings: [view("(#n = 'a')", '#visible', { source_control_name: 'source' })] };
  const safe = { type: 'image', collection_index: 0, bindings: [{ ...slotName(), binding_name: '#item_id_aux' }, view('(#item_id_aux > 0)', '#visible')] };
  assert.deepEqual(hazards(slots([{ source }, { reader }, { safe }])), ['reader warn HOST-50, BND-18']);
});

test('a drop button under a bound #visible is reported, an unbound one is not', () => {
  const drop = { type: 'button', button_mappings: [{ from_button_id: 'button.menu_select', to_button_id: 'button.drop_one', mapping_type: 'pressed' }] };
  const page = { type: 'panel', property_bag: { '#on': true }, bindings: [view('#on', '#visible')], controls: [{ drop }] };
  assert.deepEqual(hazards([{ page }, { free: drop }]), ['drop warn INP-46']);
});

test('a vertical template grid crashes the client, a horizontal one does not', () => {
  const grid = (direction) => ({ type: 'grid', size: [20, 16], maximum_grid_items: 5, grid_item_template: 'n.cell', grid_rescaling_type: direction });
  assert.deepEqual(hazards([{ v: grid('vertical') }, { h: grid('horizontal') }]), ['v error LAY-32']);
});

test('the offset of a grid cell is ignored', () => {
  const grid = { type: 'grid', size: [20, 20], grid_dimensions: [2, 2], maximum_grid_items: 4, grid_item_template: 'n.moved' };
  assert.deepEqual(hazards([{ grid }], { defs: { moved: { type: 'image', size: [10, 10], offset: [2, 0] } } }), ['grid warn LAY-41']);
});

test('labels that draw nothing or lose a percent sign', () => {
  const label = (text, extra = {}) => ({ type: 'label', text, ...extra });
  const found = hazards([
    { number: label('#n', { property_bag: { '#n': 3 } }) },
    { low: label('A', { size: [20, 7] }) },
    { fits: label('A', { size: [20, 8] }) },
    { percent: label('50%') },
    { kept: label('50%', { localize: false }) },
  ]);
  assert.deepEqual(found, ['number warn TXT-06', 'low warn TXT-34', 'percent warn TXT-17']);
});

test('factory lengths and variables the client does not take', () => {
  const factory = (length, extra = {}) => ({ type: 'stack_panel', property_bag: { '#collection_length': length }, factory: { name: 'ff', control_name: 'n.cell', ...extra } });
  assert.deepEqual(hazards([{ text: factory('3') }, { vars: factory(1, { factory_variables: '$v' }) }, { many: factory(100) }, { few: factory(99) }]), ['text warn COL-27', 'vars warn COL-41', 'many warn COL-18']);
});

test('a title factory makes its controls again for each title', () => {
  const f = { type: 'panel', factory: { name: 'hud_title_text_factory', control_ids: { hud_title_text: '@n.cell' } } };
  assert.deepEqual(hazards([{ f }], { host: hudHost({ title: 'a' }) }), ['f info COL-17, HOST-28']);
});

test('HUD channels are empty on a container screen only', () => {
  const p = { type: 'panel', bindings: [{ binding_name: '#hud_title_text_string' }] };
  assert.deepEqual([hazards([{ p }]), hazards([{ p }], { host: hudHost({ title: 'a' }) })], [['p warn HOST-53'], []]);
});

test('a stack count compared with a number is reported until it is converted', () => {
  const count = (expression) => slots([{ c: { type: 'panel', collection_index: 0, bindings: [{ ...slotName(), binding_name: '#inventory_stack_count' }, view(expression, '#b')] } }]);
  assert.deepEqual([hazards(count('(#inventory_stack_count = 4)')), hazards(count('((#inventory_stack_count - 0) = 4)'))], [['EXP-17'], []]);
});

test('a layout boolean written as text and a property read five times', () => {
  const p = { type: 'panel', contained: 'true', property_bag: { '#a': 1 }, bindings: [view('(#a + #a + #a + #a + #a)', '#b')] };
  assert.deepEqual(hazards([{ p }]), ['p info BND-10', 'p warn LAY-84']);
});
