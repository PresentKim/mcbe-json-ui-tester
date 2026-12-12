const HEADER = /^gui (\d+)x(\d+), client (\d+)x(\d+)/;
const ROW = /^(\s*)(.+?)(?: \[(\w+)\])?  (?:unpositioned|(-?\d+),(-?\d+) (-?\d+)x(-?\d+))(?: layer=(-?\d+))?/;
const TOLERANCE = 0.5;

export function parseUiTree(text, rootName) {
  const lines = text.split(/\r?\n/);
  const header = HEADER.exec(lines[0]);
  if (!header) return null;
  const [guiWidth, guiHeight, clientWidth, clientHeight] = header.slice(1).map(Number);
  const toGui = (v, i) => Number(v) * (i % 2 ? guiHeight / clientHeight : guiWidth / clientWidth);
  const open = [];
  let root = null;
  for (const line of lines.slice(1)) {
    const m = ROW.exec(line);
    if (!m) continue;
    const depth = m[1].length;
    if (root && depth <= root.depth) break;
    const node = { name: m[2], type: m[3] ?? null, depth, layer: Number(m[8]), rect: m[4] === undefined ? null : m.slice(4, 8).map(toGui), children: [] };
    if (!root) {
      if (node.name !== rootName) continue;
      root = node;
      open.push(node);
      continue;
    }
    while (open.at(-1).depth >= depth) open.pop();
    open.at(-1).children.push(node);
    open.push(node);
  }
  return root && { root, screen: { w: guiWidth, h: guiHeight } };
}

const show = (rect) => (rect ? rect.map((v) => Number(v.toFixed(2))).join(',') : 'not placed');
const rectOf = (node) => (node.rect && [node.rect.x, node.rect.y, node.rect.w, node.rect.h]);
const DRAWN_TYPES = new Set(['image', 'label', 'custom', 'gradient_renderer', 'text_edit_box']);
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const drawsItself = ({ props, rect, clip }) => DRAWN_TYPES.has(props.type) && rect?.w > 0 && rect?.h > 0 && (!clip || overlaps(rect, clip));
const isDrawn = (node) => !node.ignored && node.effVisible !== false && (drawsItself(node) || (node.children ?? []).some(isDrawn));
const sameRect = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= TOLERANCE);

export function compareTrees(client, testerRoot) {
  const differences = [];
  let compared = 0;
  let same = 0;
  const base = { client: client.root.layer, tester: testerRoot.layerAbs };
  const visit = (c, t, at) => {
    compared++;
    const rect = rectOf(t);
    const report = (kind, a, b) => differences.push({ kind, path: at, client: a, tester: b });
    const before = differences.length;
    if (!c.rect) {
      if (isDrawn(t)) report('placed', 'not placed', show(rect));
    } else if (t.effVisible === false || !rect) report('placed', show(c.rect), t.effVisible === false ? 'hidden' : 'not placed');
    else if (!sameRect(c.rect, rect)) report('rect', show(c.rect), show(rect));
    else if (c.layer - base.client !== t.layerAbs - base.tester) report('layer', c.layer - base.client, t.layerAbs - base.tester);
    if (before === differences.length) same++;
    const rest = [...(t.children ?? [])];
    for (const child of c.children) {
      const i = rest.findIndex((n) => n.name === child.name);
      if (i < 0) { compared++; differences.push({ kind: 'missing', path: `${at}/${child.name}`, client: show(child.rect), tester: 'no such control' }); continue; }
      visit(child, rest.splice(i, 1)[0], `${at}/${child.name}`);
    }
    for (const extra of rest.filter(isDrawn)) { compared++; differences.push({ kind: 'extra', path: `${at}/${extra.name}`, client: 'no such control', tester: show(rectOf(extra)) }); }
  };
  visit(client.root, testerRoot, client.root.name);
  return { compared, same, differences };
}
