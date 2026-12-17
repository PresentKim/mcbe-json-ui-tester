#!/usr/bin/env node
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
import { parseArgs } from 'node:util';
import { buildCatalog } from './src/engine/catalog.js';
import { diagnosticReport } from './src/report.js';

const help = `Headless run of the tester: load packs, build a screen, bind mock host data, lay out, print findings.
  node cli.mjs [--vanilla <resource_pack dir>] [--pack <dir>]... [--sample] (--root <ns.name> | --list-roots)
               [--host server_form|hud|chest|none] [--title T] [--body B] [--buttons "a;b;c"]
               [--slots slots.json] [--hud-title T] [--actionbar A] [--language en_US|ko_KR] [--ui-lang en|ko] [--cn] [--json]
               [--platform desktop|pocket] [--show-vanilla] [--no-vanilla-split] [--explain]
               [--content-log saved.log] [--w 427 --h 240] [--fail-on error|warn]
   Exit 0 for success, 1 for pack findings at threshold, 2 for invalid input.
  Findings that vanilla alone also gives are counted apart (origin "vanilla" in --json). --explain adds what
  each cited rule of the guide says (data/rules.json, from mcbe-dev/wiki). --content-log compares
  with the client's own log of the same screen: - lines the tester misses, + lines it expects that the client did not print.
  slots.json (chest host): [{ "name": "...", "id_aux": 65536, "count": 1, "durability": 0 }, ...] by slot index`;
const options = { pack: { type: 'string', multiple: true } };
for (const key of 'help sample cn json show-vanilla no-vanilla-split explain list-roots'.split(' ')) options[key] = { type: 'boolean' };
for (const key of 'root vanilla host title body buttons slots hud-title actionbar language ui-lang platform content-log w h fail-on'.split(' ')) options[key] = { type: 'string' };

function invalid(message, code = 'INVALID_ARGUMENT', details = {}) {
  throw Object.assign(new Error(message), { code, details });
}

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

function main() {
  const { values } = parseArgs({ options });
  const opt = (key, fallback) => values[key] ?? fallback;
  const flag = key => values[key] === true;
  if (flag('help')) {
    console.log(flag('json') ? JSON.stringify({ schemaVersion: 1, help }) : help);
    return;
  }
  if (!!opt('root') === flag('list-roots')) invalid('Specify either --root <namespace.name> or --list-roots. See --help.');
  for (const [name, choices] of Object.entries({
    host: ['server_form', 'hud', 'chest', 'none'], platform: ['desktop', 'pocket'],
    'ui-lang': ['en', 'ko'], 'fail-on': ['error', 'warn'],
  })) {
    if (name in values && !choices.includes(values[name])) invalid('--' + name + ' expects ' + choices.join(' or '));
  }
  for (const key of ['w', 'h']) {
    if (key in values && (!Number.isSafeInteger(Number(values[key])) || Number(values[key]) <= 0)) invalid('--' + key + ' expects a positive integer');
  }
  setLocale(opt('ui-lang', 'en'));

  const rules = flag('explain') ? JSON.parse(fs.readFileSync(new URL('./data/rules.json', import.meta.url), 'utf8')).rules : undefined;
  const reportFor = findings => diagnosticReport(findings, rules, opt('ui-lang', 'en'));
  const packs = [];
  if (opt('vanilla')) packs.push(readPack(opt('vanilla'), 'vanilla', true));
  for (const p of (values.pack ?? [])) packs.push(readPack(p, path.basename(path.resolve(p)), false));
  if (flag('sample')) packs.push(SAMPLE_PACK);
  const measured = !flag('cn');
  if (flag('list-roots')) {
    const cat = buildCatalog(packs, { measured });
    const roots = [...cat.defs.values()].map(({ id, path, pack, vanilla }) => ({ id, path, pack, vanilla }));
    roots.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    if (flag('json')) console.log(JSON.stringify({ ...reportFor(cat.diags), roots, exitCode: 0 }));
    else for (const row of roots) console.log([row.id, row.pack, row.path].join('\t'));
    return;
  }
  const kind = opt('host', 'server_form');
  let host = { globals: {}, collections: {}, factories: {} };
  if (kind === 'server_form') host = serverFormHost({ kind: 'action', title: opt('title', ''), body: opt('body', ''), buttons: (opt('buttons', '') || '').split(';').filter(Boolean).map((text) => ({ text })) });
  if (kind === 'hud') host = hudHost({ title: opt('hud-title', ''), actionbar: opt('actionbar', '') });
  if (kind === 'chest') {
    const slots = opt('slots') ? JSON.parse(fs.readFileSync(opt('slots'), 'utf8')) : [];
    if (!Array.isArray(slots)) invalid('--slots expects a JSON array');
    host = chestHost({ title: opt('title', 'Chest'), slots });
  }
  const root = opt('root');
  const language = opt('language', 'en_US');
  const lang = new Map();
  for (const dir of [opt('vanilla'), ...(values.pack ?? [])].filter(Boolean)) {
    const file = path.join(dir, 'texts', `${language}.lang`);
    if (fs.existsSync(file)) parseLang(fs.readFileSync(file, 'utf8'), lang);
  }
  const fontMetrics = JSON.parse(fs.readFileSync(new URL('./data/font-metrics.json', import.meta.url), 'utf8'));
  const measure = createMeasure(fontMetrics);

  // Builds the screen from these packs and returns what the tester found.
  const analyze = (packList) => analyzeScreen({ packs: packList, root, host, platform: opt('platform', 'desktop'), measured, lang, measure, screen: { w: Number(opt('w', 427)), h: Number(opt('h', 240)) } });

  const result = analyze(packs);
  if (result.missing) invalid("UI control reference not found: '" + root + "'. Run --list-roots.", 'ROOT_NOT_FOUND', { root, ...reportFor(result.findings) });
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

  const failOn = opt('fail-on', 'error');
  process.exitCode = packFindings.some(d => d.level === 'error' || (failOn === 'warn' && d.level === 'warn')) ? 1 : 0;
  if (flag('json')) {
    const report = reportFor(findings);
    console.log(JSON.stringify({ ...report, root, controls: count, failOn, exitCode: process.exitCode, labels: texts, ...(logCompare ? { contentLog: logCompare } : {}) }, null, 1));
  } else {
    console.log(t('{root}: {defs} definitions, {controls} controls, mode {mode}', { root, defs: cat.defs.size, controls: count, mode: measured ? t('Measured first') : 'CN' }));
    console.log('\n' + t('{count} diagnostics', { count: packFindings.length }));

    const show = (d) => {
      console.log(`  [${d.level}] ${d.msg}\n          ${d.where || ''}`);
      for (const id of new Set(String(d.msg).match(/\b[A-Z]{2,4}-\d{2,3}\b/g) || [])) if (rules?.[id]) console.log(`          ${id}: ${rules[id][opt('ui-lang', 'en') === 'ko' ? 'ko' : 'en']}`);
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
}

try {
  main();
} catch (err) {
  process.exitCode = 2;
  const error = { code: err.code || 'INPUT_ERROR', message: err.message };
  if (process.argv.includes('--json')) console.log(JSON.stringify({ schemaVersion: 1, exitCode: 2, error, ...err.details }));
  else console.error(error.message);
}
