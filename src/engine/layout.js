// Layout: sizes, anchors, stack panels, grids, layers, clipping.
// Rules: LAY-03..LAY-43, CN-47..CN-50. Text width is approximated with the default font metrics
// (6 px per ASCII glyph, 9 px per wide glyph, 10 px line) unless a measure function is given.

import { parseSize, resolveTerms, usesChildren, usesSiblings } from './size.js';
import { layoutText } from './font.js';
import { isAnimRef } from './anim.js';
import { bool, int } from './expr.js';
import { t } from '../i18n.js';
import { jsonBool, jsonInt } from './controls.js';

const FONT_SCALE = { small: 0.5, normal: 1, large: 2, extra_large: 4 };

// Approximate font used until the real metrics (font.js) are loaded: 6 px per ASCII glyph,
// 9 px per wide glyph, 4 px space, 10 px line.
export function defaultMeasure(text, scale = 1, maxWidth = Infinity, opts = {}) {
  return layoutText(String(text ?? ''), scale, maxWidth, (ch) => (ch === ' ' ? 4 : ch.codePointAt(0) > 0x2e80 ? 9 : 6), opts);
}

const linePaddingOf = (p) => (typeof p.line_padding === 'number' ? p.line_padding : 0);
const textWidthLimit = (w) => Math.trunc(w + 1e-6);

const ANCHORS = ['top_left', 'top_middle', 'top_right', 'left_middle', 'center', 'right_middle', 'bottom_left', 'bottom_middle', 'bottom_right'];
const anchorFactor = (a) => {
  const i = ANCHORS.indexOf(a);
  return i < 0 ? [0.5, 0.5] : [(i % 3) / 2, Math.floor(i / 3) / 2];
};

const sizePair = (v) => (Array.isArray(v) ? [v[0], v[1]] : ['default', 'default']);
const sizeProp = (n) => n.anim?.size ?? n.props.size;
const usesSelf = (spec, unit) => spec.kind === 'terms' && spec.terms.some((t) => t.unit === unit);
const SIZE_MIN = -32768, SIZE_MAX = 32767;

// The controls a label tells about its ellipsis: its siblings with notify_ellipses_sibling, any control otherwise (NB-538).
function ellipsisTargets(label, root) {
  const names = label.props.notify_on_ellipses;
  if (!Array.isArray(names) || !names.length) return [];
  const found = [];
  const visit = (nodes, deep) => { for (const n of nodes) { if (names.includes(n.name)) found.push(n); if (deep) visit(n.children, deep); } };
  if (jsonBool(label.props.notify_ellipses_sibling, false)) visit(label.parent?.children ?? [], false);
  else visit([root], true);
  return found;
}

export function layoutTree(root, screen, opts = {}) {
  const measure = opts.measure || defaultMeasure;
  const out = [];
  const place = (node, rect, layer, clip) => {
    node.rect = rect;
    node.layerAbs = layer;
    node.clip = clip;
    out.push(node);
  };

  function isStack(n) { return n.props.type === 'stack_panel'; }
  function axisIndex(n) { return (n.props.orientation ?? 'vertical') === 'horizontal' ? 0 : 1; }

  // Measures a node's own size given the parent's size; children sizes are filled in by layoutChildren.
  function sizeOf(node, pw, ph, siblingMax) {
    const p = node.props;
    const eff = node.eff || {};
    const [sx, sy] = sizePair(sizeProp(node));
    const specs = [parseSize(sx), parseSize(sy)];
    const res = [0, 0];
    const label = p.type === 'label';
    const scale = (FONT_SCALE[p.font_size] ?? 1) * (typeof p.font_scale_factor === 'number' && p.font_scale_factor > 0 ? p.font_scale_factor : 1);
    let text = null;
    if (label) text = measure(eff.text ?? '', scale, Infinity, { linePadding: linePaddingOf(p), font: eff.fontType });
    const order = usesSelf(specs[0], '%y') && !usesSelf(specs[1], '%x') ? [1, 0] : [0, 1];
    for (const ax of order) {
      const spec = specs[ax];
      const parent = ax === 0 ? pw : ph;
      if (spec.kind === 'fill') { res[ax] = 0; continue; } // resolved by a stack parent
      if (spec.kind === 'default') {
        if (label) res[ax] = ax === 0 ? text.w : text.h;
        else if (isStack(node) && axisIndex(node) === ax) res[ax] = NaN; // 100%c, after children
        else if (p.type === 'grid') res[ax] = NaN;
        else res[ax] = parent;
        continue;
      }
      res[ax] = resolveTerms(spec, { parent, childSum: 0, childMax: 0, siblingMax: siblingMax?.[ax] ?? 0, selfW: res[0], selfH: res[1] });
    }
    // bound sizes: relative multiplier of the parent, or pixels with _absolute (LAY-10, CN-39)
    const boundAxes = [0, 1].map((ax) => ['', '_absolute'].some((suffix) => eff[`#size_binding_${'xy'[ax]}${suffix}`] !== undefined));
    for (const ax of [0, 1]) if (boundAxes[1 - ax] && !boundAxes[ax] && specs[ax].kind === 'terms' && specs[ax].terms.length > 1) {
      specs[ax] = { kind: 'terms', terms: specs[ax].terms.slice(0, 1) };
      res[ax] = resolveTerms(specs[ax], { parent: ax === 0 ? pw : ph, childSum: 0, childMax: 0, siblingMax: siblingMax?.[ax] ?? 0, selfW: res[0], selfH: res[1] });
    }
    if (eff['#size_binding_x'] !== undefined) res[0] = eff['#size_binding_x'] * pw;
    if (eff['#size_binding_y'] !== undefined) res[1] = eff['#size_binding_y'] * ph;
    if (eff['#size_binding_x_absolute'] !== undefined) res[0] = eff['#size_binding_x_absolute'];
    if (eff['#size_binding_y_absolute'] !== undefined) res[1] = eff['#size_binding_y_absolute'];
    if (label && specs[0].kind !== 'default' && specs[1].kind === 'default') res[1] = measure(eff.text ?? '', scale, textWidthLimit(res[0]), { linePadding: linePaddingOf(p), font: eff.fontType }).h;
    if (p.type === 'image' && flagOn(p.default_size_scales_to_ratio)) {
      const tex = opts.textureSize?.(eff.texture);
      const dflt = specs.map((s) => s.kind === 'default');
      if (tex && tex[0] > 0 && tex[1] > 0) {
        if (dflt[0] && dflt[1]) [res[0], res[1]] = tex;
        else if (dflt[0]) res[0] = res[1] * tex[0] / tex[1];
        else if (dflt[1]) res[1] = res[0] * tex[1] / tex[0];
      }
    }
    return { res, specs };
  }

  function clamp(node, v, ax, env) {
    const p = node.props;
    const lim = (x, dflt) => {
      const s = parseSize(sizePair(x)[ax]);
      if (s.kind !== 'terms' || s.terms.length === 0) return dflt;
      return resolveTerms(s, env);
    };
    const mn = lim(p.min_size, SIZE_MIN), mx = lim(p.max_size, SIZE_MAX);
    const out = v > mx ? mx : Math.max(v, mn);
    return Number.isFinite(out) ? out : 0;
  }

  // Lays out node inside a parent of size (pw, ph); returns [w, h].
  const cache = new Map();
  function measureNode(node, pw, ph, siblingMax, forced, inherited) {
    const key = `${node.uid}:${pw}:${ph}:${siblingMax?.[0] ?? 0}:${siblingMax?.[1] ?? 0}:${forced ? forced.join() : ''}:${inherited ? inherited.join() : ''}`;
    const hit = cache.get(key);
    if (hit) { node.size = hit.size.slice(); node.kidsLayout = hit.kids; return node.size; }
    const r = measureNodeRaw(node, pw, ph, siblingMax, forced, inherited);
    cache.set(key, { size: r.slice(), kids: node.kidsLayout });
    return r;
  }
  function measureNodeRaw(node, pw, ph, siblingMax, forced, inherited) {
    const { res, specs } = sizeOf(node, pw, ph, siblingMax);
    for (const ax of [0, 1]) if (isInSizeCycle(node, ax)) { res[ax] = 0; specs[ax] = { kind: 'forced' }; }
    // a scroll view's engine sizes its scrollbar box (sizeScrollBoxes)
    if (node.engineSize) for (const ax of [0, 1]) if (node.engineSize[ax] !== undefined) { res[ax] = node.engineSize[ax]; specs[ax] = { kind: 'forced' }; }
    // a stack parent decides the size of a "fill" axis (CN-49)
    if (forced) for (const ax of [0, 1]) if (forced[ax] !== undefined) { res[ax] = forced[ax]; specs[ax] = { kind: 'forced' }; }
    let [w, h] = res;
    const needKids = [0, 1].some((ax) => Number.isNaN(res[ax]) || usesChildren(specs[ax]));
    const kidsW = Number.isNaN(w) ? 0 : w, kidsH = Number.isNaN(h) ? 0 : h;
    const kids = layoutChildren(node, kidsW, kidsH);
    const envOf = (ax) => ({ parent: ax === 0 ? pw : ph, childSum: kids.sum[ax], childMax: kids.max[ax], siblingMax: siblingMax?.[ax] ?? 0, selfW: res[0], selfH: res[1] });
    if (needKids) {
      for (const ax of [0, 1]) {
        const spec = specs[ax];
        const coef = kids.template ? gridCoefficient(spec) : 0;
        if (coef > 0) res[ax] = coef * kids.dims[ax] * kids.cell[ax];
        else if (Number.isNaN(res[ax])) res[ax] = node.props.type === 'grid' ? kids.extent[ax] : kids.sum[ax];
        else if (usesChildren(spec)) res[ax] = resolveTerms(spec, envOf(ax));
      }
      [w, h] = res;
    }
    // min_size and max_size are not applied again to a size taken from the siblings (measured, kit jui70-kn-1)
    if (inherited?.[0] === undefined) w = clamp(node, w, 0, envOf(0));
    if (inherited?.[1] === undefined) h = clamp(node, h, 1, envOf(1));
    node.size = [w, h];
    if (needKids && (w !== kidsW || h !== kidsH)) layoutChildren(node, w, h);
    return [w, h];
  }

  // Sizes and positions children relative to the node's own box (0,0,w,h).
  function layoutChildren(node, w, h) {
    const kids = node.children.filter((c) => !c.ignored);
    const sum = [0, 0], max = [0, 0], extent = [0, 0];
    if (kids.length === 0) { node.kidsLayout = []; return { sum, max, extent, dims: [0, 0], cell: [0, 0] }; }
    const visibleKids = kids.filter((c) => c.eff?.visible !== false);
    // sibling max for %sm, per axis; a sibling whose size on that axis starts with %sm is left out of it (CN-47, NB-310)
    const sibMax = [0, 0];
    if (kids.some((c) => sizePair(sizeProp(c)).some((s) => usesSiblings(parseSize(s))))) {
      for (const c of kids) {
        const pr = sizePair(sizeProp(c)).map(parseSize);
        const out = pr.map((s) => s.kind === 'terms' && s.terms[0]?.unit === '%sm');
        if (out[0] && out[1]) continue;
        const m = measureNode(c, w, h, [0, 0]);
        for (const ax of [0, 1]) if (!out[ax]) sibMax[ax] = Math.max(sibMax[ax], m[ax]);
      }
    }
    const inherited = inheritedSizes(kids, (c) => measureNode(c, w, h, sibMax));
    const measureKid = (c, forced) => {
      const own = inherited.get(c);
      return measureNode(c, w, h, sibMax, own || forced ? [forced?.[0] ?? own?.[0], forced?.[1] ?? own?.[1]] : undefined, own);
    };
    const placed = [];
    if (node.props.type === 'stack_panel') {
      const ax = axisIndex(node), cross = 1 - ax;
      const fills = [];
      const sizes = new Map();
      let used = 0;
      for (const c of kids) {
        const spec = parseSize(sizePair(sizeProp(c))[ax]);
        if (spec.kind === 'fill') { fills.push(c); continue; }
        sizes.set(c, measureKid(c).slice());
      }
      const len = (node.props.orientation ?? 'vertical') === 'vertical' ? h : w;
      const priorityAxis = (node.props.orientation ?? 'vertical') === 'vertical' ? 1 : 0;
      const priority = flagOn(node.props.use_priority) ? stackPriority(kids, sizes, priorityAxis, len) : null;
      const shown = (c) => c.eff?.visible !== false && !priority?.hidden.has(c);
      for (const [c, sz] of sizes) if (shown(c)) used += sz[ax]; // hidden children take no space (LAY-04)
      const share = fills.length ? Math.max(0, ((ax === 0 ? w : h) - used) / fills.filter(shown).length || 0) : 0;
      for (const c of fills) {
        measureKid(c, ax === 0 ? [share, undefined] : [undefined, share]);
      }
      if (priority) placed.priority = priority;
      let cur = 0;
      for (const c of kids) {
        const sz = c.size;
        const hidden = c.eff?.visible === false;
        const pos = [0, 0];
        // a cell put at the front of a stack already laid out does not move the others (measured, kit jui70-ka-6)
        pos[ax] = c.joinedFront ? 0 : cur;
        if (jsonBool(node.props.use_child_anchors, false)) {
          const [fx, fy] = anchorFactor(c.props.anchor_from), [tx, ty] = anchorFactor(c.props.anchor_to);
          const f = [fx, fy], t = [tx, ty];
          pos[cross] = f[cross] * (cross === 0 ? w : h) - t[cross] * sz[cross];
        }
        // offset is ignored inside a stack (LAY-38)
        placed.push({ c, x: pos[0], y: pos[1], priorityHidden: priority ? priority.hidden.has(c) : undefined });
        if (shown(c) && !c.joinedFront) cur += sz[ax];
        // %c across a stack adds the children too: two boards in a horizontal stack doubled its height (LAY-52)
        if (!hidden) { sum[ax] += sz[ax]; max[ax] = Math.max(max[ax], sz[ax]); sum[cross] += sz[cross]; max[cross] = Math.max(max[cross], sz[cross]); }
      }
      extent[ax] = sum[ax]; extent[cross] = max[cross];
    } else if (node.props.type === 'grid') {
      const p = node.props;
      const template = typeof p.grid_item_template === 'string';
      const measured = kids.map((c) => measureKid(c).slice());
      const first = Math.max(0, kids.findIndex((c) => c.fromFactory));
      const unsized = (c) => sizePair(sizeProp(c)).map((s) => { const spec = parseSize(s); return spec.kind !== 'terms' || spec.terms.length === 0; });
      const cell = measured[first];
      const own = [w, h];
      const fit = (ax, size = cell) => Math.max(1, Math.trunc(own[ax] / (size[ax] || 1)));
      const rescaling = RESCALE_AXIS[p.grid_rescaling_type], filling = RESCALE_AXIS[p.grid_fill_direction];
      const dims = [...(node.gridDims || p.grid_dimensions || [0, 0])];
      if (rescaling !== undefined) {
        dims[rescaling] = fit(rescaling);
        dims[1 - rescaling] = Math.ceil(kids.length / dims[rescaling]);
      } else if (filling !== undefined) {
        dims[filling] = fit(filling);
        dims[1 - filling] = 1;
      }
      const slot = [0, 1].map((ax) => (dims[ax] ? own[ax] / dims[ax] : 0));
      const firstCell = unsized(kids[first]).map((open, ax) => (open ? slot[ax] : cell[ax]));
      const columns = rescaling === 1 ? Math.ceil(kids.length / fit(1, firstCell)) : fit(0, firstCell);
      const step =[0, 1].map((ax) => (ax === rescaling ? cell[ax] : slot[ax]));
      const start = [0, 1].map((ax) => (ax === rescaling && cell[ax] > 0 ? 0.5 * (own[ax] % cell[ax]) : 0));
      kids.forEach((c, i) => {
        // a declared child past the cell count keeps the index -1 (NB-324)
        const index = i < (node.gridCount ?? Infinity) ? i : -1;
        const position = template ? [index % columns, Math.trunc(index / columns)] : [0, 1].map((ax) => jsonInt(c.props.grid_position?.[ax], 0));
        const filled = unsized(c).map((open, ax) => (open ? slot[ax] : undefined));
        const size = filled.some((v) => v !== undefined) ? measureKid(c, filled) : measured[i];
        const at = position.map((n, ax) => start[ax] + n * step[ax]);
        placed.push({ c, x: at[0], y: at[1] });
        for (const ax of [0, 1]) {
          extent[ax] = Math.max(extent[ax], at[ax] + size[ax]);
          sum[ax] += size[ax];
          max[ax] = Math.max(max[ax], size[ax]);
        }
      });
      node.kidsLayout = placed;
      return { sum, max, extent, dims, cell, template };
    } else {
      for (const c of kids) {
        const sz = measureKid(c);
        const [fx, fy] = anchorFactor(c.props.anchor_from);
        let [tx, ty] = anchorFactor(c.props.anchor_to);
        let ox = 0, oy = 0;
        const off = c.anim?.offset || c.eff?.offsetBound || c.props.offset;
        if (off !== undefined) {
          const [a, b] = sizePair(off);
          const pa = parseSize(a), pb = parseSize(b);
          const env = { childSum: 0, childMax: 0, siblingMax: 0, selfW: sz[0], selfH: sz[1] };
          ox = pa.kind === 'terms' ? resolveTerms(pa, { ...env, parent: w }) : 0;
          oy = pb.kind === 'terms' ? resolveTerms(pb, { ...env, parent: h }) : 0;
        }
        if (c.props.use_anchored_offset === true) { // only a JSON true turns it on (NB-315)
          const vx = c.eff?.['#anchored_offset_value_x'], vy = c.eff?.['#anchored_offset_value_y'];
          if (vx !== undefined || vy !== undefined) {
            [tx, ty] = [fx, fy];
            if (vx !== undefined && fx !== 0.5) ox = (fx === 1 ? -1 : 1) * vx * w;
            if (vy !== undefined && fy !== 0.5) oy = (fy === 1 ? -1 : 1) * vy * h;
          }
        }
        const x = fx && isInSizeCycle(node, 0) ? 0 : fx * w - tx * sz[0] + ox, y = fy && isInSizeCycle(node, 1) ? 0 : fy * h - ty * sz[1] + oy;
        placed.push({ c, x, y });
        if (c.eff?.visible !== false) {
          for (const a of [0, 1]) {
            max[a] = Math.max(max[a], sz[a]);
            extent[a] = Math.max(extent[a], sz[a]);
            sum[a] += sz[a];
          }
        }
      }
    }
    node.kidsLayout = placed;
    return { sum, max, extent };
  }

  function position(node, x, y, layer, clip, parentAllowsClipping = true) {
    const allowsClipping = jsonBool(node.props.allow_clipping, parentAllowsClipping);
    const [w, h] = node.size || [0, 0];
    if (node.props.type === 'label') {
      // the lines the label draws, broken at its final width with the same measure as its size
      const p = node.props;
      const scale = (FONT_SCALE[p.font_size] ?? 1) * (typeof p.font_scale_factor === 'number' && p.font_scale_factor > 0 ? p.font_scale_factor : 1);
      node.fontScale = scale;
      node.linePadding = linePaddingOf(p);
      const text = measure(node.eff?.text ?? '', scale, textWidthLimit(w), { linePadding: node.linePadding, maxHeight: h, font: node.eff?.fontType });
      node.textLines = text.lineTexts;
      node.textUnicode = text.unicode;
      for (const n of [node, ...ellipsisTargets(node, root)]) n.bag?.set('#using_ellipses', bool(text.ellipsis));
    }
    if (node.props.type === 'custom' && node.props.renderer === 'name_tag_renderer') {
      const name = node.bag?.get('#playername');
      const text = measure(name?.k === 'str' ? name.v : '', 1);
      node.nameTag = { lines: text.lineTexts, w: text.w, h: Math.trunc(text.h) };
    }
    const priority = node.kidsLayout?.priority;
    if (priority) {
      priorityUsed = true;
      if (priority.overflow >= 0) node.bag?.set(`${node.name}_first_hidden_child_index`, int(priority.overflow));
      for (const k of node.kidsLayout) {
        k.c.priorityHidden = k.priorityHidden;
        if (k.priorityHidden && priority.overflow >= 0) k.c.bag?.set(`${k.c.name}_invisible`, bool(true));
      }
    }
    const rect = { x, y, w, h };
    const lay = layer + jsonInt(node.props.layer, 0); // relative to the parent (LAY-18)
    const childClip = jsonBool(node.props.clips_children, false) ? clipRect(rect, node.props.clip_offset, clip) : clip;
    place(node, rect, lay, allowsClipping ? childClip : null);
    for (const k of node.kidsLayout || []) {
      const [sx, sy] = k.c.scrollShift || [0, 0];
      position(k.c, x + k.x + sx, y + k.y + sy, lay, childClip, allowsClipping);
    }
  }

  measureNode(root, screen.w, screen.h, [0, 0]);
  // A scroll view hides its bar panel when the content fits the viewport (CN-51); the layout then
  // runs again so a "fill" viewport takes the bar's place.
  if (hideFittingScrollbars(root)) { cache.clear(); measureNode(root, screen.w, screen.h, [0, 0]); }
  if (sizeScrollBoxes(root)) { cache.clear(); measureNode(root, screen.w, screen.h, [0, 0]); }
  applyScroll(root);
  const [rw, rh] = root.size;
  const [fx, fy] = anchorFactor(root.props.anchor_from), [tx, ty] = anchorFactor(root.props.anchor_to);
  let priorityUsed = false;
  position(root, fx * screen.w - tx * rw, fy * screen.h - ty * rh, 0, null);
  if (priorityUsed) {
    const vis = (n, parent) => { n.effVisible = parent && n.eff?.visible !== false && !n.priorityHidden; for (const c of n.children) if (!c.ignored) vis(c, n.effVisible); };
    vis(root, true);
  }
  return out;
}

const RESCALE_AXIS = { horizontal: 0, vertical: 1 };

function gridCoefficient(spec) {
  if (spec.kind === 'default') return 1;
  if (spec.kind !== 'terms') return 0;
  return spec.terms.reduce((a, t) => (t.unit === '%c' ? a + t.v / 100 : a), 0);
}

function inheritedSizes(kids, measureOf) {
  const out = new Map();
  const flags = (c) => [flagOn(c.props.inherit_max_sibling_width), flagOn(c.props.inherit_max_sibling_height)];
  if (!kids.some((c) => flags(c).some(Boolean))) return out;
  const own = new Map(kids.map((c) => [c, measureOf(c).slice()]));
  const most = [0, 0];
  for (const [c, sz] of own) if (c.eff?.visible !== false) { most[0] = Math.max(most[0], sz[0]); most[1] = Math.max(most[1], sz[1]); }
  for (const c of kids) {
    const f = flags(c);
    if (f[0] || f[1]) out.set(c, f.map((on, ax) => (on ? Math.max(own.get(c)[ax], most[ax]) : undefined)));
  }
  return out;
}

const PRIORITY_RULES = { show_when_controls_are_hidden: 1 };
const priorityOf = (c) => jsonInt(c.props.priority, 0); // a whole number only (NB-405)

function stackPriority(kids, sizes, ax, len) {
  const hidden = new Set();
  if (!(len > 0)) return { hidden, overflow: -1 };
  const lengthOf = (c) => (c.eff?.visible === false ? 0 : sizes.get(c)[ax]);
  const ruleOf = (c) => PRIORITY_RULES[c.props.priority_rule] ?? 0;
  let total = 0;
  const overflow = kids.findIndex((c) => sizes.has(c) && ruleOf(c) === 0 && (total += lengthOf(c)) > len);
  if (overflow < 0) {
    for (const c of kids) if (ruleOf(c) !== 0) hidden.add(c);
    return { hidden, overflow };
  }
  let room = len;
  for (const c of [...sizes.keys()].sort((a, b) => priorityOf(a) - priorityOf(b))) {
    const s = lengthOf(c);
    if (s > room && priorityOf(c) > 0) hidden.add(c);
    else room -= s;
  }
  return { hidden, overflow };
}

export function findByName(node, name) {
  const q = [...node.children];
  while (q.length) {
    const n = q.shift();
    if (n.ignored) continue;
    if (n.name === name) return n;
    q.push(...n.children);
  }
  return null;
}

function hideFittingScrollbars(root) {
  let changed = false;
  const visit = (n) => {
    if (n.ignored) return;
    const p = n.props;
    if (p.type === 'scroll_view' && !jsonBool(p.scrollbar_always_visible, false)) {
      const content = findByName(n, p.scroll_content), port = findByName(n, p.scroll_view_port), bar = findByName(n, p.scroll_box_and_track_panel);
      if (content?.size && port?.size && bar && bar.eff) {
        const fits = content.size[1] <= port.size[1] + 0.01;
        if (fits && bar.eff.visible !== false) { bar.eff.visible = false; bar.scrollHidden = true; changed = true; }
        else if (!fits && bar.scrollHidden) { bar.eff.visible = true; bar.scrollHidden = false; changed = true; }
      }
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  if (changed) {
    const vis = (n, parent) => { n.effVisible = parent && n.eff?.visible !== false; for (const c of n.children) if (!c.ignored) vis(c, n.effVisible); };
    vis(root, true);
  }
  return changed;
}

function scrollParts(view) {
  const p = view.props;
  const box = findByName(view, p.scrollbar_box);
  if (!box) return null;
  return { axis: box.props.draggable === 'horizontal' ? 0 : 1, box, content: findByName(view, p.scroll_content), port: findByName(view, p.scroll_view_port), track: findByName(view, p.scrollbar_track) };
}

const scrollRatio = (s) => {
  const content = s.content.size[s.axis];
  return content > 0 ? Math.min(1, Math.max(0.1, s.port.size[s.axis] / content)) : 1;
};

// The engine overwrites the scrollbar box length on the box's draggable axis (Windows 1.26.65.1
// client code; matches the 2026-10-23 measurement on dfui help cards and the research tree).
function sizeScrollBoxes(root) {
  let changed = false;
  const visit = (n) => {
    if (n.ignored) return;
    if (n.props.type === 'scroll_view') {
      const s = scrollParts(n);
      if (s?.content?.size && s.port?.size && s.track?.size) {
        const len = Math.ceil(s.track.size[s.axis] * scrollRatio(s));
        if (!s.box.engineSize || s.box.engineSize[s.axis] !== len) { s.box.engineSize = s.axis === 0 ? [len, undefined] : [undefined, len]; changed = true; }
      }
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  return changed;
}

function applyScroll(root) {
  const visit = (n) => {
    if (n.ignored) return;
    if (n.props.type === 'scroll_view') scrollTo(n, n.scrollPos ?? 0);
    for (const c of n.children) visit(c);
  };
  visit(root);
}

function scrollTo(view, pos) {
  const s = scrollParts(view);
  if (!s?.content?.size || !s.port?.size) return false;
  const { axis } = s;
  const max = Math.max(0, s.content.size[axis] - s.port.size[axis]);
  const forced = view.bag?.get('#force_scroll_to_end');
  if (forced?.k === 'bool' && forced.v) { view.bag.set('#force_scroll_to_end', bool(false)); pos = max; }
  if (flagOn(view.props.jump_to_bottom_on_update) && view.scrollMax !== max) pos = max;
  view.scrollMax = max;
  const before = view.scrollPos ?? 0;
  view.scrollPos = Math.min(max, Math.max(0, pos));
  const shift = -Math.trunc(view.scrollPos * 8) / 8;
  s.content.scrollShift = axis === 0 ? [shift, 0] : [0, shift];
  if (s.track?.size && s.box.size) {
    const along = (s.track.size[axis] - s.box.size[axis]) * view.scrollPos / (max > 0.5 ? max : 1);
    s.box.scrollShift = axis === 0 ? [along, 0] : [0, along];
  }
  const bag = view.bag;
  if (bag) {
    if (!bag.has('#scrollbar_hit_bottom')) bag.set('#scrollbar_hit_bottom', bool(false));
    const fits = scrollRatio(s) === 1;
    if (fits || (axis === 1 && max - view.scrollPos < 0.1)) bag.set('#scrollbar_hit_bottom', bool(true));
    if (view.scrollPos !== before || !bag.has('#scrolled_to_end')) bag.set('#scrolled_to_end', bool(view.scrollPos === before || max <= view.scrollPos));
    bag.set('#scroll_bar_visible', bool(!fits || flagOn(view.props.scrollbar_always_visible)));
  }
  return true;
}

const flagOn = (v) => jsonBool(v, false); // a boolean property as the client reads it (NB-405)

let wheelSpeed = null;

// The client keeps -scroll_speed in a function-level static set by the first scroll view that gets
// a wheel event, so that view's scroll_speed applies to every scroll view afterwards (Windows
// 1.26.65.1 client code). The wheel unit is not known from the code: one notch is taken as the
// screen's vertical_scroll_delta (default 20).
export function wheelScroll(view, notches) {
  const s = scrollParts(view);
  if (!s || s.axis !== 1) return false;
  if (wheelSpeed === null) wheelSpeed = -(typeof view.props.scroll_speed === 'number' ? view.props.scroll_speed : 1);
  let screen = view;
  while (screen && screen.props.type !== 'screen') screen = screen.parent;
  const delta = typeof screen?.props.vertical_scroll_delta === 'number' ? screen.props.vertical_scroll_delta : 20;
  return scrollTo(view, (view.scrollPos ?? 0) + wheelSpeed * notches * delta);
}

export function scrollToEdge(view, end) {
  return scrollTo(view, end ? Infinity : 0);
}

export function scrollViewAt(nodes, x, y) {
  const hit = (r) => r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
  let found = null;
  for (const n of nodes) if (n.props.type === 'scroll_view' && n.effVisible && hit(n.rect) && (!n.clip || hit(n.clip))) found = n;
  return found;
}

export function clipRect({ x, y, w, h }, offset, parent = null) {
  const [ox, oy] = Array.isArray(offset) ? offset.map((v) => Number(v) || 0) : [0, 0];
  let x0 = x + ox, y0 = y + oy, x1 = x + Math.max(0, w) - ox, y1 = y + Math.max(0, h) - oy;
  if (parent) {
    x0 = Math.max(x0, parent.x); y0 = Math.max(y0, parent.y);
    x1 = Math.min(x1, parent.x + parent.w); y1 = Math.min(y1, parent.y + parent.h);
  } else {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0);
  }
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

export { ANCHORS };

// Engine renderers the game leaves empty (ANI-38, entity-inventory-ui 2.2.3 and 10.1, measured in a chest screen).
export function findRendererIssues(nodes) {
  const out = [];
  for (const n of nodes) {
    if (n.props.type !== 'custom' || !n.effVisible) continue;
    const r = n.props.renderer;
    if ((r === 'inventory_item_renderer' || r === 'live_player_renderer') && n.layerAbs > 94) {
      out.push({ node: n, level: n.layerAbs >= 99 ? 'warn' : 'info', msg: t('The ancestor layer sum of {r} is {sum}. In a measured chest screen it drew up to a sum of 94 and not from 99 (95 to 98 not tested). This tool sums vanilla ancestor layers too [ANI-38]', { r, sum: n.layerAbs }) });
    }
    const id = n.bag?.get('#entity_id');
    if (r === 'live_horse_renderer' && id && (id.k === 'int' || id.k === 'num')) {
      out.push({ node: n, level: 'warn', msg: t('#entity_id is a number ({v}), so nothing is drawn. Pass it in a slot name wrapped in double quotes ("<id>") so it arrives as text [EXP-30]', { v: id.v }) });
    }
  }
  return out;
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isUnder = (n, anc) => { for (let p = n.parent; p; p = p.parent) if (p === anc) return true; return false; };

// Layouts that drew wrong in game although nothing is wrong in this model (FFR, measured on mobile).
// Size rules that wait on each other, which the client cannot solve (NB-312): a control sized by its children on an
// axis whose child is sized by its parent on the same axis, and a control whose width and height are each sized by the
// other, or by themselves. The client names every control whose rule is left unsolved, which takes in the controls
// placed by these too; the tester names only the ones that wait on each other.
const specOf = (n) => sizePair(sizeProp(n)).map((s) => parseSize(s));
const has = (s, units) => s.kind === 'terms' && s.terms.some((t) => units.includes(t.unit));

function sizesByChildrenSizedByIt(node, ax) {
  const units = node.props.type === 'grid' && node.props.grid_item_template ? ['%cm'] : ['%c', '%cm'];
  return has(specOf(node)[ax], units) && node.children.some((c) => !c.ignored && has(specOf(c)[ax], ['%']));
}

// A control sized by its children waits on a child that is never solved, so it is never solved either.
function waitsOnCycle(node, ax) {
  if (sizesByChildrenSizedByIt(node, ax)) return true;
  return has(specOf(node)[ax], ['%c', '%cm']) && node.children.some((c) => !c.ignored && waitsOnCycle(c, ax));
}

function isInSizeCycle(node, ax) {
  return waitsOnCycle(node, ax) || (!!node.parent && has(specOf(node)[ax], ['%']) && sizesByChildrenSizedByIt(node.parent, ax));
}

function findUnsolvable(nodes) {
  const stuck = new Set();
  for (const n of nodes) {
    if (n.ignored) continue;
    const sp = specOf(n);
    if (has(sp[0], ['%x']) || has(sp[1], ['%y']) || (has(sp[0], ['%y']) && has(sp[1], ['%x']))) stuck.add(n);
    const template = n.props.type === 'grid' && n.props.grid_item_template;
    for (const ax of [0, 1]) {
      const units = template ? ['%cm'] : ['%c', '%cm']; // %c is left out on a template grid (NB-304)
      if (!has(sp[ax], units)) continue;
      for (const c of n.children) if (!c.ignored && has(specOf(c)[ax], ['%'])) { stuck.add(n); stuck.add(c); }
    }
  }
  if (!stuck.size) return [];
  const order = nodes.filter((n) => stuck.has(n));
  const names = [...new Set(order.map((n) => n.name))];
  const list = names.slice(0, 5).map((x) => `'${x}'`).join(', ') + (names.length > 5 ? ', ...' : '');
  return [{ node: order[0], level: 'error', msg: `JSON UI unsolvable layout rule set for controls: ${list}` }];
}

export function findLayoutIssues(nodes) {
  const out = [];
  for (const n of nodes) {
    for (const k of ['size', 'offset', 'min_size', 'max_size']) {
      const v = n.props[k];
      if (v !== undefined && v !== null && !Array.isArray(v) && !isAnimRef(v) && !(typeof v === 'string' && v.startsWith('$'))) out.push({ node: n, level: 'warn', msg: t('{k} is not an array ({v}), so the client reads both axes as default and logs nothing [NB-301]', { k, v: JSON.stringify(v) }) });
    }
    for (const k of ['size', 'offset', 'min_size', 'max_size']) {
      const v = n.props[k];
      // a number left over at the end of a size string is dropped with a log line in the Json area (NB-303)
      if (Array.isArray(v) && v.slice(0, 2).some((e) => typeof e === 'string' && !e.startsWith('$') && parseSize(e).dangling)) out.push({ node: n, level: 'error', msg: 'Dangling number (no % or px in Size)' });
    }
    for (const k of ['anchor_from', 'anchor_to']) {
      const v = n.props[k];
      // an unknown name is an error, a value that is not a string a warning, and null nothing; all read as center (NB-307)
      if (v === undefined || v === null || ANCHORS.includes(v)) continue;
      if (typeof v !== 'string') out.push({ node: n, level: 'warn', msg: t('JSON UI parse failure - expected a string. {k} is read as center [NB-307]', { k }) });
      else out.push({ node: n, level: 'error', msg: t("JSON UI unrecognized anchor or alignment value: '{v}'. {k} is read as center [NB-307]", { k, v }) });
    }
  }
  out.push(...findUnsolvable(nodes));
  const shown = nodes.filter((n) => n.effVisible && n.rect && n.rect.w > 0 && n.rect.h > 0);
  const images = shown.filter((n) => n.props.type === 'image' && n.eff?.texture);
  for (const n of shown) {
    if (n.props.type !== 'label' || !n.eff?.text) continue;
    let cell = null, scroll = false;
    for (let p = n.parent; p; p = p.parent) {
      if (!cell && p.fromFactory) cell = p;
      if (cell && p.props.type === 'scroll_view') { scroll = true; break; }
    }
    if (!scroll) continue;
    const bg = images.find((i) => i.layerAbs === n.layerAbs && (i === cell || isUnder(i, cell)) && overlaps(i.rect, n.rect));
    if (bg) out.push({ node: n, level: 'warn', msg: t('This label in a scroll view cell is on the same layer ({layer}) as image {image}, so in game its text stayed empty until something was touched. Give the label a higher layer than the image [LAY-55]', { image: bg.name, layer: n.layerAbs }) });
  }
  const buttons = shown.filter((n) => n.props.type === 'button' || n.props.type === 'toggle');
  for (const v of shown) {
    if (v.props.type !== 'scroll_view') continue;
    const r = v.rect;
    const taken = buttons.filter((b) => !isUnder(b, v) && !isUnder(v, b) && r.x <= b.rect.x + b.rect.w / 2 && b.rect.x + b.rect.w / 2 <= r.x + r.w && r.y <= b.rect.y + b.rect.h / 2 && b.rect.y + b.rect.h / 2 <= r.y + r.h);
    if (taken.length) out.push({ node: v, level: 'warn', msg: t('This scroll view covers {count} outside buttons ({names}). On phones it took the touches in its area even when empty, so the buttons could not be pressed [LAY-57]', { count: taken.length, names: taken.slice(0, 3).map((b) => b.name).join(', ') }) });
  }
  for (const g of shown) {
    if (g.props.type !== 'grid') continue;
    const cells = g.children.filter((c) => c.fromFactory).length;
    if (g.rect.h > 30000 || cells >= 3000) out.push({ node: g, level: 'warn', msg: t('The grid is {h}px tall with {cells} cells. In game it was right up to about 30000px (2 columns, 2000 cells) and from 45000px (3000 cells) the cells were drawn overlapping in the top 200px. Whether the cause is the cell count or the height is unknown [COL-49]', { h: Math.round(g.rect.h), cells }) });
  }
  return out;
}

// Visible labels and images fully covered by an opaque-looking image on a higher layer (LAY-18).
export function findOcclusions(nodes) {
  const shown = nodes.filter((n) => n.effVisible && n.rect && n.rect.w > 0 && n.rect.h > 0);
  const covers = shown.filter((n) => n.props.type === 'image' && n.eff?.texture && (n.eff?.alpha ?? 1) >= 1);
  const out = [];
  for (const n of shown) {
    if (n.props.type !== 'label' || !n.eff?.text) continue;
    for (const c of covers) {
      if (c.layerAbs <= n.layerAbs) continue;
      let anc = false;
      for (let p = n.parent; p; p = p.parent) if (p === c) anc = true;
      if (anc) continue;
      const a = n.rect, b = c.rect;
      if (b.x <= a.x && b.y <= a.y && b.x + b.w >= a.x + a.w && b.y + b.h >= a.y + a.h) {
        out.push({ node: n, by: c });
        break;
      }
    }
  }
  return out;
}
