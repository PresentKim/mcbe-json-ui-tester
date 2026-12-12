#!/usr/bin/env node
// Runs every *_screen root of a vanilla resource pack through the whole tester and tallies the findings.
// Vanilla loads in the real client, so every finding here is either a vanilla bug the client also logs or a
// place where the tester differs from the client.
//   node tools/vanilla-sweep.mjs <resource_pack dir> [--json] [--roots a,b] [--platform desktop|pocket] [--detail <regex>]
//                                [--write-baseline file] [--baseline file]
// --baseline fails when a screen gets a finding the baseline doesn't have: a change to the tester that makes it
// disagree with the client on vanilla. Findings that go away are listed, so the baseline can be written again.
import fs from 'node:fs';
import path from 'node:path';
import { buildCatalog } from '../src/engine/catalog.js';
import { buildTree, pathOf } from '../src/engine/resolve.js';
import { Session, walk } from '../src/engine/bind.js';
import { layoutTree, findOcclusions, findRendererIssues, findLayoutIssues } from '../src/engine/layout.js';
import { PLATFORMS, SCREEN_VARS } from '../src/engine/host.js';
import { createMeasure } from '../src/engine/font.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const dir = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['--json'].includes(args[i - 1])));
const perRoot = new Map(); // root -> Map(kind -> count)
const files = {};
const walkDir = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = `${rel}/${e.name}`; if (e.isDirectory()) walkDir(path.join(d, e.name), r); else if (/\.json$/i.test(e.name)) files[r.slice(1)] = fs.readFileSync(path.join(d, e.name), 'utf8'); } };
walkDir(path.join(dir, 'ui'), '/ui');
const cat = buildCatalog([{ name: 'vanilla', files, vanilla: true }], { measured: true });
const measure = createMeasure(JSON.parse(fs.readFileSync(new URL('../data/font-metrics.json', import.meta.url), 'utf8')), {});
const roots = opt('roots') ? opt('roots').split(',') : [...cat.defs.keys()].filter((k) => /_screen$/.test(k)).sort();
const template = (msg) => msg.replace(/'[^']*'/g, "'…'").replace(/"[^"]*"/g, '"…"').replace(/\b\d+(\.\d+)?\b/g, 'N').replace(/\([^()]*\)/g, '(…)').slice(0, 160);
const tally = new Map();
const add = (root, d) => {
  const k = `${d.level} ${template(d.msg)}`;
  const e = tally.get(k) || { level: d.level, template: template(d.msg), count: 0, roots: new Set(), example: d };
  e.count++; e.roots.add(root); tally.set(k, e);
  if (!perRoot.has(root)) perRoot.set(root, new Map());
  perRoot.get(root).set(k, (perRoot.get(root).get(k) || 0) + 1);
};
let crashed = 0;
for (const d of cat.diags) if (d.level !== 'info') add('(catalog)', d);
for (const root of roots) {
  try {
    const { tree, diags } = buildTree(cat, root, { platform: PLATFORMS[opt('platform', 'desktop')], hostVars: SCREEN_VARS[root] || {} });
    for (const d of diags) if (d.level !== 'info') add(root, d);
    new Session(cat, tree, { measured: true }).run({ globals: {}, collections: {}, factories: {} });
    walk(tree, (n) => { for (const d of n.bindDiags || []) add(root, d); });
    const laid = layoutTree(tree, { w: 427, h: 240 }, { measure });
    for (const { node, by } of findOcclusions(laid)) add(root, { level: 'warn', msg: `Label covered by ${by.name} [LAY-18]`, where: pathOf(node) });
    for (const { node, level, msg } of [...findRendererIssues(laid), ...findLayoutIssues(laid)]) if (level !== 'info') add(root, { level, msg, where: pathOf(node) });
  } catch (e) { crashed++; add(root, { level: 'crash', msg: String(e && e.stack || e).split('\n').slice(0, 2).join(' ') }); }
}
const rows = [...tally.values()].sort((a, b) => b.count - a.count);
const snapshot = () => Object.fromEntries([...perRoot].sort(([a], [b]) => a.localeCompare(b)).map(([root, kinds]) => [root, Object.fromEntries([...kinds].sort(([a], [b]) => a.localeCompare(b)))]));
if (opt('write-baseline')) {
  fs.writeFileSync(opt('write-baseline'), JSON.stringify({ platform: opt('platform', 'desktop'), roots: roots.length, findings: snapshot() }, null, 1) + '\n');
  console.log(`wrote ${opt('write-baseline')}`);
}
if (opt('baseline')) {
  const base = JSON.parse(fs.readFileSync(opt('baseline'), 'utf8')).findings;
  const now = snapshot();
  const more = [], fewer = [];
  for (const root of new Set([...Object.keys(base), ...Object.keys(now)])) {
    for (const k of new Set([...Object.keys(base[root] || {}), ...Object.keys(now[root] || {})])) {
      const was = base[root]?.[k] || 0, is = now[root]?.[k] || 0;
      if (is > was) more.push(`${root}: ${is - was} more  ${k}`);
      if (is < was) fewer.push(`${root}: ${was - is} fewer  ${k}`);
    }
  }
  for (const line of more) console.log(`::error::${line}`);
  if (fewer.length) console.log(`${fewer.length} findings went away since the baseline (write it again with --write-baseline):\n  ${fewer.join('\n  ')}`);
  console.log(more.length ? `${more.length} findings are new since the baseline` : 'no new findings since the baseline');
  process.exitCode = more.length ? 1 : 0;
}
if (args.includes('--json')) console.log(JSON.stringify({ roots: roots.length, crashed, rows: rows.map((r) => ({ ...r, roots: [...r.roots] })) }, null, 1));
else {
  console.log(`${roots.length} roots, ${crashed} crashed, ${rows.reduce((s, r) => s + r.count, 0)} findings in ${rows.length} kinds`);
  const re = opt('detail') && new RegExp(opt('detail'));
  for (const r of rows) {
    console.log(`${String(r.count).padStart(5)} ${r.level.padEnd(5)} [${r.roots.size} roots] ${r.template}`);
    if (re && re.test(r.template)) console.log(`        e.g. ${r.example.msg}\n             ${r.example.where || ''}  (${[...r.roots].slice(0, 4).join(', ')})`);
  }
}
