// Loads UI files from packs and builds the definition catalog.
// Order and merge rules: CN-03..CN-13, FILE-20..22, MOD-01..05, MOD-17..19, MOD-23..25.

import { parseJsonc } from './jsonc.js';
import { t } from '../i18n.js';

export const MOD_OPS = ['insert_back', 'insert_front', 'insert_after', 'insert_before', 'move_back', 'move_front', 'move_after', 'move_before', 'swap', 'remove', 'replace'];

export function splitKey(key) {
  const at = key.indexOf('@');
  if (at < 0) return { name: key, base: null };
  return { name: key.slice(0, at), base: key.slice(at + 1) };
}

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function deepMerge(into, from) {
  for (const [k, v] of Object.entries(from)) {
    if (isObj(v) && isObj(into[k])) deepMerge(into[k], v);
    else into[k] = clone(v);
  }
  return into;
}

// packs: [{ name, files: { 'ui/x.json': text, ... }, vanilla?: boolean }] in pack order (vanilla first)
export function buildCatalog(packs, opts = {}) {
  const diags = [];
  const diag = (level, msg, where) => diags.push({ level, msg, where });
  const defs = new Map(); // 'ns.name' -> def
  const globals = {};
  const pathNamespace = new Map();

  // File paths match without case, as on the Windows file system: vanilla 1.26.70.3 lists ui/persona_sdl.json for
  // the file persona_SDL.json, and the client loads it (the store screens use persona_sdl definitions).
  const lowerFiles = new Map(packs.map((p) => [p, new Map(Object.keys(p.files).map((f) => [f.toLowerCase(), f]))]));
  const fileText = (p, f) => p.files[f] ?? p.files[lowerFiles.get(p).get(f.toLowerCase())];
  // _ui_defs from every pack, sorted and de-duplicated (CN-03)
  const paths = new Set();
  const listed = new Set();
  for (const p of packs) {
    const t = fileText(p, 'ui/_ui_defs.json');
    if (!t) continue;
    const r = parseJsonc(t);
    if (r.error) diag('error', `_ui_defs.json: ${r.error}`, `${p.name}:ui/_ui_defs.json`);
    for (const f of r.value.ui_defs || []) if (typeof f === 'string' && !listed.has(f.toLowerCase())) { listed.add(f.toLowerCase()); paths.add(f); }
  }
  for (const p of packs) {
    const t = fileText(p, 'ui/_global_variables.json');
    if (!t) continue;
    const r = parseJsonc(t);
    if (r.error) diag('error', `JSON UI parse failure: ${r.error}`, `${p.name}:ui/_global_variables.json`);
    deepMerge(globals, r.value);
  }
  for (const p of packs) for (const f of Object.keys(p.files)) {
    if (/^ui\/.+/.test(f) && !listed.has(f.toLowerCase()) && !f.endsWith('_ui_defs.json') && !f.endsWith('_global_variables.json') && /\.(json|r4ui|uidx)$/i.test(f)) {
      diag(p.vanilla ? 'info' : 'warn', t('{f}: not listed in _ui_defs.json, so it is not loaded [FILE-01]', { f }), p.name);
    }
  }

  const sorted = [...paths].sort();
  for (const path of sorted) {
    let firstFailed = false;
    let seenOnce = false;
    for (const pack of packs) {
      const text = fileText(pack, path);
      if (text === undefined) continue;
      const where = `${pack.name}:${path}`;
      const r = parseJsonc(text);
      if (r.error) {
        diag('error', t('JSON UI parse failure: {error}. Only the part before the error is loaded [FILE-30]', { error: r.error }), where);
        if (!seenOnce) firstFailed = true;
      } else if (firstFailed) {
        diag('warn', t('The first file at this path failed, so this override is not taken [CN-02]'), where);
        continue;
      }
      const doc = r.value;
      let ns = doc.namespace || pathNamespace.get(path);
      if (!ns) {
        // a file without a namespace puts its definitions in _root, with no log line (NB-202)
        ns = '_root';
        diag('warn', t('No namespace: the client puts these definitions in the namespace _root and logs nothing [NB-202]'), where);
      }
      if (!pathNamespace.has(path)) pathNamespace.set(path, ns);
      const samePathRedef = seenOnce;
      seenOnce = true;
      const restore = samePathRedef ? snapshot(defs, ns) : null;
      let packErrors = 0;
      diag.packError = () => { packErrors++; };
      for (const [key, body] of Object.entries(doc)) {
        if (key === 'namespace') continue;
        if (!isObj(body)) { diag('warn', t('{key}: the definition is not an object', { key }), where); continue; }
        if (key.includes('/')) { applyPathKey(defs, ns, key, body, where, diag); continue; }
        let { name, base } = splitKey(key);
        let defNs = ns;
        if (!base && name.includes('.')) {
          // a dotted key without @ reads as namespace.name (FILE-32)
          const dot = name.indexOf('.');
          defNs = name.slice(0, dot) || ns;
          name = name.slice(dot + 1);
          diag('warn', t("{key}: a dot in a key without '@' is read as a namespace separator [FILE-32]", { key }), where);
        }
        const id = `${defNs}.${name}`;
        const existing = defs.get(id);
        const own = clone(body);
        const mods = own.modifications;
        delete own.modifications;
        if (!existing) {
          if (mods && !samePathRedef) {
            diag('error', t('{id}: Unknown property [modifications]. modifications only work in a file at the same path as the vanilla file [MOD-02]', { id }), where);
          }
          if (!base && !own.type) {
            // may be completed by a later same-path redefinition; checked in resolve
          }
          defs.set(id, { id, key, ns: defNs, name, base: base ? qualify(base, defNs) : null, props: own, path, pack: pack.name, vanilla: !!pack.vanilla, history: [where] });
          if (mods && (samePathRedef || !opts.measured)) applyModifications(defs.get(id), mods, where, diag, opts);
          continue;
        }
        if (existing.path !== path) {
          if (opts.measured && existing.vanilla) {
            diag('warn', t('{id}: a vanilla redeclaration in a file at another path is ignored [FILE-22, MOD-02]', { id }), where);
            continue;
          }
          if (opts.measured) {
            diag('warn', t('{id}: redefined at another path, replacing the original definition [MOD-02]', { id }), where);
            defs.set(id, { id, key, ns: defNs, name, base: base ? qualify(base, defNs) : null, props: own, path, pack: pack.name, vanilla: false, history: [...existing.history, where] });
            if (mods) diag('error', `${id}: Unknown property [modifications] [MOD-02]`, where);
            continue;
          }
        }
        // same-path redefinition: merge property by property (FILE-21, CN-05/06)
        const qBase = base ? qualify(base, defNs) : null;
        if (qBase && qBase !== existing.base) {
          if (opts.measured && compareBytes(key, existing.key) < 0) {
            diag('warn', t("{id}: redeclared with another @base, but the key '{key}' sorts before '{existing}', so this declaration is ignored [MOD-19, NB-889]", { id, key, existing: existing.key }), where);
            continue;
          }
          diag('info', t('{id}: redeclared with another @base, dropping the existing definition [MOD-19]', { id }), where);
          existing.props = own;
          existing.base = qBase;
          existing.key = key;
        } else {
          deepMerge(existing.props, own);
        }
        existing.history.push(where);
        existing.pack = pack.name;
        existing.vanilla = existing.vanilla && !!pack.vanilla;
        if (mods) applyModifications(existing, mods, where, diag, opts);
      }
      if (opts.measured && restore && packErrors) {
        restore();
        diag('error', t('The client drops this whole file because one of its modifications has a pack error [NB-888]'), where);
      }
    }
  }
  for (const { def, arrayName, where } of diag.pending || []) {
    for (let id = def.base, guard = 0; id && guard < 32; guard++) {
      const b = defs.get(id);
      if (!b) break;
      if (Array.isArray(b.props[arrayName]) && b.props[arrayName].length) {
        diag('warn', t("{id}: inserting into the inherited '{array}' ({base}) hides the inherited content [MOD-04]", { id: def.id, array: arrayName, base: b.id }), where);
        break;
      }
      id = b.base && !b.base.startsWith('$') ? b.base : null;
    }
  }
  return { defs, globals, diags, paths: sorted };
}

function snapshot(defs, ns) {
  const before = new Map([...defs].map(([id, def]) => [id, def.ns === ns ? clone(def) : def]));
  return () => {
    defs.clear();
    for (const [id, def] of before) defs.set(id, def);
  };
}

function compareBytes(a, b) {
  const [x, y] = [a, b].map((s) => new TextEncoder().encode(s));
  for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

export function qualify(ref, ns) {
  if (ref.startsWith('$')) return ref;
  if (ref.startsWith('.')) return ns + ref; // "@.name" means the same file's namespace
  return ref.includes('.') ? ref : `${ns}.${ref}`;
}

function controlName(el) {
  if (!isObj(el)) return null;
  const k = Object.keys(el)[0];
  return k ? splitKey(k).name : null;
}

function selectIndex(arr, original, sel, isControls) {
  // only elements present before this modifications block can be selected (MOD-17, CN-12)
  for (let i = 0; i < arr.length; i++) {
    if (!original.has(arr[i])) continue;
    if (sel.control_name !== undefined && isControls) {
      if (controlName(arr[i]) === sel.control_name) return i;
      continue;
    }
    if (isObj(sel.where)) {
      const entries = Object.entries(sel.where);
      if (entries.length === 0) return -1;
      if (isObj(arr[i]) && entries.some(([k, v]) => JSON.stringify(arr[i][k]) === JSON.stringify(v))) return i;
      continue;
    }
    if (sel.control_name === undefined && sel.where === undefined) return i;
  }
  return -1;
}

export function applyModifications(def, mods, where, diag, opts = {}) {
  if (!Array.isArray(mods)) { diag('error', t('{id}: modifications must be an array', { id: def.id }), where); return; }
  const props = def.props;
  const originals = new Map();
  const packError = (msg) => { diag.packError?.(); diag('error', msg, where); };
  for (const m of mods) {
    if (!isObj(m)) continue;
    let arrayName = m.array_name;
    if (!arrayName && typeof m.control_name === 'string') arrayName = 'controls'; // NB-03
    if (!arrayName) { packError(t('{id}: no array_name', { id: def.id })); continue; }
    const op = m.operation;
    if (!MOD_OPS.includes(op)) { packError(t("{id}: unknown operation '{op}' (the engine has 11 operations) [MOD-23]", { id: def.id, op })); continue; }
    if (arrayName === 'variables') {
      diag('warn', t('{id}: modifications on variables were ignored in game [MOD-03, C-64]', { id: def.id }), where);
      if (opts.measured) continue;
    }
    if (!Array.isArray(props[arrayName])) {
      if (props[arrayName] !== undefined && !Array.isArray(props[arrayName])) { diag('error', t('{id}.{array}: not an array', { id: def.id, array: arrayName }), where); continue; }
      // the definition does not declare the array itself: a new array masks the inherited one (MOD-04).
      // Whether the base really has that array is checked once every file is loaded.
      if (def.base) (diag.pending ||= []).push({ def, arrayName, where });
      props[arrayName] = [];
    }
    const arr = props[arrayName];
    if (!originals.has(arrayName)) originals.set(arrayName, new Set(arr));
    const original = originals.get(arrayName);
    const isControls = arrayName === 'controls';
    const values = m.value == null ? null : Array.isArray(m.value) ? clone(m.value) : [clone(m.value)];
    const byName = m.control_name !== undefined && isControls;
    if (m.control_name === undefined && m.where === undefined && op !== 'insert_back' && op !== 'insert_front') {
      packError(t('{id}: {op} has neither control_name nor where. The client reports a pack error (missingCondition) and does not apply this file [MOD-18]', { id: def.id, op }));
      continue;
    }
    // a string, number or boolean where is not compared: the client takes the first element of the original
    // array, wherever it is now (MOD-18, NB-885)
    const scalarWhere = !byName && m.where != null && typeof m.where !== 'object';
    if (scalarWhere) diag('warn', t('{id}: where is not an object, so the client does not compare it and picks the first element of the original array [MOD-18]', { id: def.id }), where);
    const idx = () => (scalarWhere ? arr.indexOf([...original][0]) : selectIndex(arr, original, { control_name: m.control_name, where: m.where }, isControls));
    const targetSel = typeof m.target_control === 'string' ? { control_name: m.target_control } : isObj(m.target) ? { where: m.target } : null; // MOD-24
    const tIdx = () => (targetSel ? selectIndex(arr, original, targetSel, isControls) : -1);
    const miss = () => byName ? packError(t("{id}: {op} cannot find the control '{target}' [NB-883]", { id: def.id, op, target: m.control_name })) : diag('warn', t('{id}: {op} target ({target}) not found', { id: def.id, op, target: m.control_name ?? JSON.stringify(m.where) }), where);
    switch (op) {
      case 'insert_back': if (values) arr.push(...values); break;
      case 'insert_front': if (values) arr.unshift(...values); break;
      case 'insert_after': case 'insert_before': {
        // insert_after on a first element that an earlier operation removed lands at the front (MOD-18, measured)
        const i = idx(); if (i < 0 && !(scalarWhere && op === 'insert_after')) { miss(); break; }
        if (values) arr.splice(op === 'insert_after' ? i + 1 : i, 0, ...values); break;
      }
      case 'remove': {
        const i = idx(); if (i < 0) { miss(); break; }
        arr.splice(i, 1);
        if (isControls && def.base && !def.vanilla) diag('warn', t('{id}: control remove. If the child is inherited, the game drops every modification in this file [MOD-05]', { id: def.id }), where);
        break;
      }
      case 'replace': {
        const i = idx(); if (i < 0) { miss(); break; }
        if (values) arr.splice(i, 1, ...values); break;
      }
      case 'move_back': case 'move_front': {
        const i = idx(); if (i < 0) { miss(); break; }
        const [el] = arr.splice(i, 1);
        op === 'move_back' ? arr.push(el) : arr.unshift(el); break;
      }
      case 'move_after': case 'move_before': {
        const i = idx(); if (i < 0) { miss(); break; }
        const el = arr[i];
        const j0 = tIdx(); if (j0 < 0 || j0 === i) break;
        arr.splice(i, 1);
        const j = arr.indexOf(arr[j0 > i ? j0 - 1 : j0]);
        arr.splice(op === 'move_after' ? j + 1 : j, 0, el); break;
      }
      case 'swap': {
        const i = idx(), j = tIdx(); if (i < 0 || j < 0) { miss(); break; }
        [arr[i], arr[j]] = [arr[j], arr[i]]; break;
      }
    }
    if (arr.length === 0) props[arrayName] = null;
  }
}

// "a/b/c": { … } merges into a nested inline control of definition `a` (FILE-20, CN-08).
function applyPathKey(defs, ns, key, body, where, diag) {
  const parts = key.split('/');
  const def = defs.get(`${ns}.${parts[0]}`);
  if (!def) { diag('warn', t('{key}: the path key has no starting definition [FILE-27]', { key }), where); return; }
  let node = def.props;
  let hitKey = null;
  for (const seg of parts.slice(1)) {
    const kids = Array.isArray(node.controls) ? node.controls : [];
    const hit = kids.find((el) => controlName(el) === seg);
    if (!hit) {
      def.pathKeys = def.pathKeys || [];
      def.pathKeys.push({ path: parts.slice(1), body: clone(body), where, key });
      return; // may live in an inherited subtree; applied at resolve time
    }
    node = hit[Object.keys(hit)[0]];
    hitKey = Object.keys(hit)[0];
  }
  mergeWithModifications(node, body, { id: key, base: hitKey ? splitKey(hitKey).base : def.base, ns, where, diag });
}

// Merges a path key body into the control it names. Its "modifications" run against that control's own
// arrays, as they do on a definition: a path key is how a pack inserts into a nested vanilla control (MOD-02, FILE-20).
export function mergeWithModifications(node, body, { id, base, ns, where, diag, opts }) {
  const own = clone(body);
  const mods = own.modifications;
  delete own.modifications;
  deepMerge(node, own);
  if (mods !== undefined) applyModifications({ id, props: node, base: base ? qualify(base, ns) : null }, mods, where, diag, opts);
}
