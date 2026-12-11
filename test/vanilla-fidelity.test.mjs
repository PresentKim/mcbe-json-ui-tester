// Rules found by running every vanilla 1.26.70.3 screen through the tester (tools/vanilla-sweep.mjs): vanilla loads
// in the client, so each of these was a place where the tester disagreed with the client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../src/engine/catalog.js';
import { buildTree } from '../src/engine/resolve.js';
import { Session, walk } from '../src/engine/bind.js';
import { PLATFORMS } from '../src/engine/host.js';

const files = (map) => ({ name: 'p', files: Object.fromEntries(Object.entries(map).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])) });
function run(packs, root, opts = { measured: true }) {
  const cat = buildCatalog(packs, opts);
  const { tree, diags } = buildTree(cat, root, { platform: PLATFORMS.desktop });
  new Session(cat, tree, opts).run({ globals: {}, collections: {}, factories: {} });
  const byName = {};
  const msgs = diags.map((d) => d.msg);
  walk(tree, (n) => { byName[n.name] = n; for (const d of n.bindDiags || []) msgs.push(d.msg); });
  return { byName, msgs, cat };
}

test('"$x": "$x" at a reference site passes the outer value through', () => {
  const { byName } = run([files({
    'ui/_ui_defs.json': { ui_defs: ['ui/n.json'] },
    'ui/n.json': { namespace: 'n',
      base: { type: 'panel', '$name|default': 'fallback', controls: [{ '$name@n.leaf': {} }] },
      mid: { type: 'panel', controls: [{ 'b@n.base': { '$name': '$name' } }] },
      r: { type: 'panel', controls: [{ 'm@n.mid': { '$name': 'outer_value' } }, { 'lone@n.base': { '$name': '$name' } }] },
      leaf: { type: 'panel' } },
  })], 'n.r');
  assert.ok(byName.outer_value, 'the value from outside the passing scope names the control');
  assert.ok(byName.fallback, 'with nothing outside, the |default further in applies');
});

test('ui_defs paths match file names without case', () => {
  const { cat } = run([files({
    'ui/_ui_defs.json': { ui_defs: ['ui/persona_sdl.json', 'ui/n.json'] },
    'ui/persona_SDL.json': { namespace: 'persona_sdl', pad: { type: 'panel' } },
    'ui/n.json': { namespace: 'n', r: { type: 'panel', controls: [{ 'p@persona_sdl.pad': {} }] } },
  })], 'n.r');
  assert.ok(cat.defs.has('persona_sdl.pad'));
  assert.ok(!cat.diags.some((d) => /not listed/.test(d.msg)));
});

test('a short name held in a variable is found in the namespace of the file that set it', () => {
  const { byName, msgs } = run([files({
    'ui/_ui_defs.json': { ui_defs: ['ui/c.json', 'ui/e.json'] },
    'ui/c.json': { namespace: 'common', base_screen: { type: 'panel', controls: [{ 'bg@$screen_bg_content': {} }] } },
    'ui/e.json': { namespace: 'emote', 'screen@common.base_screen': { '$screen_bg_content': 'touch_zone' }, touch_zone: { type: 'image' } },
  })], 'emote.screen');
  assert.equal(byName.bg.type, 'image');
  assert.ok(!msgs.some((m) => /reference not found/.test(m)));
});

test('resolve_sibling_scope reads a later sibling', () => {
  const { byName, msgs } = run([files({
    'ui/_ui_defs.json': { ui_defs: ['ui/n.json'] },
    'ui/n.json': { namespace: 'n', r: { type: 'stack_panel', controls: [
      { pad: { type: 'label', text: '#text', bindings: [{ binding_type: 'view', source_control_name: 'later', source_property_name: '#v', target_property_name: '#text', resolve_sibling_scope: true }] } },
      { later: { type: 'panel', property_bag: { '#v': 'read' } } },
    ] } },
  })], 'n.r');
  assert.equal(byName.pad.eff.text, 'read');
  assert.ok(!msgs.some((m) => /could not be resolved/.test(m)));
});

test('the engine globals and safe zone sizes are set for a desktop client', () => {
  for (const k of ['$education_edition', '$osx_edition', '$is_editor_mode_enabled', '$is_on_3p_server', '$trial']) assert.equal(typeof PLATFORMS.desktop[k], 'boolean', k);
  assert.deepEqual(PLATFORMS.desktop.$top_vertical_safezone_size, ['100%', 0]);
});

test('a finding that vanilla alone also gives is marked vanilla, one for one', async () => {
  const { markOrigin } = await import('../src/engine/origin.js');
  const v = { level: 'warn', msg: 'm', where: 'a/b' };
  const found = markOrigin([{ ...v }, { ...v }, { level: 'error', msg: 'x', where: 'a' }], [{ ...v }]);
  assert.deepEqual(found.map((d) => d.origin), ['vanilla', 'pack', 'pack']);
});

test('a saved Content Log is compared with the findings by the client part of each message', async () => {
  const { parseContentLog, compareLog, clientPart } = await import('../src/engine/clientlog.js');
  // as the 1.26.70.3 client writes them: a context chain, then the message (NB-442)
  const log = parseContentLog([
    "12:00:01[UI][error]-UI Control: small_chest_screen | UI Control: inventory | JSON UI control name could not be resolved: 'a' (referenced by control 'b')",
    "12:00:02[UI][error]-UI control reference not found: 'x'",
    "12:00:03[Json][error]-UI Control: r | On Control Path: /r/c | Dangling number (no %% or px in Size)",
    "12:00:04[UI][warning]-UI Control: r | On Control Path: /r/c | JSON UI parse failure - expected a string.",
    '12:00:05[Scripting][error]-not ui',
  ].join('\n'));
  assert.equal(log.length, 4);
  assert.equal(log[2].text, 'Dangling number (no % or px in Size)');
  const findings = [
    { level: 'error', msg: "JSON UI control name could not be resolved: 'a' (referenced by control 'b'). The client looks this up while it makes the template of inventory [NB-108]" },
    { level: 'error', msg: 'Type not specified (or @-base not found) for control: z' },
    { level: 'error', msg: 'JSON UI parse failure - expected a string. anchor_from is read as center [NB-307]' },
    { level: 'warn', msg: 'A tester-only lint [LAY-18]' },
  ];
  assert.deepEqual(compareLog(findings, log), {
    matched: ["JSON UI control name could not be resolved: 'a' (referenced by control 'b')", 'JSON UI parse failure - expected a string.'],
    missing: ["UI control reference not found: 'x'", 'Dangling number (no % or px in Size)'],
    extra: ['Type not specified (or @-base not found) for control: z'],
    level: [{ msg: 'JSON UI parse failure - expected a string.', tester: 'error', client: 'warn' }],
  });
  assert.equal(clientPart('A tester-only lint [LAY-18]'), null);
});

test('the same message for the same control is kept once per run, as the client binds a control once', () => {
  const cat = buildCatalog([{ name: 'p', files: { 'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/n.json'] }), 'ui/n.json': JSON.stringify({ namespace: 'n', r: { type: 'label', text: '#t', bindings: [{ binding_type: '$unset', binding_name: '#t' }] } }) } }]);
  const { tree } = buildTree(cat, 'n.r');
  new Session(cat, tree, { measured: true }).run({ globals: {}, collections: {}, factories: {} });
  assert.equal(tree.bindDiags.filter((d) => /Unknown binding_type/.test(d.msg)).length, 1);
});
