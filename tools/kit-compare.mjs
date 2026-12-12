#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { analyzeScreen } from '../src/engine/analyze.js';
import { hudHost } from '../src/engine/host.js';
import { createMeasure } from '../src/engine/font.js';
import { parseLang } from '../src/engine/lang.js';
import { parseUiTree, compareTrees } from '../src/engine/uitree.js';
import { readArchive } from './brarchive.mjs';

const USAGE = 'usage: node tools/kit-compare.mjs --vanilla <resource_pack dir> --packs <packs dir> --runs <runs dir> [--lang <file>] [--textures <ui.brarchive>] [--seconds <animation time before comparing, 26.8>] [--only id,id] [--json]';
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
if (!opt('vanilla') || !opt('packs') || !opt('runs')) { console.error(USAGE); process.exit(2); }

const readUi = (dir) => {
  const files = {};
  const visit = (at, rel) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) visit(path.join(at, entry.name), `${rel}/${entry.name}`);
      else files[`${rel}/${entry.name}`] = fs.readFileSync(path.join(at, entry.name), 'utf8');
    }
  };
  if (fs.existsSync(path.join(dir, 'ui'))) visit(path.join(dir, 'ui'), 'ui');
  return files;
};

const hudFile = path.join(opt('runs'), 'hud.json');
const hudById = fs.existsSync(hudFile) ? JSON.parse(fs.readFileSync(hudFile, 'utf8')) : {};

const readLang = (file, into) => (file && fs.existsSync(file) ? parseLang(fs.readFileSync(file, 'utf8'), into) : into);

const hostPack = (namespace) => ({
  name: 'kit host',
  files: {
    'ui/_ui_defs.json': JSON.stringify({ ui_defs: ['ui/kit_host.json'] }),
    'ui/kit_host.json': JSON.stringify({ namespace: 'kit_host', screen: { type: 'panel', size: ['100%', '100%'], controls: [{ [`${namespace}_kit@${namespace}.kit`]: {} }] } }),
  },
});

const uiTextures = opt('textures') ? readArchive(opt('textures')) : {};
const textureSize = (texture) => {
  const png = uiTextures[`${String(texture).replace(/^textures\/ui\//, '')}.png`];
  return png ? [png.readUInt32BE(16), png.readUInt32BE(20)] : null;
};

const vanilla = { name: 'vanilla', files: readUi(opt('vanilla')), vanilla: true };
const measure = createMeasure(JSON.parse(fs.readFileSync(new URL('../data/font-metrics.json', import.meta.url), 'utf8')), {});
const only = opt('only')?.split(',');
const ids = fs.readdirSync(opt('runs')).filter((d) => d.startsWith('run-')).map((d) => d.slice(4))
  .filter((id) => (!only || only.includes(id)) && fs.existsSync(path.join(opt('runs'), `run-${id}`, 'tree.txt')) && fs.existsSync(path.join(opt('packs'), `jui70-${id}`)))
  .sort();

const results = ids.map((id) => {
  const packDir = path.join(opt('packs'), `jui70-${id}`);
  const lowerDir = `${packDir}-lower`;
  const namespace = `jui70_${id.replace(/[^a-z0-9]/gi, '_').toLowerCase()}`;
  const client = parseUiTree(fs.readFileSync(path.join(opt('runs'), `run-${id}`, 'tree.txt'), 'utf8'), `${namespace}_kit`);
  if (!client) return { id, error: 'the kit is not in the client tree' };
  const lang = new Map();
  for (const file of [opt('lang'), path.join(lowerDir, 'texts/en_US.lang'), path.join(packDir, 'texts/en_US.lang'), ...(opt('lang') ? [lowerDir, packDir].map((dir) => path.join(dir, 'texts', path.basename(opt('lang')))) : [])]) readLang(file, lang);
  const packs = [vanilla, ...(fs.existsSync(lowerDir) ? [{ name: 'lower', files: readUi(lowerDir) }] : []), { name: id, files: readUi(packDir) }, hostPack(namespace)];
  try {
    const states = [hudById[id] ?? {}].flat();
    const shown = states.map((hud) => ({ ...hudHost(hud), assumeHidden: false, seconds: hud.seconds, event: hud.event }));
    const { seconds = 26.8, ...host } = shown.at(-1);
    const { gridCellDelay } = states.at(-1);
    const run = analyzeScreen({ packs, root: 'kit_host.screen', host, earlierHosts: [...shown.slice(0, -1), host, host], seconds: Number(opt('seconds') ?? seconds), gridCellDelay, measure, lang, screen: client.screen, textureSize });
    return { id, ...compareTrees(client, run.tree.children[0]) };
  } catch (error) {
    return { id, error: String(error.stack).split('\n').slice(0, 3).join(' ') };
  }
});

if (args.includes('--json')) console.log(JSON.stringify(results, null, 1));
else {
  for (const r of results) {
    if (r.error) { console.log(`${r.id}: ERROR ${r.error}`); continue; }
    if (r.differences.length) console.log(`${r.id}: ${r.same}/${r.compared}`);
    for (const d of r.differences) console.log(`  ${d.kind} ${d.path}  client ${d.client}  tester ${d.tester}`);
  }
  const done = results.filter((r) => !r.error);
  const sum = (key) => done.reduce((total, r) => total + r[key], 0);
  console.log(`${done.length} kits, ${done.filter((r) => !r.differences.length).length} without a difference, ${sum('same')}/${sum('compared')} controls the same, ${results.length - done.length} errors`);
}
