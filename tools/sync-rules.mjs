#!/usr/bin/env node
// Keeps data/rules.json in step with the guide's rules in PresentKim/bedrock-research.
//   node tools/sync-rules.mjs <bedrock-research dir>           write data/rules.json from that checkout
//   node tools/sync-rules.mjs <bedrock-research dir> --check   fail if a rule the tester cites is gone upstream,
//                                                              or if data/rules.json is behind (a warning only)
// The tester cites rule IDs in its messages ([BND-25], [FILE-01]); test/rules.test.mjs checks each one is in the
// snapshot, and the app shows the rule's own text beside a diagnostic. CN-* are Cinnabar reconstruction notes, which
// live outside bedrock-research, so they are not checked here.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../data/rules.json');
const FINDINGS = ['docs/internals/findings-index.mdx', 'i18n/en/docusaurus-plugin-content-docs/current/internals/findings-index.mdx'];

// One sentence is enough beside a diagnostic; the full rule is one click away in the guide.
function firstSentence(text) {
  const plain = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\s+/g, ' ').trim();
  const m = plain.match(/^(.{20,}?[.!?。])(\s|$)/) || plain.match(/^(.{20,}?다\.)(\s|$)/);
  const s = m ? m[1] : plain;
  return s.length > 240 ? `${s.slice(0, 237)}...` : s;
}

export function readResearch(dir) {
  const rules = {};
  for (const f of fs.readdirSync(path.join(dir, 'rules')).filter((n) => n.endsWith('.json')).sort()) {
    const ch = JSON.parse(fs.readFileSync(path.join(dir, 'rules', f), 'utf8'));
    for (const r of ch.rules) {
      rules[r.id] = { page: `reference/rules/${ch.slug}`, level: [].concat(r.level), ...(r.status ? { status: r.status } : {}), ko: firstSentence(r.ko.text), en: firstSentence(r.en?.text || r.ko.text) };
    }
  }
  const [koFile, enFile] = FINDINGS.map((f) => path.join(dir, f));
  const titles = (file) => {
    const out = {};
    if (!fs.existsSync(file)) return out;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\| (NB-\d{2,3}) \| (.*?) (?<!\\)\|/);
      if (m) out[m[1]] = m[2].replace(/`/g, '').trim();
    }
    return out;
  };
  const ko = titles(koFile), en = titles(enFile);
  for (const id of Object.keys(ko)) rules[id] = { page: 'internals/findings-index', level: ['code'], ko: ko[id], en: en[id] || ko[id] };
  // Notes from reading the client's own code (native-binary/<build>/NN-topic.md): each "## NB-101 title" heading is a
  // rule the tester can cite. They hold the behaviour in words only; the title is the sentence shown beside a finding.
  const nb = path.join(dir, 'native-binary');
  if (fs.existsSync(nb)) {
    for (const build of fs.readdirSync(nb).sort()) {
      const bdir = path.join(nb, build);
      if (!fs.statSync(bdir).isDirectory()) continue;
      for (const f of fs.readdirSync(bdir).filter((n) => /^\d+-.*\.md$/.test(n)).sort()) {
        for (const line of fs.readFileSync(path.join(bdir, f), 'utf8').split('\n')) {
          const m = line.match(/^## (NB-\d{3}) (.+)$/);
          if (m && !rules[m[1]]) {
            const title = m[2].replace(/`/g, '').trim();
            rules[m[1]] = { page: `native-binary/${build}/${f.replace(/\.md$/, '')}`, level: ['code'], ko: title, en: title };
          }
        }
      }
    }
  }
  let commit = '';
  try { commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
  return { source: { repo: 'PresentKim/bedrock-research', commit }, rules };
}

// Every rule ID the tester's messages and comments cite, with the files that cite it.
export function citedIds(root = path.resolve(here, '..')) {
  const cited = new Map();
  const files = ['cli.mjs', ...walk(path.join(root, 'src'))];
  for (const f of files) {
    const text = fs.readFileSync(path.resolve(root, f), 'utf8');
    for (const [, id] of text.matchAll(/\b((?:FILE|MOD|LAY|BND|EXP|COL|INP|TXT|ANI|HOST|PAT|ALT|DBG|NB)-\d{2,3})\b/g)) {
      if (!cited.has(id)) cited.set(id, new Set());
      cited.get(id).add(path.relative(root, path.resolve(root, f)));
    }
  }
  return cited;
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(path.join(dir, 'rules'))) { console.error('usage: node tools/sync-rules.mjs <bedrock-research dir> [--check]'); process.exit(2); }
  const fresh = readResearch(dir);
  if (process.argv.includes('--check')) {
    const old = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    const gone = [...citedIds()].filter(([id]) => !fresh.rules[id]);
    for (const [id, files] of gone) console.error(`::error::${id} is cited by ${[...files].join(', ')} but bedrock-research no longer has it`);
    const changed = Object.keys(fresh.rules).filter((id) => JSON.stringify(fresh.rules[id]) !== JSON.stringify(old.rules[id]));
    const removed = Object.keys(old.rules).filter((id) => !fresh.rules[id]);
    if (changed.length || removed.length) console.log(`::warning::data/rules.json is behind bedrock-research ${fresh.source.commit.slice(0, 7)}: ${changed.length} rules new or changed, ${removed.length} removed. Run node tools/sync-rules.mjs <bedrock-research dir>`);
    else console.log(`data/rules.json matches bedrock-research ${fresh.source.commit.slice(0, 7)} (${Object.keys(fresh.rules).length} rules)`);
    process.exitCode = gone.length ? 1 : 0;
  } else {
    fs.writeFileSync(OUT, JSON.stringify(fresh, null, 0).replace(/,"(?=[A-Z]{2,4}-\d)/g, ',\n"') + '\n');
    console.log(`wrote ${path.relative(process.cwd(), OUT)}: ${Object.keys(fresh.rules).length} rules from ${fresh.source.commit.slice(0, 7)}`);
  }
}
