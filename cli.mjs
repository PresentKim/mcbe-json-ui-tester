#!/usr/bin/env node
// Headless run of the tester: load packs, build a screen, bind mock host data, lay out, print findings.
//   node cli.mjs --vanilla <resource_pack dir> [--pack <dir>]... [--sample] --root <ns.name>
//                [--host server_form|hud|chest|none] [--title T] [--body B] [--buttons "a;b;c"]
//                [--slots slots.json] [--hud-title T] [--actionbar A] [--language en_US|ko_KR] [--ui-lang en|ko] [--cn] [--json]
//                [--platform desktop|pocket] [--show-vanilla] [--no-vanilla-split] [--explain]
//                [--content-log saved.log]
//   Findings that vanilla alone also gives are counted apart (origin "vanilla" in --json). --explain adds what
//   each cited rule of the guide says (data/rules.json, from PresentKim/bedrock-research). --content-log compares
//   with the client's own log of the same screen: - lines the tester misses, + lines it expects that the client did not print.
//   slots.json (chest host): [{ "name": "...", "id_aux": 65536, "count": 1, "durability": 0 }, ...] by slot index
import fs from 'node:fs';
import path from 'node:path';
import { serverFormHost, hudHost, chestHost } from './src/engine/host.js';
import { SAMPLE_PACK } from './samples/sample-pack.js';
import { createMeasure } from './src/engine/font.js';
import { parseLang } from './src/engine/lang.js';
import { t, setLocale } from './src/i18n.js';
import { markOrigin } from './src/engine/origin.js';
import { analyzeScreen } from './src/engine/analyze.js';
import { parseContentLog, compareLog } from './src/engine/clientlog.js';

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
  console.log(fs.readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 12).join('\n'));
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
const analyze = (packList) => analyzeScreen({ packs: packList, root, host, platform: opt('platform', 'desktop'), measured, lang, measure, screen: { w: Number(opt('w', 427)), h: Number(opt('h', 240)) } });

const result = analyze(packs);
if (result.missing) { console.error(`UI control reference not found: '${root}'`); process.exit(2); }
const { cat, findings, count, texts } = result;
// A finding that vanilla alone also gives is vanilla's, not the pack's: the client logs it with or without the pack.
const vanillaPacks = packs.filter((p) => p.vanilla);
if (vanillaPacks.length && vanillaPacks.length < packs.length && !flag('no-vanilla-split')) {
  markOrigin(findings, analyze(vanillaPacks)?.findings || []);
}
// A saved Content Log of the same screen: which client lines the tester explains, which it misses, and which client
// messages the tester expects that the client did not print.
const logCompare = opt('content-log') ? compareLog(findings, parseContentLog(fs.readFileSync(opt('content-log'), 'utf8'))) : null;
const packFindings = findings.filter((d) => d.origin !== 'vanilla');
const vanillaFindings = findings.filter((d) => d.origin === 'vanilla');

if (flag('json')) {
  console.log(JSON.stringify({ root, controls: count, findings, labels: texts, ...(logCompare ? { contentLog: logCompare } : {}) }, null, 1));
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
  if (logCompare) {
    console.log('\n' + t('Content Log: {matched} lines the tester also gives, {missing} it misses, {extra} it expects that the client did not print', { matched: logCompare.matched.length, missing: logCompare.missing.length, extra: logCompare.extra.length }));
    for (const x of logCompare.missing) console.log(`  - ${x}`);
    for (const x of logCompare.extra) console.log(`  + ${x}`);
    for (const x of logCompare.level) console.log(`  ~ ${x.msg} (${t('tester {a}, client {b}', { a: x.tester, b: x.client })})`);
  }
}
// the exit code follows the pack's own errors; vanilla's own errors don't fail a pack check
process.exitCode = packFindings.some((d) => d.level === 'error') ? 1 : 0; // not process.exit: it cuts piped output at 64 KiB
