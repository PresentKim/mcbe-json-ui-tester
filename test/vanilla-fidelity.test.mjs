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
