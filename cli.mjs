#!/usr/bin/env node
// Headless run of the tester: load packs, build a screen, bind mock host data, lay out, print findings.
//   node cli.mjs --vanilla <resource_pack dir> [--pack <dir>]... [--sample] --root <ns.name>
//                [--host server_form|hud|chest|none] [--title T] [--body B] [--buttons "a;b;c"]
//                [--slots slots.json] [--hud-title T] [--actionbar A] [--language en_US|ko_KR] [--ui-lang en|ko] [--cn] [--json]
//                [--platform desktop|pocket] [--show-vanilla] [--no-vanilla-split] [--explain]
//   Findings that vanilla alone also gives are counted apart (origin "vanilla" in --json). --explain adds what
//   each cited rule of the guide says (data/rules.json, from PresentKim/bedrock-research).
//   slots.json (chest host): [{ "name": "...", "id_aux": 65536, "count": 1, "durability": 0 }, ...] by slot index
import fs from 'node:fs';
import path from 'node:path';
import { buildCatalog } from './src/engine/catalog.js';
import { buildTree, pathOf } from './src/engine/resolve.js';
import { Session, walk } from './src/engine/bind.js';
import { layoutTree, findOcclusions, findRendererIssues, findLayoutIssues } from './src/engine/layout.js';
import { serverFormHost, hudHost, chestHost, PLATFORMS, SCREEN_VARS } from './src/engine/host.js';
import { SAMPLE_PACK } from './samples/sample-pack.js';
import { createMeasure } from './src/engine/font.js';
import { parseLang } from './src/engine/lang.js';
import { t, setLocale } from './src/i18n.js';
import { markOrigin } from './src/engine/origin.js';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const all = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
const flag = (name) => args.includes(`--${name}`);
setLocale(opt('ui-lang', 'en'));

function readPack(dir, name, vanilla) {
  const files = {};
  const walkDir = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walkDir(path.join(d, e.name), r);
      else if (/\.(json|r4ui|uidx)$/i.test(e.name)) files[r.slice(1)] = fs.readFileSync(path.join(d, e.name), 'utf8');
    }
  };
  const ui = path.join(dir, 'ui');
  if (!fs.existsSync(ui)) throw new Error(t('{dir}: no ui/ folder', { dir }));
  walkDir(ui, '/ui');
  return { name, files, vanilla };
}

if (flag('help') || !opt('root')) {
  console.log(fs.readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 9).join('\n'));
  process.exit(opt('root') ? 0 : 1);
}

const packs = [];
if (opt('vanilla')) packs.push(readPack(opt('vanilla'), 'vanilla', true));
for (const p of all('pack')) packs.push(readPack(p, path.basename(path.resolve(p)), false));
if (flag('sample')) packs.push(SAMPLE_PACK);
const measured = !flag('cn');
const kind = opt('host', 'server_form');
let host = { globals: {}, collections: {}, factories: {} };
if (kind === 'server_form') host = serverFormHost({ kind: 'action', title: opt('title', ''), body: opt('body', ''), buttons: (opt('buttons', '') || '').split(';').filter(Boolean).map((text) => ({ text })) });
if (kind === 'hud') host = hudHost({ title: opt('hud-title', ''), actionbar: opt('actionbar', '') });
if (kind === 'chest') host = chestHost({ title: opt('title', 'Chest'), slots: opt('slots') ? JSON.parse(fs.readFileSync(opt('slots'), 'utf8')) : [] });
const root = opt('root');
const language = opt('language', 'en_US');
const lang = new Map();
for (const dir of [opt('vanilla'), ...all('pack')].filter(Boolean)) {
  const file = path.join(dir, 'texts', `${language}.lang`);
  if (fs.existsSync(file)) parseLang(fs.readFileSync(file, 'utf8'), lang);
}
const fontMetrics = JSON.parse(fs.readFileSync(new URL('./data/font-metrics.json', import.meta.url), 'utf8'));
const measure = createMeasure(fontMetrics, { unicodeAscii: language !== 'en_US' });

// Builds the screen from these packs and returns what the tester found.
function analyze(packList) {
  const cat = buildCatalog(packList, { measured });
  if (!cat.defs.has(root)) return { cat, findings: cat.diags.filter((d) => d.level !== 'info'), count: 0, texts: [], missing: true };
  const { tree, diags } = buildTree(cat, root, { platform: PLATFORMS[opt('platform', 'desktop')], hostVars: { ...(SCREEN_VARS[root] || {}), ...(host.hostVars || {}) } });
  const s = new Session(cat, tree, { measured, lang: lang.size ? lang : null });
  s.run(host);
  const laid = layoutTree(tree, { w: Number(opt('w', 427)), h: Number(opt('h', 240)) }, { measure });
  const findings = [...cat.diags.filter((d) => d.level !== 'info'), ...diags];
  let count = 0;
  walk(tree, (n) => { count++; for (const d of n.bindDiags || []) findings.push(d); });
  for (const { node, by } of findOcclusions(laid)) findings.push({ level: 'warn', msg: t('Label "{text}" is covered by {by} on a higher layer [LAY-18]', { text: node.eff.text, by: by.name }), where: pathOf(node) });
  for (const { node, level, msg } of [...findRendererIssues(laid), ...findLayoutIssues(laid)]) if (level !== 'info') findings.push({ level, msg, where: pathOf(node) });
  const texts = [];
  walk(tree, (n) => { if (n.effVisible && n.props.type === 'label' && n.eff?.text) texts.push({ text: n.eff.text, rect: n.rect && [n.rect.x, n.rect.y, n.rect.w, n.rect.h].map(Math.round), where: pathOf(n) }); });
  return { cat, findings, count, texts };
}

const result = analyze(packs);
if (result.missing) { console.error(`UI control reference not found: '${root}'`); process.exit(2); }
const { cat, findings, count, texts } = result;
// A finding that vanilla alone also gives is vanilla's, not the pack's: the client logs it with or without the pack.
const vanillaPacks = packs.filter((p) => p.vanilla);
if (vanillaPacks.length && vanillaPacks.length < packs.length && !flag('no-vanilla-split')) {
  markOrigin(findings, analyze(vanillaPacks)?.findings || []);
}
const packFindings = findings.filter((d) => d.origin !== 'vanilla');
const vanillaFindings = findings.filter((d) => d.origin === 'vanilla');

if (flag('json')) {
  console.log(JSON.stringify({ root, controls: count, findings, labels: texts }, null, 1));
} else {
  console.log(t('{root}: {defs} definitions, {controls} controls, mode {mode}', { root, defs: cat.defs.size, controls: count, mode: measured ? t('Measured first') : 'CN' }));
  console.log('\n' + t('{count} diagnostics', { count: packFindings.length }));
  const rules = flag('explain') ? JSON.parse(fs.readFileSync(new URL('./data/rules.json', import.meta.url), 'utf8')).rules : {};
  const show = (d) => {
    console.log(`  [${d.level}] ${d.msg}\n          ${d.where || ''}`);
    for (const id of new Set(String(d.msg).match(/\b[A-Z]{2,4}-\d{2,3}\b/g) || [])) if (rules[id]) console.log(`          ${id}: ${rules[id][opt('ui-lang', 'en') === 'ko' ? 'ko' : 'en']}`);
  };
  for (const d of packFindings) show(d);
  if (vanillaFindings.length) console.log('\n' + t('{count} more from vanilla alone (the client gives them without your pack too)', { count: vanillaFindings.length }));
  if (flag('show-vanilla')) for (const d of vanillaFindings) show(d);
  console.log('\n' + t('{count} visible labels', { count: texts.length }));
  for (const label of texts) console.log(`  ${JSON.stringify(label.text)} @ ${label.rect}`);
}
// the exit code follows the pack's own errors; vanilla's own errors don't fail a pack check
process.exitCode = packFindings.some((d) => d.level === 'error') ? 1 : 0; // not process.exit: it cuts piped output at 64 KiB
