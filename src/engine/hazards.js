// Layouts the client accepts without a word and then runs badly: controls made again on every click, text that goes
// blank, a crash on entry. Every check names the guide rule whose code and measurements it comes from.
import { walk, elementIgnored } from './bind.js';
import { propertyReads } from './expr.js';
import { jsonBool } from './controls.js';
import { t } from '../i18n.js';

const SLOW_FACTORY_CELLS = 100;
const REPEATED_READS = 5;
const TITLE_FACTORIES = ['hud_title_text_factory', 'hud_actionbar_text_factory'];
const HUD_ONLY_BINDINGS = ['#hud_title_text_string', '#objective_sidebar_name', '#player_name_sidebar'];
const JSON_ONLY_BOOLEANS = ['contained', 'follows_cursor', 'follows_cursor_inside_parent', 'inherit_max_sibling_width', 'inherit_max_sibling_height'];
const FONT_SCALE = { small: 0.5, normal: 1, large: 2, extra_large: 4 };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bindingsOf = (node) => (Array.isArray(node.props.bindings) ? node.props.bindings.filter((b) => isObj(b) && !elementIgnored(b, node)) : []);
const targetOf = (b) => (b.binding_type === 'view' ? b.target_property_name : b.binding_name_override || b.binding_name);
const madeBy = (factory) => factory.children.concat(factory.parent?.children ?? []).filter((c) => c.factoryOwner === factory);
const controlsIn = (nodes) => { let count = 0; for (const node of nodes) walk(node, () => { count++; }); return count; };

// Every property whose value comes from a slot's #hover_text, followed through view bindings. A copy taken only when
// visibility changes, or once, keeps its value while the name is empty, so it is not followed (BND-18).
function hoverTextReaders(session, nodes) {
  const reached = new Map();
  const has = (node, name) => reached.get(node)?.has(name);
  const mark = (node, name) => {
    if (typeof name !== 'string' || has(node, name)) return false;
    if (!reached.has(node)) reached.set(node, new Set());
    reached.get(node).add(name);
    return true;
  };
  const views = [];
  for (const node of nodes) {
    for (const b of bindingsOf(node)) {
      if (b.binding_type === 'view') { views.push({ node, b }); continue; }
      if (b.binding_type !== 'collection' || b.binding_condition === 'visibility_changed' || b.binding_condition === 'once') continue;
      const source = session.bindingSource(node, b.binding_name);
      if ((source?.names ?? [source?.name]).includes('#hover_text')) mark(node, b.binding_name_override || source.name || '#hover_text');
    }
  }
  const reads = views.filter(({ b }) => typeof b.source_property_name === 'string').map(({ node, b }) => ({
    node, target: b.target_property_name, source: session.findSource(node, b), names: propertyReads(b.source_property_name, session.varFn(node)),
  }));
  for (let more = true; more;) {
    more = false;
    for (const { node, target, source, names } of reads) if (source && names.some((n) => has(source, n)) && mark(node, target)) more = true;
  }
  return has;
}

function slotPressHazards(session, nodes, add) {
  const followsName = hoverTextReaders(session, nodes);
  const seen = new Set();
  for (const node of nodes) {
    if (followsName(node, '#collection_length') && session.factoryInfo(node)) {
      const count = controlsIn(madeBy(node));
      add(node, 'warn', t('Pressing any slot makes every control of this factory again ({count} now). Its #collection_length comes from #hover_text, and the client empties #hover_text of all slots for about 50 to 100 ms on each press. Keep the last name with a visibility_changed copy [HOST-50, BND-18]', { count }));
      continue;
    }
    const shown = [['#visible', 'visible'], ['#text', node.props.text], ['#texture', node.props.texture]]
      .find(([engine, bound]) => followsName(node, engine) || (typeof bound === 'string' && bound.startsWith('#') && followsName(node, bound)));
    const latch = bindingsOf(node).some((b) => b.binding_condition === 'visibility_changed');
    if (!shown || latch || seen.has(node.name)) continue;
    seen.add(node.name);
    add(node, 'warn', t('Pressing any slot makes this control flicker: its {property} comes from #hover_text, and the client empties #hover_text of all slots for about 50 to 100 ms on each press. Keep the last name with a visibility_changed copy, and test for an empty slot with (#item_id_aux < 1) [HOST-50, BND-18]', { property: shown[0] }));
  }
  for (const node of nodes) {
    if (node.props.type !== 'button' || !(Array.isArray(node.props.button_mappings) ? node.props.button_mappings : []).some((m) => isObj(m) && !elementIgnored(m, node) && m.to_button_id === 'button.drop_one')) continue;
    for (let gate = node; gate; gate = gate.parent) {
      if (!bindingsOf(gate).some((b) => targetOf(b) === '#visible' && b.binding_condition !== 'once')) continue;
      add(node, 'warn', t('This button sends button.drop_one and the #visible of {gate} is bound. In a 1.26.65 server menu the names of all slots went empty on a drop and did not come back (on 1.26.70 they came back on release). Hide a sibling instead, or bind #enabled or #alpha [INP-46]', { gate: gate.name }));
      break;
    }
  }
}

function factoryHazards(session, node, add) {
  const info = session.factoryInfo(node);
  if (!info) return;
  const made = madeBy(node), cells = made.length;
  if (cells >= SLOW_FACTORY_CELLS) add(node, 'warn', t('This factory makes {cells} cells at once. On a measured PC the longest frame when a form opened was 346 ms with 100 buttons and 1761 ms with 300. Send fewer entries or page them [COL-18]', { cells }));
  const length = node.bag?.get('#collection_length');
  if (length && !(length.k === 'int' && length.v !== -1) && !(length.k === 'json' && Array.isArray(length.v))) {
    add(node, 'warn', t('#collection_length is {value}, which is not a whole number or a list of names, so the client takes it as one item. Use (#v - 0) to turn a text into a number [COL-27]', { value: length.k === 'num' && Number.isInteger(length.v) ? length.v.toFixed(1) : JSON.stringify(length.v ?? null) }));
  }
  if (info.vars !== undefined && !Array.isArray(info.vars)) add(node, 'warn', t('factory_variables is not an array, so the client ignores it [COL-41]'));
  if (cells && TITLE_FACTORIES.includes(info.name)) add(node, 'info', t('Each new title or action bar text removes the controls of this factory and makes them again ({count} now), and their animations start over [COL-17, HOST-28]', { count: controlsIn(made) }));
}

function gridHazards(node, add) {
  if (node.props.type !== 'grid' || typeof node.props.grid_item_template !== 'string') return;
  if (node.props.grid_rescaling_type === 'vertical') add(node, 'error', t('A template grid with grid_rescaling_type "vertical" crashes the client when it has no cells: it divides by the number of columns, which is 0 then. A measured pack crashed on every world entry. Use "horizontal" [LAY-32]'));
  const moved = node.children.find((c) => c.fromFactory && Array.isArray(c.props.offset) && c.props.offset.some((v) => parseFloat(v) !== 0));
  if (moved) add(node, 'warn', t('The grid cell {cell} has an offset, which the client ignores for grid cells. Put the offset on a child of the cell [LAY-41]', { cell: moved.name }));
}

function labelHazards(node, add) {
  const p = node.props;
  if (p.type !== 'label') return;
  const bound = typeof p.text === 'string' && p.text.startsWith('#') ? node.bag?.get(p.text) : undefined;
  if (bound && ['int', 'num', 'bool'].includes(bound.k)) add(node, 'warn', t("{name} is {value}, not a text, so this label draws nothing. Join it to a text, as in ('n=' + {name}) [TXT-06]", { name: p.text, value: String(bound.v) }));
  const text = node.eff?.sourceText ?? node.eff?.text;
  if (!node.effVisible || !text) return;
  if (jsonBool(p.localize, true) && /%(?![\w.%-])/.test(text.replaceAll('%%', ''))) add(node, 'warn', t('This label is localized, so the % in "{text}" disappears. Set "localize": false [TXT-17]', { text: text.slice(0, 30) }));
  const scale = (FONT_SCALE[p.font_size] ?? 1) * (p.font_scale_factor > 0 ? p.font_scale_factor : 1);
  const least = 8 * scale + (typeof p.line_padding === 'number' ? p.line_padding : 0);
  const defaultFont = !node.eff.fontType || node.eff.fontType === 'default';
  const { w, h } = node.rect ?? {};
  if (defaultFont && w > 0 && h > 0 && ((scale >= 1 && w < 4) || h < least)) add(node, 'warn', t('This label is {w} x {h}, too small for its font, so the client draws nothing. It needs at least 4 x {least} [TXT-34]', { w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10, least }));
}

function bindingHazards(session, node, add) {
  const container = session.host?.globals && '#container_title' in session.host.globals;
  for (const b of bindingsOf(node)) {
    if (b.binding_type === 'view') {
      if (typeof b.source_property_name !== 'string') continue;
      const counts = new Map();
      for (const name of propertyReads(b.source_property_name, session.varFn(node))) counts.set(name, (counts.get(name) ?? 0) + 1);
      const [name, count] = [...counts].sort((x, y) => y[1] - x[1])[0] ?? [];
      if (count >= REPEATED_READS) add(node, 'info', t('This expression names {name} {count} times, so the client computes it {count} times for each change of {name}. Split it into steps [BND-10]', { name, count }));
      continue;
    }
    if (container && HUD_ONLY_BINDINGS.includes(b.binding_name)) add(node, 'warn', t('{name} is always empty on a container screen: only the HUD gives it. Send the text in an item name (#hover_text) [HOST-53]', { name: b.binding_name }));
  }
}

export function findHazards(session) {
  const out = [];
  const add = (node, level, msg) => out.push({ node, level, msg });
  const nodes = [];
  walk(session.tree, (n) => { if (!n.ignored && n.bag) nodes.push(n); });
  slotPressHazards(session, nodes, add);
  for (const node of nodes) {
    factoryHazards(session, node, add);
    gridHazards(node, add);
    labelHazards(node, add);
    bindingHazards(session, node, add);
    for (const k of JSON_ONLY_BOOLEANS) if (typeof node.props[k] === 'string') add(node, 'warn', t('{k} is the text "{v}". The client reads only a JSON true here, so it is off, and nothing is logged [LAY-84]', { k, v: node.props[k] }));
  }
  return out;
}
