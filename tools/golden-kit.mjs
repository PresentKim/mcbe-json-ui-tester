#!/usr/bin/env node
// Builds one resource pack that shows every golden case (test/golden/*) on the HUD, for measuring in the client.
//   node tools/golden-kit.mjs <out dir>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const casesDir = path.resolve(here, '../test/golden');
const out = process.argv[2];
if (!out) { console.error('usage: node tools/golden-kit.mjs <out dir>'); process.exit(2); }

const cases = fs.readdirSync(casesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const uiDefs = [];
const entries = [];
fs.mkdirSync(path.join(out, 'ui'), { recursive: true });
for (const name of cases) {
  const c = JSON.parse(fs.readFileSync(path.join(casesDir, name, 'case.json'), 'utf8'));
  const ui = path.join(casesDir, name, 'pack', 'ui');
  for (const f of fs.readdirSync(ui).filter((f) => f !== '_ui_defs.json')) {
    fs.copyFileSync(path.join(ui, f), path.join(out, 'ui', f));
    uiDefs.push(`ui/${f}`);
  }
  entries.push({ [`${name.replace(/-/g, '_')}@${c.root}`]: {} });
}
// The cases stack in two columns from the top-left corner of the HUD, each after a label with its folder name, so
// that all of them fit on a 240 px tall screen.
const half = Math.ceil(entries.length / 2);
const column = (from, to) => ({ type: 'stack_panel', size: [210, '100%c'], controls: entries.slice(from, to).flatMap((e, k) => [{ [`title_${from + k}`]: { type: 'label', text: `§e${cases[from + k]}`, size: ['100%', 10] } }, e]) });
const kit = { namespace: 'golden_kit', stack: { type: 'stack_panel', orientation: 'horizontal', anchor_from: 'top_left', anchor_to: 'top_left', offset: [4, 4], size: ['100%c', '100%cm'], layer: 200, controls: [{ left: column(0, half) }, { right: column(half, entries.length) }] } };
fs.writeFileSync(path.join(out, 'ui', 'golden_kit.json'), JSON.stringify(kit, null, 1));
uiDefs.push('ui/golden_kit.json');
fs.writeFileSync(path.join(out, 'ui', '_ui_defs.json'), JSON.stringify({ ui_defs: uiDefs }, null, 1));
fs.writeFileSync(path.join(out, 'ui', 'hud_screen.json'), JSON.stringify({ namespace: 'hud', root_panel: { modifications: [{ array_name: 'controls', operation: 'insert_back', value: [{ 'golden_kit@golden_kit.stack': {} }] }] } }, null, 1));
// Fixed UUIDs from the case list, so reinstalling the kit replaces the earlier copy.
const uuid = (seed) => { const h = crypto.createHash('sha1').update(seed).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ format_version: 2, header: { name: 'json-ui-tester golden kit', description: cases.join(', '), uuid: uuid('golden-kit-header'), version: [1, 0, 0], min_engine_version: [1, 21, 0] }, modules: [{ type: 'resources', uuid: uuid('golden-kit-module'), version: [1, 0, 0] }] }, null, 1));
console.log(`wrote ${out}: ${cases.length} cases (${cases.join(', ')})`);
