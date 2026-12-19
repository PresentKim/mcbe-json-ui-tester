import { diagnosticReport } from './report.js';
import { buildCatalog } from './engine/catalog.js';
import { parseJsonc } from './engine/jsonc.js';
import { buildTree, pathOf } from './engine/resolve.js';
import { Session, walk } from './engine/bind.js';
import { layoutTree, findOcclusions, findRendererIssues, findLayoutIssues, wheelScroll, scrollViewAt } from './engine/layout.js';
import { findHazards } from './engine/hazards.js';
import { createMeasure } from './engine/font.js';
import { parseLang } from './engine/lang.js';
import { parseGeometryFiles } from './engine/geometry.js';
import { evaluate, show, fromJson, lintExpression } from './engine/expr.js';
import { serverFormHost, hudHost, chestHost, mergeHost, PLATFORMS, SCREENS, SCREEN_VARS } from './engine/host.js';
import { markOrigin } from './engine/origin.js';
import { renderTree, stagePoint } from './render.js';
import { SAMPLE_PACK, SAMPLE_FORM } from '../samples/sample-pack.js';
import { t, setLocale, getLocale, LOCALES } from './i18n.js';

const $ = (id) => document.getElementById(id);
window.__tester = null;
const state = { packs: [], cat: null, tree: null, session: null, selected: null, buildDiags: [], textureInfo: new Map() };

// ---------- tabs ----------
for (const nav of document.querySelectorAll('.tabs')) {
  nav.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    const pane = nav.parentElement;
    nav.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    pane.querySelectorAll(':scope > .panel').forEach((p) => p.classList.toggle('on', p.dataset.panel === b.dataset.tab));
  });
}
const showTab = (name) => document.querySelector(`.tabs button[data-tab="${name}"]`)?.click();

function toast(msg) {
  const box = $('toast');
  box.textContent = msg;
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.hidden = true; }, 4000);
}

const UI_LANG_KEY = 'mcbe-json-ui-tester.uiLang';
function savedUiLang() {
  try { return localStorage.getItem(UI_LANG_KEY); } catch { return null; }
}
function applyUiLanguage(code) {
  setLocale(code);
  document.documentElement.lang = getLocale();
  for (const el of document.querySelectorAll('[data-i18n]')) { el.dataset.en ??= el.textContent; el.textContent = t(el.dataset.en); }
  for (const el of document.querySelectorAll('[data-i18n-html]')) { el.dataset.enHtml ??= el.innerHTML; el.innerHTML = t(el.dataset.enHtml); }
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
}
for (const [code, name] of Object.entries(LOCALES)) $('uiLang').append(new Option(name, code));
$('uiLang').value = savedUiLang() in LOCALES ? savedUiLang() : 'en';
applyUiLanguage($('uiLang').value);
$('uiLang').addEventListener('change', () => {
  try { localStorage.setItem(UI_LANG_KEY, $('uiLang').value); } catch { }
  applyUiLanguage($('uiLang').value);
  renderAnimClock();
  rebuild();
});

// ---------- packs ----------
const UI_EXT = /\.(json|r4ui|uidx)$/i;

function packFromEntries(name, entries, vanilla) {
  // entries: [{ rel: 'ui/x.json' | 'textures/ui/a.png', text?, blob?, url? }]
  const pack = { name, files: {}, textures: new Map(), models: {}, vanilla };
  for (const e of entries) {
    if (e.rel.startsWith('ui/') && UI_EXT.test(e.rel) && e.text !== undefined) pack.files[e.rel] = e.text;
    else if (e.rel.startsWith('textures/')) pack.textures.set(e.rel, e);
    else if (e.rel.startsWith('models/') && e.rel.endsWith('.json') && e.text !== undefined) pack.models[e.rel] = e.text;
    else if (LANG_FILE.test(e.rel)) (pack.langs ||= {})[e.rel] = e;
  }
  return pack;
}

const LANG_FILE = /^texts\/[A-Za-z_]+\.lang$/;
const langCache = new Map();

async function langText(pack, rel) {
  const e = pack.langs?.[rel];
  const url = e?.url ?? (pack.remote ? pack.remote + rel : null);
  if (e?.text !== undefined) return e.text;
  if (e?.blob) return e.blob.text();
  if (!url) return null;
  if (!langCache.has(url)) langCache.set(url, fetch(url).then((r) => (r.ok ? r.text() : null)).catch(() => null));
  return langCache.get(url);
}

async function loadLang() {
  const rel = `texts/${$('language').value}.lang`;
  const lang = new Map();
  for (const pack of state.packs) {
    const text = await langText(pack, rel);
    if (text) parseLang(text, lang);
  }
  state.lang = lang.size ? lang : null;
}

async function loadFolder(fileList, vanilla) {
  const entries = [];
  let packName = null;
  for (const f of fileList) {
    const p = f.webkitRelativePath || f.name;
    const m = p.match(/(?:^|\/)((?:ui|textures|models|texts)\/.+)$/);
    if (!m) continue;
    packName = packName || p.split('/')[0];
    const rel = m[1];
    if (rel.startsWith('ui/') && UI_EXT.test(rel)) entries.push({ rel, text: await f.text() });
    else if (rel.startsWith('textures/') && /\.(tga|png|jpe?g)$/i.test(rel)) entries.push({ rel, blob: f });
    else if ((rel.startsWith('textures/') || rel.startsWith('models/')) && rel.endsWith('.json')) entries.push({ rel, text: await f.text() });
    else if (LANG_FILE.test(rel)) entries.push({ rel, blob: f });
  }
  if (!entries.length) { toast(t('No ui/ or textures/ folder. Pick the resource pack root folder.')); return; }
  const pack = packFromEntries(vanilla ? `vanilla (${packName})` : packName, entries, vanilla);
  if (vanilla) state.packs = [pack, ...state.packs.filter((p) => !p.vanilla)];
  else state.packs.push(pack);
  afterPacksChanged();
}

async function loadVanillaFromServer() {
  try {
    const idx = await (await fetch('./vanilla-index.json')).json();
    const entries = [];
    for (const rel of idx.files) {
      if (idx.text[rel] !== undefined) entries.push({ rel, text: idx.text[rel] });
      else if (/\.(tga|png|jpe?g)$/i.test(rel) || LANG_FILE.test(rel)) entries.push({ rel, url: `./vanilla/${rel}` });
    }
    const pack = packFromEntries('vanilla 1.26.50.4 (bedrock-samples)', entries, true);
    state.packs = [pack, ...state.packs.filter((p) => !p.vanilla)];
    afterPacksChanged();
    toast(t('Read {count} vanilla UI files', { count: Object.keys(pack.files).length }));
  } catch (e) {
    toast(t('Could not read vanilla from the local server. Use "Pick vanilla folder" (automatic when started with node serve.mjs).'));
  }
}

// Vanilla 1.26.50.4 straight from GitHub (raw.githubusercontent.com allows CORS), pinned to the guide baseline.
const VANILLA_SHA = '46ba6ea985fb5a92d79a9419198f10dda14c199d';
const VANILLA_RAW = `https://raw.githubusercontent.com/Mojang/bedrock-samples/${VANILLA_SHA}/resource_pack/`;

async function loadVanillaFromGitHub(keepRoot = false) {
  try {
    toast(t('Getting the vanilla UI list from GitHub'));
    const defsText = await (await fetch(VANILLA_RAW + 'ui/_ui_defs.json')).text();
    const list = parseUiDefsList(defsText);
    const want = ['ui/_ui_defs.json', 'ui/_global_variables.json', ...list];
    const entries = [];
    let done = 0;
    const queue = [...new Set(want)];
    const worker = async () => {
      while (queue.length) {
        const rel = queue.shift();
        const r = await fetch(VANILLA_RAW + rel);
        if (r.ok) entries.push({ rel, text: await r.text() });
        done++;
        if (done % 20 === 0) toast(t('Getting vanilla from GitHub {done}/{total}', { done, total: want.length }));
      }
    };
    await Promise.all(Array.from({ length: 12 }, worker));
    const pack = packFromEntries('vanilla 1.26.50.4 (GitHub bedrock-samples)', entries, true);
    pack.remote = VANILLA_RAW;
    state.packs = [pack, ...state.packs.filter((p) => !p.vanilla)];
    if (!keepRoot && $('rootRef').value === 'demo.playground') $('rootRef').value = 'server_form.third_party_server_screen';
    afterPacksChanged();
    toast(t('Read {count} vanilla UI files from GitHub. Textures are fetched when used', { count: Object.keys(pack.files).length }));
  } catch (e) {
    toast(t('Could not get vanilla from GitHub. Use "Pick vanilla folder".'));
  }
}

function parseUiDefsList(text) {
  return parseJsonc(text).value.ui_defs || [];
}

function loadSample() {
  state.packs = state.packs.filter((p) => p.name !== SAMPLE_PACK.name);
  state.packs.push({ name: SAMPLE_PACK.name, files: { ...SAMPLE_PACK.files }, textures: new Map(), vanilla: false });
  $('hostKind').value = 'server_form';
  $('formKind').value = SAMPLE_FORM.kind;
  $('formTitle').value = SAMPLE_FORM.title;
  $('formBody').value = SAMPLE_FORM.body;
  $('formButtons').value = SAMPLE_FORM.buttons.map((b) => b.text).join('\n');
  if (!state.packs.some((p) => p.vanilla)) $('rootRef').value = 'demo.playground';
  else $('rootRef').value = 'server_form.third_party_server_screen';
  syncHostKind();
  afterPacksChanged();
}

function afterPacksChanged() {
  renderPackList();
  renderFileSelect();
  rebuild();
  loadLang().then(rebuild);
}

function renderPackList() {
  const ol = $('packList');
  ol.textContent = '';
  state.packs.forEach((p, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<b></b> <span class="meta"></span> `;
    li.querySelector('b').textContent = p.name;
    li.querySelector('.meta').textContent = t('UI {ui} · textures {tex}', { ui: Object.keys(p.files).length, tex: p.textures.size });
    const up = document.createElement('button'); up.textContent = '↑'; up.disabled = i === 0;
    up.onclick = () => { [state.packs[i - 1], state.packs[i]] = [state.packs[i], state.packs[i - 1]]; afterPacksChanged(); };
    const rm = document.createElement('button'); rm.textContent = t('Remove');
    rm.onclick = () => { state.packs.splice(i, 1); afterPacksChanged(); };
    li.append(up, rm);
    ol.append(li);
  });
  if (!state.packs.length) ol.innerHTML = `<li class="hint">${t('No packs. Add the sample pack or vanilla.')}</li>`;
}

function renderFileSelect() {
  const sel = $('fileSelect');
  const cur = sel.value;
  sel.textContent = '';
  state.packs.forEach((p, pi) => {
    const g = document.createElement('optgroup');
    g.label = p.name;
    for (const f of Object.keys(p.files).sort()) {
      const o = document.createElement('option');
      o.value = `${pi}::${f}`;
      o.textContent = f;
      g.append(o);
    }
    sel.append(g);
  });
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  else {
    const firstOwn = [...sel.options].find((o) => !state.packs[+o.value.split('::')[0]].vanilla);
    if (firstOwn) sel.value = firstOwn.value;
  }
  loadFileIntoEditor();
}
function loadFileIntoEditor() {
  const v = $('fileSelect').value;
  if (!v) { $('fileEditor').value = ''; return; }
  const [pi, f] = v.split('::');
  $('fileEditor').value = state.packs[+pi].files[f];
  $('fileStatus').textContent = state.packs[+pi].vanilla ? t('Vanilla file (edits only change it in this tab)') : '';
}
function applyFile() {
  const v = $('fileSelect').value;
  if (!v) return;
  const [pi, f] = v.split('::');
  state.packs[+pi].files[f] = $('fileEditor').value;
  $('fileStatus').textContent = t('Applied');
  rebuild();
}

// ---------- textures ----------
function textureLookup(path) {
  if (state.textureInfo.has(path)) return state.textureInfo.get(path);
  let found = null;
  for (let i = state.packs.length - 1; i >= 0 && !found; i--) {
    const p = state.packs[i];
    const engineExt = ['.tga', '.png', '.jpg', '.jpeg'].find((ext) => p.textures.has(path + ext));
    const drawableExt = ['.png', '.jpg', '.jpeg'].find((ext) => p.textures.has(path + ext));
    if (engineExt === '.tga' && !drawableExt) { found = { url: null, format: '.tga', nineslice: null }; break; }
    for (const ext of drawableExt ? [drawableExt] : []) {
      const e = p.textures.get(path + ext);
      const url = e.url || (e.blobUrl ||= URL.createObjectURL(e.blob));
      const side = p.textures.get(path + '.json');
      let nineslice = null;
      if (side && side.text) { try { nineslice = JSON.parse(side.text.replace(/\/\/.*$/gm, '')); } catch { /* ignore */ } }
      found = { url, nineslice };
      const img = new Image();
      img.onload = () => { found.w = img.naturalWidth; found.h = img.naturalHeight; scheduleRender(); };
      img.src = url;
      break;
    }
  }
  if (!found) {
    // remote vanilla: try the PNG and its 9-slice sidecar on demand
    const remote = state.packs.find((p) => p.remote);
    if (remote) {
      found = { url: `${remote.remote}${path}.png`, nineslice: null };
      const img = new Image();
      img.onload = () => { found.w = img.naturalWidth; found.h = img.naturalHeight; scheduleRender(); };
      img.onerror = () => { state.textureInfo.set(path, null); scheduleRender(); };
      img.src = found.url;
      fetch(`${remote.remote}${path}.json`).then((r) => (r.ok ? r.text() : null)).then((txt) => {
        if (!txt) return;
        try { found.nineslice = JSON.parse(txt.replace(/\/\/.*$/gm, '')); scheduleRender(); } catch { /* ignore */ }
      }).catch(() => {});
    }
  }
  state.textureInfo.set(path, found);
  return found;
}

// ---------- font metrics ----------
let fontMetrics = null, fontMeasure = null;
const textureSize = (path) => { const info = path ? textureLookup(path) : null; return info?.w ? [info.w, info.h] : null; };
const layoutOpts = () => (fontMeasure ? { measure: fontMeasure, textureSize } : { textureSize });
function setFont() {
  if (!fontMetrics) return;
  fontMeasure = createMeasure(fontMetrics);
  if (state.tree) { layoutTree(state.tree, screenSize(), layoutOpts()); renderAll(); }
}
fetch('./data/font-metrics.json').then((r) => (r.ok ? r.json() : null)).then((m) => { fontMetrics = m; setFont(); }).catch(() => {});
$('language').addEventListener('change', setFont);
$('language').addEventListener('change', () => loadLang().then(rebuild));

// ---------- item icons ----------
let itemAtlas = null;
// The guide's rules, so a diagnostic can show what the rule it cites says (tools/sync-rules.mjs keeps it current).
let guideRules = null;
fetch('./data/rules.json').then((r) => (r.ok ? r.json() : null)).then((d) => { guideRules = d?.rules || null; if (guideRules) renderDiags(); }).catch(() => {});
fetch('./data/item-atlas.json').then((r) => (r.ok ? r.json() : null)).then((a) => { itemAtlas = a; scheduleRender(); }).catch(() => {});
// A server's own items get their numeric IDs from the server, as the client does (the item
// registry it sends): a scenario's `items` maps an ID to the identifier, and for a custom block its
// face textures. Their pictures come from the loaded packs' item_texture.json (keyed by identifier)
// and terrain_texture.json. Vanilla IDs fall back to data/item-atlas.json.
const serverItemCache = new Map();
function packTextureTable(file) {
  for (let i = state.packs.length - 1; i >= 0; i--) {
    const e = state.packs[i].textures.get(file);
    if (e?.text) { const r = parseJsonc(e.text); if (r.value?.texture_data) return r.value.texture_data; }
  }
  return null;
}
function texturePathOf(table, key) {
  const t = table?.[key]?.textures;
  const first = Array.isArray(t) ? t[0] : t;
  return typeof first === 'string' ? first : first?.path ?? null;
}
let geoCache = { key: null, map: null };
function geometryIndex() {
  const key = state.packs.map((p) => p.name).join('|');
  if (geoCache.key !== key) geoCache = { key, map: parseGeometryFiles(state.packs.flatMap((p) => Object.values(p.models || {}))) };
  return geoCache.map;
}
function serverItem(id) {
  const it = state.scenarioItems?.[id];
  if (!it) return null;
  if (serverItemCache.has(id)) return serverItemCache.get(id);
  let entry = { n: it.name };
  if (it.block) {
    const terrain = packTextureTable('textures/terrain_texture.json');
    const face = (...keys) => { for (const k of keys) if (it.block.textures?.[k]) return texturePathOf(terrain, it.block.textures[k]); return null; };
    const geo = it.block.geometry ? geometryIndex().get(it.block.geometry) : null;
    if (geo) {
      // a model of its own: each face takes the texture of its material instance
      const tex = {};
      for (const [k, key] of Object.entries(it.block.textures || {})) tex[k] = texturePathOf(terrain, key);
      entry = { n: `${it.name} (${it.block.geometry})`, m: { geo, tex }, unlit: true };
    } else {
      // the icon shows the top, the west side on the left and the front (south) on the right
      const top = face('up', '*'), left = face('west', '*'), right = face('south', '*');
      // a model the packs do not have is drawn as a cube of the block's textures
      if (top || left) entry = { n: it.name + (it.block.geometry ? t(' ({geometry} missing: drawn as a cube)', { geometry: it.block.geometry }) : ''), b: [top || left, left || top, right || left || top], unlit: true };
    }
  } else {
    const t = texturePathOf(packTextureTable('textures/item_texture.json'), it.name);
    if (t) entry = { n: it.name, t };
  }
  serverItemCache.set(id, entry);
  return entry;
}
const itemLookup = (id) => serverItem(id) ?? itemAtlas?.items?.[id] ?? null;

// ---------- host ----------
function syncHostKind() {
  const k = $('hostKind').value;
  document.querySelectorAll('[data-host]').forEach((el) => { el.hidden = el.dataset.host !== k; });
  if (SCREENS[k] && k !== 'custom') $('rootRef').value = $('rootRef').value && k === 'server_form' && $('rootRef').value.startsWith('demo.') ? $('rootRef').value : SCREENS[k].root;
}

function readHost() {
  if (state.scenarioHost) return { ...state.scenarioHost, assumeHidden: $('assumeHidden').checked };
  const k = $('hostKind').value;
  let host;
  if (k === 'server_form') {
    const lines = $('formButtons').value.split('\n').filter((l) => l.trim() !== '');
    if ($('formKind').value === 'modal') {
      host = serverFormHost({ kind: 'modal', title: $('formTitle').value, rows: lines.map((l) => { const [type, text, value] = l.split('|'); return { type: type.trim(), text, value }; }) });
    } else {
      host = serverFormHost({ kind: 'action', title: $('formTitle').value, body: $('formBody').value, buttons: lines.map((l) => { const [text, texture] = l.split('|'); return { text, texture }; }) });
    }
  } else if (k === 'hud') {
    host = hudHost({ title: $('hudTitle').value, subtitle: $('hudSubtitle').value, actionbar: $('hudActionbar').value });
  } else if (k === 'chest') {
    host = chestHost({ title: $('chestTitle').value, slots: $('chestSlots').value.split('\n').filter(Boolean).map((l) => { const [a, c, n, d] = l.split('|'); return { id_aux: Number(a), count: Number(c) || 0, name: n, durability: d ? Number(d) : undefined }; }) });
  } else host = { globals: {}, collections: {}, factories: {} };
  const extra = $('hostExtra').value.trim();
  if (extra) {
    try { host = mergeHost(host, JSON.parse(extra)); } catch (e) { toast(t('Extra data JSON error: {msg}', { msg: e.message })); }
  }
  host.assumeHidden = $('assumeHidden').checked;
  return host;
}

// ---------- build / run ----------
function screenSize() { const [w, h] = $('screenSize').value.split('x').map(Number); return { w, h }; }
window.__tester = state;
const opts = () => ({ measured: $('mode').value === 'measured', lang: state.lang });

function rebuild() {
  state.textureInfo.clear();
  state.selected = null;
  if (!state.packs.length) {
    Object.assign(state, { cat: null, tree: null, session: null, buildDiags: [] });
    renderAll();
    return;
  }
  const t0 = performance.now();
  state.cat = buildCatalog(state.packs, opts());
  state.vanillaBase = null;
  const host = readHost();
  const ref = $('rootRef').value.trim();
  if (!state.cat.defs.has(ref)) {
    state.tree = state.session = null;
    state.buildDiags = [{ level: 'error', msg: `UI control reference not found: '${ref}'`, where: t('root') }];
    renderAll();
    return;
  }
  const { tree, diags } = buildTree(state.cat, ref, { platform: PLATFORMS[$('platform').value], hostVars: screenVars(ref, host) });
  state.tree = tree;
  state.buildDiags = diags;
  state.session = new Session(state.cat, tree, opts());
  state.session.anim.textureSize = animTextureSize;
  state.session.run(host);
  layoutTree(tree, screenSize(), layoutOpts());
  const ms = Math.round(performance.now() - t0);
  let n = 0; walk(tree, () => n++);
  $('catalogInfo').textContent = t('{defs} definitions · {controls} controls · {ms}ms', { defs: state.cat.defs.size, controls: n, ms });
  fillRootList();
  renderAll();
}

function tick() {
  if (!state.session) return rebuild();
  state.session.opts = opts();
  state.session.run(readHost());
  layoutTree(state.tree, screenSize(), layoutOpts());
  renderAll();
}

function fillRootList() {
  const dl = $('rootList');
  if (dl.dataset.for === String(state.cat.defs.size)) return;
  dl.dataset.for = String(state.cat.defs.size);
  dl.textContent = '';
  for (const [id, d] of state.cat.defs) {
    if (d.props.type === 'screen' || !d.vanilla) {
      const o = document.createElement('option');
      o.value = id;
      dl.append(o);
    }
  }
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderStage(); });
}

function renderAll() {
  renderStage();
  renderTreeView();
  renderDetails();
  renderDiags();
  $('tickInfo').textContent = state.session ? t('Tick {n}', { n: state.session.tick }) : '';
  showAnimTime();
}

function animTextureSize(n) {
  const info = n.eff?.texture ? textureLookup(n.eff.texture) : null;
  return info?.w ? [info.w, info.h] : null;
}

const animClock = { playing: false, last: 0, raf: 0 };
function showAnimTime() {
  $('animTime').textContent = state.session ? t('Animation {s} s', { s: state.session.animTime.toFixed(2) }) : '';
}

function renderAnimClock() {
  $('animPlay').textContent = animClock.playing ? t('Stop animations') : t('Play animations');
}
renderAnimClock();

function animFrame(now) {
  if (state.session && state.tree) {
    const r = state.session.advanceAnimations(Math.max(0, now - animClock.last) / 1000);
    if (r.layout) layoutTree(state.tree, screenSize(), layoutOpts());
    for (const e of r.events) {
      const li = document.createElement('li');
      li.textContent = `end_event ${e}`;
      $('pressLog').prepend(li);
    }
    renderStage();
    if (r.destroyed) { renderTreeView(); renderDiags(); }
  }
  animClock.last = now;
  showAnimTime();
  animClock.raf = requestAnimationFrame(animFrame);
}

function toggleAnim() {
  animClock.playing = !animClock.playing;
  renderAnimClock();
  cancelAnimationFrame(animClock.raf);
  if (animClock.playing) {
    animClock.last = performance.now();
    animClock.raf = requestAnimationFrame(animFrame);
  }
}

function renderStage() {
  const stage = $('stage');
  const z = Number($('zoom').value);
  const { w, h } = screenSize();
  stage.style.width = `${w * z}px`;
  stage.style.height = `${h * z}px`;
  if (!state.tree) { stage.textContent = ''; return; }
  renderTree(stage, state.tree, {
    zoom: z, textures: textureLookup, items: itemLookup, outlines: $('outlines').checked, showHidden: $('showHidden').checked, measured: opts().measured,
    selectedUid: state.selected?.uid,
    onPick: (uid) => pick(uid),
    onRendered: (n) => state.session?.anim.rendered(n),
    onHover: (pt) => {
      if (!state.session) return;
      if (pt) {
        state.session.focusActive = false;
        state.session.focusAt(pt.x, pt.y);
      } else if (state.session.focusActive) return;
      const { changed, notes } = state.session.hoverAt(pt ? stageNodes() : [], pt?.x, pt?.y);
      logInput(notes);
      if (changed || notes.length) relayoutInput();
    },
  });
}

function stageNodes() {
  const out = [];
  walk(state.tree, (n) => { if (n.rect) out.push(n); });
  return out;
}

function relayoutInput() {
  state.session.applyAll();
  layoutTree(state.tree, screenSize(), layoutOpts());
  scheduleRender();
}

function logInput(results) {
  for (const r of results) {
    if (r.kind === 'event' && !r.edge) continue;
    const li = document.createElement('li');
    li.textContent = `${r.node.name}: ${r.msg}`;
    $('pressLog').prepend(li);
    if (r.kind !== 'event' && r.kind !== 'hover' && r.kind !== 'focus') toast(r.msg);
  }
}

function stageButton(e, down) {
  if (e.button !== 0 || !state.session || !state.tree) return;
  const pt = stagePoint($('stage'), e, Number($('zoom').value));
  state.session.hoverAt(stageNodes(), pt.x, pt.y);
  logInput(state.session.pointerButton(down, { ...pt, now: e.timeStamp }));
  relayoutInput();
}

function stageWheel(e) {
  if (!state.session || !state.tree || !e.deltaY) return;
  const pt = stagePoint($('stage'), e, Number($('zoom').value));
  const view = scrollViewAt(stageNodes().filter(state.session.modalFilter()), pt.x, pt.y);
  if (!view) return;
  e.preventDefault();
  if (!wheelScroll(view, -Math.sign(e.deltaY))) return;
  layoutTree(state.tree, screenSize(), layoutOpts());
  state.session.hoverAt(stageNodes(), pt.x, pt.y);
  relayoutInput();
}

$('stage').addEventListener('mousedown', (e) => stageButton(e, true));
$('stage').addEventListener('mouseup', (e) => stageButton(e, false));
$('stage').addEventListener('wheel', stageWheel, { passive: false });

const ARROW_DIRS = { ArrowUp: 1, ArrowDown: 2, ArrowLeft: 3, ArrowRight: 4 };

function focusPoint() {
  const f = state.session.focusNode();
  return f ? { x: f.rect.x + f.rect.w / 2, y: f.rect.y + f.rect.h / 2 } : { x: 0, y: 0 };
}

function stageKey(e, down) {
  if (!state.session || !state.tree || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const dir = ARROW_DIRS[e.key];
  if (dir && down) {
    e.preventDefault();
    const r = state.session.moveFocus(dir);
    layoutTree(state.tree, screenSize(), layoutOpts());
    state.session.hoverAt(stageNodes(), 0, 0);
    logInput([r]);
    relayoutInput();
    if (state.selected) renderDetails();
  } else if (e.key === 'Enter' && !e.repeat && !e.target.closest?.('button, a')) {
    e.preventDefault();
    const pt = focusPoint();
    if (state.session.focusActive) state.session.hoverAt(stageNodes(), pt.x, pt.y);
    logInput(state.session.pointerButton(down, { ...pt, now: e.timeStamp, id: 'button.menu_ok' }));
    relayoutInput();
  }
}

document.addEventListener('keydown', (e) => stageKey(e, true));
document.addEventListener('keyup', (e) => stageKey(e, false));

function findUid(uid) {
  let hit = null;
  walk(state.tree, (n) => { if (n.uid === uid) hit = n; }, true);
  return hit;
}

function pick(uid) {
  const node = findUid(uid);
  if (!node) return;
  state.selected = node;
  renderStage();
  renderTreeView();
  renderDetails();
}

// ---------- inspector ----------
function renderTreeView() {
  const box = $('tree');
  box.textContent = '';
  if (!state.tree) return;
  const sel = state.selected;
  const openPath = new Set();
  for (let n = sel; n; n = n.parent) openPath.add(n.uid);
  const mk = (n, depth) => {
    const label = document.createElement('span');
    label.innerHTML = '<span class="nm"></span> <span class="t"></span>';
    label.querySelector('.nm').textContent = n.name;
    label.querySelector('.t').textContent = n.ignored ? 'ignored' : (n.type || '?') + (n.eff?.text ? ` "${String(n.eff.text).slice(0, 24)}"` : '');
    if (n.ignored) label.classList.add('ign');
    else if (!n.effVisible) label.classList.add('hid');
    if ((n.diags || []).some((d) => d.level !== 'info') || (n.bindDiags || []).length) label.classList.add('dg');
    if (sel && n.uid === sel.uid) label.classList.add('sel');
    label.onclick = (e) => { e.preventDefault(); pick(n.uid); };
    if (!n.children.length) {
      const d = document.createElement('div');
      d.className = 'leaf';
      d.append(label);
      return d;
    }
    const det = document.createElement('details');
    det.open = depth < 2 || openPath.has(n.uid);
    const s = document.createElement('summary');
    s.append(label);
    det.append(s);
    let filled = false;
    const fill = () => { if (filled) return; filled = true; for (const c of n.children) det.append(mk(c, depth + 1)); };
    if (det.open) fill(); else det.addEventListener('toggle', fill, { once: true });
    return det;
  };
  box.append(mk(state.tree, 0));
  box.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}

function row(tbl, k, v) {
  const tr = document.createElement('tr');
  const a = document.createElement('td'); a.textContent = k;
  const b = document.createElement('td'); b.textContent = typeof v === 'string' ? v : JSON.stringify(v);
  tr.append(a, b);
  tbl.append(tr);
}

function focusRows(tbl, n) {
  const s = state.session;
  const modal = s.activeModal();
  if (!s.modalFilter()(n)) row(tbl, t('Modal'), t('Outside the active modal {name}: no input, hover or focus', { name: modal.name }));
  else if (n === modal && modal !== state.tree) row(tbl, t('Modal'), t('Active modal (highest layer)'));
  const list = s.focusList();
  if (!list.includes(n)) return;
  const p = s.focusPrecedence(n);
  if (n.uid === s.focusUid) row(tbl, t('Focus'), s.focusActive ? t('Focused, drawn as hover (default_focus_precedence {p})', { p }) : t('Focused, not drawn until an arrow key (default_focus_precedence {p})', { p }));
  else row(tbl, t('Focus'), t('Candidate (default_focus_precedence {p})', { p }));
}

function renderDetails() {
  const box = $('details');
  box.textContent = '';
  const n = state.selected;
  if (!n) { box.innerHTML = `<p class="hint">${t('Pick a control on the screen or in the tree. Picking on the screen also simulates a button press.')}</p>`; return; }
  const h = document.createElement('h4'); h.textContent = pathOf(n); box.append(h);
  const tbl = document.createElement('table');
  row(tbl, 'type', n.type ?? t('(none)'));
  row(tbl, t('Definition chain'), n.chain.join(' > ') || t('(inline)'));
  if (n.ignored) row(tbl, 'ignored', t('Not created (true in the parent scope)'));
  if (n.rect) row(tbl, t('Rect'), `x ${n.rect.x.toFixed(1)} y ${n.rect.y.toFixed(1)} w ${n.rect.w.toFixed(1)} h ${n.rect.h.toFixed(1)} · layer ${n.layerAbs}`);
  row(tbl, t('Visible'), n.effVisible ? t('Yes') : t('No') + (n.assumedHidden ? t(' (unknown global {name} assumed false)', { name: n.assumedHidden }) : ''));
  if (n.stateName) row(tbl, t('State'), n.stateName);
  if (state.session && n.rect) focusRows(tbl, n);
  if (n.appliedVariables?.length) row(tbl, t('Applied variables'), n.appliedVariables.join(' / '));
  const collection = state.session?.collectionItem(n);
  if (collection) row(tbl, t('Collection item'), `${collection.collection}[${collection.index}]`);
  if (n.details) row(tbl, 'collection_details', [...n.details].join(', '));
  for (const k of ['text', 'texture', 'alpha', 'clip_ratio', 'color']) if (n.eff && n.eff[k] !== undefined && n.eff[k] !== null) row(tbl, t('Effective {k}', { k }), n.eff[k]);
  box.append(tbl);
  const sec = (title, entries) => {
    if (!entries.length) return;
    const hh = document.createElement('h4'); hh.textContent = title; box.append(hh);
    const tb = document.createElement('table');
    for (const [k, v] of entries) row(tb, k, v);
    box.append(tb);
  };
  sec(t('Property bag'), n.bag ? [...n.bag].map(([k, v]) => [k, show(v)]) : []);
  sec(t('Bindings'), (n.props.bindings || []).map((b, i) => [String(i), b]));
  sec(t('$ variables of this control'), n.scope ? [...n.scope.concrete, ...[...n.scope.defaults].map(([k, v]) => [k + '|default', v])] : []);
  const props = Object.entries(n.props).filter(([k]) => !['bindings', 'controls', 'property_bag'].includes(k));
  sec(t('Resolved properties'), props);
  sec(t('Diagnostics'), [...(n.diags || []), ...(n.bindDiags || [])].map((d) => [d.level, d.msg]));
}

// Screen-only variables the client's screen controller sets, under the host's own.
function screenVars(ref, host) {
  return { ...(SCREEN_VARS[ref] || {}), ...(host.hostVars || {}) };
}

// Every finding of one build, in the order the Diagnostics tab lists them.
function collectFindings(cat, buildDiags, tree, session) {
  const all = [];
  for (const d of cat?.diags || []) all.push({ ...d });
  for (const d of buildDiags) all.push({ ...d });
  if (tree) {
    const laid = [];
    walk(tree, (n) => { if (n.rect) laid.push(n); });
    for (const { node, by } of findOcclusions(laid)) {
      all.push({ level: 'warn', msg: t('Label "{text}" (layer {layer}) is covered by image {by} on a higher layer ({byLayer}) [LAY-18]', { text: String(node.eff.text).slice(0, 20), layer: node.layerAbs, by: by.name, byLayer: by.layerAbs }), where: pathOf(node), uid: node.uid });
    }
    for (const { node, level, msg } of [...findRendererIssues(laid), ...findLayoutIssues(laid), ...(session?.host ? findHazards(session) : [])]) all.push({ level, msg, where: pathOf(node), uid: node.uid });
    walk(tree, (n) => {
      for (const d of n.bindDiags || []) all.push({ ...d, uid: n.uid });
      for (const d of n.diags || []) if (d.level === 'info') all.push({ ...d, where: pathOf(n), uid: n.uid });
    }, true);
  }
  return all;
}

// The same screen built from vanilla alone, so the list can tell vanilla's own problems from the pack's. Kept until
// the packs, the screen or the host change.
function vanillaFindings() {
  const vanilla = state.packs.filter((p) => p.vanilla);
  if (!vanilla.length || vanilla.length === state.packs.length || !state.tree) return null;
  const host = readHost();
  const ref = $('rootRef').value.trim();
  const key = JSON.stringify([vanilla.map((p) => p.name), ref, $('platform').value, $('mode').value, host.hostVars, screenSize(), state.session?.runCount]);
  if (state.vanillaBase?.key === key) return state.vanillaBase.findings;
  let findings = [];
  try {
    const cat = buildCatalog(vanilla, opts());
    findings = collectFindings(cat, [], null); // vanilla's own file problems, even for a screen only the pack has
    if (cat.defs.has(ref)) {
      const { tree, diags } = buildTree(cat, ref, { platform: PLATFORMS[$('platform').value], hostVars: screenVars(ref, host) });
      const session = new Session(cat, tree, opts());
      session.anim.textureSize = animTextureSize;
      for (let i = 0; i < (state.session?.runCount || 1); i++) session.run(host);
      layoutTree(tree, screenSize(), layoutOpts());
      findings = collectFindings(cat, diags, tree, session);
    }
  } catch { findings = []; }
  state.vanillaBase = { key, findings };
  return findings;
}

function renderDiags() {
  const all = collectFindings(state.cat, state.buildDiags, state.tree, state.session);
  const base = vanillaFindings();
  if (base) markOrigin(all, base);
  state.findings = all;
  state.hasBaseline = !!base;
  renderDiagnosticList(all, !!base);
}

function renderDiagnosticList(all, base) {
  const ul = $('diagList');
  ul.textContent = '';
  const seen = new Set();
  const list = all.filter((d) => {
    const k = JSON.stringify([d.origin, d.level, d.msg, d.where]);
    if (seen.has(k)) return false;
    seen.add(k);
    return ($('diagInfo').checked || d.level !== 'info') && ($('diagVanilla').checked || d.origin !== 'vanilla');
  });
  const own = list.filter((d) => d.origin !== 'vanilla');
  const errs = own.filter((d) => d.level === 'error').length;
  const hidden = all.filter((d) => d.origin === 'vanilla' && ($('diagInfo').checked || d.level !== 'info')).length;
  $('diagVanillaCount').textContent = base ? t('{count} from vanilla alone', { count: hidden }) : '';
  $('diagCount').textContent = String(own.length);
  $('diagCount').classList.toggle('err', errs > 0);
  const query = $('diagSearch').value.trim().toLowerCase();
  const filtered = list.filter(d => (!$('diagErrors').checked || d.level === 'error')
    && [d.msg, d.where].some(value => String(value ?? '').toLowerCase().includes(query)));
  $('diagMatches').textContent = t('{shown} of {total}', { shown: filtered.length, total: list.length });
  $('exportDiags').onclick = () => {
    const report = { root: $('rootRef').value.trim(), ...diagnosticReport(filtered, guideRules, getLocale()) };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    link.download = 'json-ui-diagnostics.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  for (const d of filtered) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="lv"></span><span class="m"></span><span class="where"></span>';
    li.querySelector('.lv').textContent = d.level;
    li.querySelector('.lv').classList.add(d.level);
    li.querySelector('.m').textContent = d.msg;
    li.querySelector('.where').textContent = d.where || '';
    const rules = guideRules ? [...new Set(String(d.msg).match(/\b[A-Z]{2,4}-\d{2,3}\b/g) || [])].filter((id) => guideRules[id]) : [];
    for (const id of rules) {
      const rule = document.createElement('span');
      rule.className = 'rule';
      rule.textContent = `${id}: ${guideRules[id][getLocale() === 'ko' ? 'ko' : 'en']}`;
      li.append(rule);
    }
    if (d.origin === 'vanilla') { li.classList.add('vanilla'); li.title = t('Vanilla alone gives this too, so the client logs it with or without your pack'); }
    if (d.uid) li.onclick = () => { pick(d.uid); showTab('inspect'); };
    ul.append(li);
  }
  if (!filtered.length) ul.innerHTML = `<li class="hint">${list.length ? t('No matching diagnostics') : t('No diagnostics')}</li>`;
}

// ---------- expression playground ----------
const EXAMPLES = ['(#s - 0)', '(#s * 1)', '(0 + #s)', '(#s + 0)', '(#c * 0.3)', '(#c * .3)', '(962 < #c < 964)', '((962 < #c) and (#c < 964))', "('%.3s' * #r)", '(#c % 2)', '(5 >= 3)', "('n=' + #f)", '(true or false and false)', "(('#' + 'x') = 'hello')"];
function runExpr() {
  const out = $('exprOut');
  let bag = {}, vars = {};
  try { bag = JSON.parse($('exprBag').value || '{}'); vars = JSON.parse($('exprVars').value || '{}'); } catch (e) { out.textContent = t('JSON error: {msg}', { msg: e.message }); return; }
  const src = $('exprInput').value;
  const r = evaluate(src, { prop: (n) => (n in bag ? fromJson(bag[n]) : undefined), variable: (n) => (n in vars ? fromJson(vars[n]) : undefined) });
  out.textContent = r.error ? `Json(Null) — ${r.error}` : show(r.value);
  const hints = lintExpression(src);
  if (r.hazards.has('EXP-49')) hints.push(t('Dividing a string by a number freezes the Windows 1.26.65 client. Use `(#v - 0)` first [EXP-49]'));
  if (r.hazards.has('NB-736')) hints.push(t('A string divided by an empty string: {src}. The Windows 1.26.70.3 client code never leaves this count, so a freeze is expected (not measured). Make sure the divisor is not empty [NB-736]', { src }));
  for (const hint of hints) { const s = document.createElement('span'); s.className = 'hint'; s.textContent = '· ' + hint; out.append(s); }
}
for (const ex of EXAMPLES) {
  const b = document.createElement('button');
  b.textContent = ex;
  b.onclick = () => { $('exprInput').value = ex; runExpr(); };
  $('exprExamples').append(b);
}
$('exprBag').value = JSON.stringify({ '#s': '35', '#c': 10, '#f': 2.5, '#r': '042x', '#x': 'hello', '#h': '가나다abc' });
['exprInput', 'exprBag', 'exprVars'].forEach((id) => $(id).addEventListener('input', runExpr));
runExpr();

// ---------- wiring ----------
$('loadVanillaServer').onclick = loadVanillaFromServer;
$('loadVanillaGitHub').onclick = () => loadVanillaFromGitHub();
$('pickVanilla').onchange = (e) => loadFolder(e.target.files, true);
$('pickPack').onchange = (e) => loadFolder(e.target.files, false);
$('loadSample').onclick = loadSample;
$('fileSelect').onchange = loadFileIntoEditor;
$('applyFile').onclick = applyFile;
$('fileEditor').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applyFile(); } });
$('rebuild').onclick = rebuild;
$('tick').onclick = tick;
$('animPlay').onclick = toggleAnim;
$('applyHost').onclick = rebuild;
$('hostKind').onchange = () => { syncHostKind(); rebuild(); };
$('rootRef').addEventListener('change', rebuild);
for (const id of ['mode', 'platform', 'assumeHidden']) $(id).addEventListener('change', rebuild);
$('screenSize').addEventListener('change', () => { if (state.tree) { layoutTree(state.tree, screenSize(), layoutOpts()); renderStage(); renderDiags(); } });
for (const id of ['outlines', 'showHidden']) $(id).addEventListener('change', renderStage);
$('zoom').addEventListener('input', () => { $('zoomVal').textContent = `${$('zoom').value}×`; renderStage(); });
const filterDiags = () => renderDiagnosticList(state.findings ?? [], state.hasBaseline);
$('diagSearch').addEventListener('input', filterDiags);
$('diagErrors').addEventListener('change', filterDiags);
$('diagInfo').addEventListener('change', filterDiags);
$('diagVanilla').addEventListener('change', filterDiags);

function fitStage(limit = 4) {
  const wrap = document.querySelector('.stagewrap');
  const { w, h } = screenSize();
  const availableHeight = window.innerWidth <= 1100 ? window.innerHeight * 0.6 : wrap.clientHeight - 32;
  const scale = Math.min((wrap.clientWidth - 32) / w, availableHeight / h, limit);
  $('zoom').value = String(Math.max(0.5, Math.floor(scale * 4) / 4));
  $('zoom').dispatchEvent(new Event('input'));
}
$('fitStage').addEventListener('click', () => fitStage());

// packs given to the local server with --pack (they replace the sample pack)
async function loadServerPacks() {
  try {
    const r = await fetch('./packs-index.json');
    if (!r.ok) return false;
    const list = await r.json();
    if (!list.length) return false;
    state.packs = state.packs.filter((p) => p.vanilla);
    for (const sp of list) {
      const entries = sp.files.map((rel) => (sp.text[rel] !== undefined ? { rel, text: sp.text[rel] } : { rel, url: sp.base + rel }));
      state.packs.push(packFromEntries(sp.name, entries, false));
    }
    afterPacksChanged();
    toast(t('Loaded {count} packs from the server: {names}', { count: list.length, names: list.map((p) => p.name).join(', ') }));
    return true;
  } catch { return false; }
}

// ?scenario=<url of JSON> loads a saved test: { root, host, screen: {w, h}, zoom, mode, platform, language,
// items: { "<numeric ID>": { name, block?: { textures: { up, west, south, "*" … }, geometry? } } } }.
// &view=stage shows only the screen at the top left, for screenshots compared with the game.
const params = new URLSearchParams(location.search);
if (params.get('view') === 'stage') document.body.classList.add('stage-only');
async function applyScenario() {
  const url = params.get('scenario');
  if (!url) return false;
  const sc = await (await fetch(url)).json();
  if (sc.screen) {
    const v = `${sc.screen.w}x${sc.screen.h}`;
    if (![...$('screenSize').options].some((o) => o.value === v)) $('screenSize').append(new Option(`${sc.screen.w}×${sc.screen.h}`, v));
    $('screenSize').value = v;
  }
  if (sc.zoom) { $('zoom').value = String(sc.zoom); $('zoomVal').textContent = `${sc.zoom}×`; }
  if (sc.mode) $('mode').value = sc.mode;
  if (sc.platform) $('platform').value = sc.platform;
  if (sc.language) { $('language').value = sc.language; setFont(); }
  if (sc.root) $('rootRef').value = sc.root;
  state.scenarioHost = sc.host || null;
  state.scenarioItems = sc.items || null;
  serverItemCache.clear();
  return true;
}

// start: try vanilla from the local server, then add the sample pack
(async () => {
  if (!document.body.classList.contains('stage-only')) fitStage(2);
  loadSample();
  const scenario = await applyScenario().catch((e) => { toast(t('Could not read the scenario: {msg}', { msg: e.message })); return false; });
  try {
    const r = await fetch('./serve-info', { method: 'HEAD' });
    if (r.ok) { await loadVanillaFromServer(); if (!scenario) $('rootRef').value = 'server_form.third_party_server_screen'; await loadServerPacks(); rebuild(); markReady(); return; }
  } catch { /* opened without the local server */ }
  await loadVanillaFromGitHub(scenario);
  markReady();
})();

// tells headless screenshot tools that the screen and its textures are drawn
function markReady() {
  const imgs = [...state.textureInfo.values()].filter(Boolean);
  setTimeout(() => { document.body.dataset.ready = '1'; }, imgs.length ? 1500 : 300);
}
