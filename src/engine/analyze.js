// One headless run of a screen: catalog, tree, host data, layout, and every finding the tester has, in the order the
// command line prints them. Shared by cli.mjs, tools/vanilla-sweep.mjs and the golden content log tests.
import { buildCatalog } from './catalog.js';
import { buildTree, pathOf } from './resolve.js';
import { Session, walk } from './bind.js';
import { layoutTree, findOcclusions, findRendererIssues, findLayoutIssues } from './layout.js';
import { findHazards } from './hazards.js';
import { PLATFORMS, SCREEN_VARS } from './host.js';
import { t } from '../i18n.js';

const NO_HOST = { globals: {}, collections: {}, factories: {} };
const FRAMES_PER_SECOND = 20;

export function analyzeScreen({ packs, root, host = NO_HOST, platform = 'desktop', measured = true, lang = null, measure, screen = { w: 427, h: 240 }, earlierHosts = [], seconds = 0, gridCellDelay = 0, textureSize }) {
  const cat = buildCatalog(packs, { measured });
  if (!cat.defs.has(root)) return { cat, findings: cat.diags.filter((d) => d.level !== 'info'), count: 0, texts: [], missing: true };
  const { tree, diags } = buildTree(cat, root, { platform: PLATFORMS[platform] || platform, hostVars: { ...(SCREEN_VARS[root] || {}), ...(host.hostVars || {}) } });
  const s = new Session(cat, tree, { measured, lang: lang && lang.size ? lang : null });
  let laid;
  const layout = () => { laid = layoutTree(tree, screen, { measure, textureSize }); };
  const animate = (duration) => {
    for (let frame = 0; frame < duration * FRAMES_PER_SECOND; frame++) {
      for (const node of laid) if (node.effVisible) s.anim.rendered(node);
      if (s.advanceAnimations(1 / FRAMES_PER_SECOND).layout) layout();
    }
  };
  s.anim.gridCellDelay = gridCellDelay;
  for (const given of [...earlierHosts, { ...host, seconds }]) {
    s.run(given);
    layout();
    if (given.event) s.anim.dispatch(given.event);
    animate(given.seconds ?? 0);
  }
  const findings = [...cat.diags.filter((d) => d.level !== 'info'), ...diags];
  let count = 0;
  walk(tree, (n) => { count++; for (const d of n.bindDiags || []) findings.push({ ...d, where: d.where || pathOf(n) }); });
  for (const { node, by } of findOcclusions(laid)) findings.push({ level: 'warn', msg: t('Label "{text}" is covered by {by} on a higher layer [LAY-18]', { text: node.eff.text, by: by.name }), where: pathOf(node) });
  for (const { node, level, msg } of [...findRendererIssues(laid), ...findLayoutIssues(laid), ...findHazards(s)]) if (level !== 'info') findings.push({ level, msg, where: pathOf(node) });
  const texts = [];
  walk(tree, (n) => { if (n.effVisible && n.props.type === 'label' && n.eff?.text) texts.push({ text: n.eff.text, rect: n.rect && [n.rect.x, n.rect.y, n.rect.w, n.rect.h].map(Math.round), where: pathOf(n) }); });
  return { cat, tree, session: s, findings, count, texts };
}
