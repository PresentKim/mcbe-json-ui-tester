// Instantiates a control tree from the catalog: inheritance, $variables, variables/requires, ignored.
// Rules: FILE-06..19, FILE-33..38, FILE-43, CN-14..CN-25.

import { evaluate, fromJson, toJson, truthy, NULL } from './expr.js';
import { splitKey, qualify, applyModifications } from './catalog.js';
import { CONTROL_TYPES, RENDERERS } from './controls.js';
import { t } from '../i18n.js';

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

export class Scope {
  constructor(parent = null, label = '') {
    this.parent = parent;
    this.label = label;
    this.concrete = new Map();
    this.defaults = new Map();
    this.nsOf = new Map(); // namespace of the file that wrote each declaration, for a short name the value holds
  }
  declare(key, value, ns) {
    if (value === null) return; // null counts as unset (CN-15)
    if (ns) this.nsOf.set(key.replace(/\|default$/, ''), ns);
    if (key.endsWith('|default')) this.defaults.set(key.slice(0, -'|default'.length), value);
    else this.concrete.set(key, value);
  }
  // Nearest concrete value anywhere outward wins over any |default (FILE-33).
  raw(name) {
    for (let s = this; s; s = s.parent) if (s.concrete.has(name)) return { value: s.concrete.get(name), scope: s };
    for (let s = this; s; s = s.parent) if (s.defaults.has(name)) return { value: s.defaults.get(name), scope: s };
    return undefined;
  }
  // A variable spliced into an expression goes in as its text; an expression it holds is not evaluated (BND-33).
  lookup(name, depth = 0, evalExpr = true) {
    const hit = this.raw(name);
    if (!hit) return undefined;
    let v = hit.value;
    if (depth < 8 && typeof v === 'string') {
      // "$x": "$x" at a reference site passes the outer $x through (63 times in vanilla 1.26.70.3), so it reads
      // from outside the scope that declared it; with nothing outside, a |default further in still applies
      if (v === name) {
        const outer = hit.scope.parent?.lookup(name, depth + 1, evalExpr);
        if (outer !== undefined) return outer;
        for (let s = this; s; s = s.parent) if (s.defaults.has(name)) return s.defaults.get(name);
        return v;
      }
      if (/^\$[^\s()]+$/.test(v)) {
        const next = this.lookup(v, depth + 1, evalExpr);
        return next === undefined ? v : next;
      }
      if (evalExpr && v.startsWith('(') && !v.includes('#')) {
        const r = evaluate(v, { variable: (n) => (n === name ? undefined : wrap(this.lookup(n, depth + 1, false))) });
        return r.error ? v : toJson(r.value);
      }
    }
    return v;
  }
  // namespace of the file that declared name, seen from here (the same scope raw() picks)
  declaredNs(name) {
    const hit = this.raw(name);
    return hit ? hit.scope.nsOf.get(name) : undefined;
  }
}
const wrap = (x) => (x === undefined ? undefined : fromJson(x));

const namespaces = new WeakMap();
function hasNamespace(cat, ns) {
  if (!namespaces.has(cat)) namespaces.set(cat, new Set([...cat.defs.values()].map((d) => d.ns)));
  return namespaces.get(cat).has(ns);
}

export function scopeVar(scope) {
  return (n) => wrap(scope.lookup(n, 0, false));
}

// Flattens the @base chain. Derived properties replace base ones whole (FILE-37, CN-23).
export function flatten(cat, id, diag, scope, seen = new Set()) {
  const def = cat.defs.get(id);
  if (!def) return null;
  // the client stops a cycle without a log line, filling each member once (NB-217)
  if (seen.has(id)) { diag('warn', t('Inheritance cycle: {chain}. The client stops it and logs nothing [NB-217]', { chain: [...seen, id].join(' > ') }), id); return { props: {}, chain: [id], propNs: {}, pathKeys: [] }; }
  seen.add(id);
  let base = null;
  if (def.base) {
    let baseId = def.base;
    if (baseId.startsWith('$')) {
      const v = scope ? scope.lookup(baseId) : undefined;
      if (typeof v !== 'string') { diag('warn', t('@{base}: the variable base is not a string [CN-25]', { base: baseId }), id); baseId = null; }
      else baseId = qualify(v.replace(/^@/, ''), def.ns);
    }
    // vanilla 1.26.70.3 furnace_screen_pocket.json declares inventory_half_screen@furnace_pocket.inventory_half_screen,
    // and the client still shows that screen with the definition's own properties: a base that names the definition
    // itself reads as no base. Not yet measured in isolation; a longer cycle stays an error.
    if (baseId === id) { diag('info', t('{id} inherits itself; the client shows it as if it had no base', { id }), id); baseId = null; }
    if (baseId) {
      base = flatten(cat, baseId, diag, scope, seen);
      // a definition's own base that is missing: the client merges nothing and logs nothing (NB-217)
      if (!base) diag('warn', t("{id} is based on '{base}', which does not exist. The client logs nothing and uses only this definition's own properties [NB-217]", { id, base: baseId }), id);
    }
  }
  const props = { ...(base ? base.props : {}) };
  const propNs = { ...(base ? base.propNs : {}) };
  for (const [k, v] of Object.entries(def.props)) {
    if (v === null) { delete props[k]; continue; } // null in a named definition hides the base value (CN-24)
    props[k] = v;
    propNs[k] = def.ns;
  }
  const pathKeys = [...(base ? base.pathKeys : []), ...(def.pathKeys || [])];
  return { props, chain: [id, ...(base ? base.chain : [])], propNs, ns: def.ns, pathKeys };
}

export function substitute(value, scope, ctx) {
  if (typeof value === 'string') {
    if (/^\$[^\s()]+$/.test(value)) {
      const v = scope.lookup(value);
      if (v === undefined) {
        ctx.unresolved.add(value);
        return value;
      }
      return v;
    }
    if (value.startsWith('(')) {
      // a variable holding '#name' turns the expression into a binding expression: inline it (CN-17)
      const names = value.match(/\$[^\s()'"*+\-/<=>]+/g) || [];
      const vals = names.map((n) => scope.lookup(n, 0, false));
      if (!value.includes('#') && vals.some((v) => typeof v === 'string' && v.startsWith('#'))) {
        let out = value;
        names.forEach((n, i) => {
          const v = vals[i];
          if (v === undefined) return;
          const q = typeof v === 'string' && v.includes("'") ? '"' : "'";
          const text = typeof v === 'string' ? (v.startsWith('#') ? v : `${q}${v}${q}`) : String(v);
          out = out.split(n).join(text);
        });
        return out;
      }
      const r = evaluate(value, { variable: scopeVar(scope) });
      if (!r.constant) return value;
      if (r.error) { ctx.diag('warn', t('Variable expression failed: {value}', { value })); return value; }
      const result = toJson(r.value);
      if (result === null) return value;
      return typeof result === 'string' && result.startsWith('(') && result !== value ? substitute(result, scope, ctx) : result;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((x) => substitute(x, scope, ctx));
  if (isObj(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = substitute(v, scope, ctx);
    return out;
  }
  return value;
}

function forceEvaluate(raw, scope, { nullAsText = false } = {}) {
  let v = raw, note = null;
  for (let depth = 0; depth < 8 && typeof v === 'string'; depth++) {
    if (v.startsWith('$') && !v.includes(' ')) {
      const found = scope.lookup(v);
      if (found === undefined) { note = t('unset {v} stays as text [FILE-35]', { v }); break; }
      v = found;
    } else if (v.startsWith('(')) {
      const r = evaluate(v, { variable: scopeVar(scope) });
      if (r.error) return { value: NULL, note, error: t('Expression failed: {v}', { v }) };
      // a null result leaves the written string in place, so requires reads "($missing)" as a non-empty string
      // and applies the block (FILE-51, NB-728/NB-732 on Windows 1.26.70.3)
      if (nullAsText && r.value.k === 'null') return { value: fromJson(v), note, nullText: v };
      if (r.value.k !== 'str' || !r.value.v.startsWith('(')) return { value: r.value, note };
      v = r.value.v;
    } else break;
  }
  return { value: fromJson(v ?? null), note };
}

// The client turns only a boolean or a whole number into ignored, and logs nothing for anything else (NB-260); the
// tester still points it out, in its own words.
const INVALID_IGNORED = () => t('ignored is not a boolean or a whole number, so the client reads it as false and logs nothing [NB-260]');

function evalGate(expr, scope) {
  const { value: v, note, error } = forceEvaluate(expr, scope);
  if (error) return { value: false, note, error };
  if (v.k === 'bool') return { value: v.v, note };
  if (v.k === 'int') return { value: v.v !== 0, note };
  if (v.k === 'null' || (v.k === 'str' && v.v.length > 1 && v.v.startsWith('#'))) return { value: false, note };
  return { value: false, note, error: INVALID_IGNORED(), lint: true };
}

function valueSeenFromParent(value, parentScope) {
  if (typeof value !== 'string' || !parentScope) return value;
  if (/^\$[^\s()]+$/.test(value)) return parentScope.lookup(value) ?? value;
  if (!value.startsWith('(')) return value;
  const r = evaluate(value, { variable: scopeVar(parentScope) });
  return r.error || !r.constant || r.value.k === 'null' ? value : toJson(r.value);
}

let nextId = 1;

// Builds a node. ref: 'ns.name' | '$var' | null (inline); inline: properties at the reference site.
export function instantiate(cat, ref, name, inline, parentScope, parent, env, pending = []) {
  const diag = (level, msg) => env.diags.push({ level, msg, where: pathOf(parent) + '/' + name });
  // reference-site $ values belong to this control's frame (CN-14)
  const frame = new Scope(parentScope, name);
  for (const [k, v] of Object.entries(inline || {})) if (k.startsWith('$')) frame.declare(k, v, env.ns);

  let flat = { props: {}, chain: [], propNs: {}, ns: env.ns, pathKeys: [] };
  if (ref) {
    let id = ref;
    if (id.startsWith('$')) {
      const v = frame.lookup(id);
      if (typeof v !== 'string') { diag('error', `UI control reference not found: '${ref}'`); id = null; }
      else id = qualify(v.replace(/^@/, ''), env.ns);
    }
    if (id) {
      const f = flatten(cat, id, (lv, m, w) => env.diags.push({ level: lv, msg: m, where: w }), frame);
      // the client names only the definition, not its namespace, and says nothing when the namespace itself is
      // missing; either way the control is made from its own properties (NB-206, NB-207)
      if (!f) {
        const dot = id.indexOf('.');
        const ns = dot < 0 ? '' : id.slice(0, dot), bare = dot < 0 ? id : id.slice(dot + 1);
        if (hasNamespace(cat, ns)) diag('error', `UI control reference not found: '${bare}'`);
        else diag('warn', t("UI control reference '{id}': no file has the namespace '{ns}', so the client logs nothing and makes this control from its own properties [NB-206]", { id, ns }));
      }
      else flat = f;
    }
  }
  const props = { ...flat.props };
  for (const [k, v] of Object.entries(inline || {})) {
    if (v === null) continue; // inline null keeps the base value (CN-24)
    props[k] = v;
  }
  for (const p of pending) if (p.path.length === 0) {
    // a path key reaching into an inherited subtree; its modifications act on this control's arrays
    const own = { ...p.body };
    const mods = own.modifications;
    delete own.modifications;
    Object.assign(props, own);
    if (mods !== undefined) {
      const target = { ...props };
      for (const k of ['controls', 'bindings', 'button_mappings', 'anims']) if (Array.isArray(target[k])) target[k] = [...target[k]];
      applyModifications({ id: p.key || name, props: target, base: flat.chain[0] || null }, mods, p.where, (lv, m) => diag(lv, m));
      Object.assign(props, target);
    }
  }

  const node = {
    uid: nextId++, name, parent, defId: flat.chain[0] || null, chain: flat.chain,
    ns: flat.ns || env.ns, children: [], diags: [], raw: props,
  };
  node.diags = [];
  const ndiag = (level, msg) => { node.diags.push({ level, msg }); diag(level, msg); };

  // ignored is evaluated in the parent scope, before this control's own $ and variables (FILE-34, FILE-43)
  if (props.ignored !== undefined) {
    const g = evalGate(props.ignored, parentScope);
    if (g.error) ndiag(g.lint ? 'warn' : 'error', g.error);
    if (g.note) node.diags.push({ level: 'info', msg: g.note });
    if (g.value) { node.ignored = true; node.type = props.type || null; return node; }
    // a gate that only this control declares is invisible to its own ignored
    if (typeof props.ignored === 'string') {
      const m = props.ignored.match(/\$[\w.|]+/g) || [];
      for (const v of m) if (Object.keys(props).includes(v) || Object.keys(props).includes(v + '|default')) {
        node.diags.push({ level: 'warn', msg: t('This control declares {v}, which its ignored reads, but its own declaration does not reach its own ignored [FILE-34]', { v }) });
      }
    }
  }

  for (const [k, v] of Object.entries(props)) if (k.startsWith('$')) frame.declare(k, valueSeenFromParent(v, parentScope), inline && k in inline ? env.ns : flat.propNs?.[k] || flat.ns);
  // Which definition wrote a property: a vanilla screen leaves the variables that its screen controller sets unset in
  // its JSON, so only a variable that a pack's own property names gets the client's warning below
  node.vanillaDef = flat.chain[0] ? !!cat.defs.get(flat.chain[0])?.vanilla : !!parent?.vanillaDef;
  const fromVanilla = (k) => {
    if (inline && k in inline) return !!parent?.vanillaDef;
    for (const id of flat.chain) { const d = cat.defs.get(id); if (d && k in (d.props || {})) return !!d.vanilla; }
    return node.vanillaDef; // from a path key or a modification: count it as the definition's own
  };
  // variables: object or array of objects, a block applies when `requires` holds (FILE-13, CN-18)
  let vars = props.variables;
  if (typeof vars === 'string') vars = frame.lookup(vars);
  const blocks = Array.isArray(vars) ? vars : isObj(vars) ? [vars] : [];
  node.appliedVariables = [];
  for (const b of blocks) {
    if (!isObj(b)) continue;
    // a vanilla requires reads variables that the screen sets at run time, which the tester may lack, so only a
    // pack's own requires takes the client's null-as-text reading
    const req = forceEvaluate(b.requires ?? null, frame, { nullAsText: !fromVanilla('variables') });
    if (req.nullText) ndiag('warn', t('requires {v} evaluates to null, so the client keeps the written text and applies this block. Give the variable a default ($x|default) or compare it, as in ($x = true) [FILE-51]', { v: req.nullText }));
    if (req.note) ndiag('warn', t('requires: {note}. On Windows 1.26.65 a server form window written like this logged over 340,000 "Expected variable not found" warnings and froze the game (measured)', { note: req.note }));
    if (req.error || !truthy(req.value)) continue;
    node.appliedVariables.push(b.requires ?? '(always)');
    for (const [k, v] of Object.entries(b)) if (k.startsWith('$')) frame.declare(k, v);
  }
  node.scope = frame;

  const sctx = { unresolved: new Set(), diag: ndiag };
  const resolved = {};
  const packUnset = new Set();
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('$') || k === 'variables' || k === 'ignored') continue;
    if (k === 'controls') continue;
    const before = sctx.unresolved.size, seen = new Set(sctx.unresolved);
    resolved[k] = k === 'modifications' ? v : substitute(v, frame, sctx);
    // whole-value $ substitution works in bindings (BND-12); $ inside expressions with a #property is substituted at bind time (BND-33)
    if (k === 'bindings' && Array.isArray(resolved.bindings)) resolved.bindings = resolved.bindings.map((b) => (isObj(b) ? substitute(b, frame, sctx) : b));
    if (sctx.unresolved.size > before && !fromVanilla(k)) for (const x of sctx.unresolved) if (!seen.has(x)) packUnset.add(x);
  }
  node.props = resolved;
  node.type = resolved.type ?? null;
  if (!CONTROL_TYPES.includes(node.type)) {
    ndiag('error', node.type ? `Type '${node.type}' not recognized for control: ${name}` : `Type not specified (or @-base not found) for control: ${name}`);
    node.ignored = true;
    return node;
  }
  if (node.type === 'custom' && !RENDERERS.includes(resolved.renderer)) ndiag('error', `Unrecognized renderer: '${resolved.renderer ?? ''}'`);

  // children
  let controls = props.controls;
  if (typeof controls === 'string') controls = frame.lookup(controls);
  const childNs = (flat.propNs && flat.propNs.controls) || node.ns;
  const childPending = [...pending.filter((p) => p.path.length > 0), ...(flat.pathKeys || [])];
  if (Array.isArray(controls)) {
    for (const el of controls) {
      if (!isObj(el)) continue;
      let [key] = Object.keys(el);
      if (!key) continue;
      let body = el[key];
      if (key.startsWith('$') && !key.includes('@')) {
        // the whole key is a variable holding "name@ns.def" (CN-22)
        const v = frame.lookup(key);
        if (typeof v !== 'string') { ndiag('warn', t('The variable in child key {key} is not defined', { key })); continue; }
        key = v;
      }
      let { name: cname, base } = splitKey(key);
      let realName = base === null && cname.includes('.') ? cname.slice(cname.indexOf('.') + 1) : cname;
      if (realName.startsWith('$')) realName = String(frame.lookup(realName) ?? realName);
      let baseNs = childNs;
      if (base && base.startsWith('$')) {
        const v = frame.lookup(base);
        // the client still makes the child from its own properties, so one without a type logs a second line and is
        // not drawn (golden unset-variable-base, 1.26.70.3)
        if (typeof v !== 'string') {
          ndiag('error', `UI control reference not found: '${base}'`);
          node.children.push(instantiate(cat, null, realName, isObj(body) ? body : {}, frame, node, { ...env, ns: childNs }, []));
          continue;
        }
        // a short name held in a variable is found in the namespace of the file that set the variable when the
        // control's own namespace lacks it: emote_wheel_screen (persona_emote) sets $screen_bg_content to
        // "emote_wheel_touch_zone" for common.base_screen's "bg_no_safezone_screen_panel@$screen_bg_content"
        const vns = frame.declaredNs(base);
        base = v.replace(/^@/, '');
        if (vns && !base.includes('.') && !cat.defs.has(qualify(base, childNs)) && cat.defs.has(qualify(base, vns))) baseNs = vns;
      }
      const pend = childPending.filter((p) => p.path[0] === realName).map((p) => ({ ...p, path: p.path.slice(1) }));
      const child = instantiate(cat, base ? qualify(base, baseNs) : null, realName, isObj(body) ? body : {}, frame, node, { ...env, ns: childNs }, pend);
      node.children.push(child);
    }
  }
  for (const p of pending) if (p.path.length > 0 && !node.children.some((c) => c.name === p.path[0])) {
    ndiag('warn', t("The path key target '{path}' does not exist [FILE-27]", { path: p.path.join('/') }));
  }
  // a property whose whole value is a variable that no scope holds: the client's property read logs this warning and
  // keeps the text (NB-230; golden unset-binding-type)
  for (const v of packUnset) ndiag('warn', `Expected variable not found in ancestor tree: '${v}'`);
  const vanillaUnset = [...sctx.unresolved].filter((v) => !packUnset.has(v));
  if (vanillaUnset.length) node.diags.push({ level: 'info', msg: t('Unresolved variables: {list}', { list: vanillaUnset.join(', ') }) });
  return node;
}

export function pathOf(node) {
  const parts = [];
  for (let n = node; n; n = n.parent) parts.unshift(n.name);
  return parts.join('/');
}

export function buildTree(cat, rootRef, env = {}) {
  const diags = [];
  const root = new Scope(null, 'global');
  for (const [k, v] of Object.entries(cat.globals)) root.declare(k, v);
  for (const [k, v] of Object.entries(env.platform || {})) root.declare(k, v);
  const hostScope = new Scope(root, 'host');
  for (const [k, v] of Object.entries(env.hostVars || {})) hostScope.declare(k, v);
  const [ns] = rootRef.split('.');
  const tree = instantiate(cat, rootRef, rootRef.split('.').slice(1).join('.'), {}, hostScope, null, { diags, ns });
  return { tree, diags, rootScope: hostScope };
}
