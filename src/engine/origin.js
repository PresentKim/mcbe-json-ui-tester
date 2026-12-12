// Which findings come from vanilla itself. The client logs vanilla's own problems with or without a pack, so a
// finding that a vanilla-only build of the same screen also gives is vanilla's, not the pack's. Matching is by
// level, message and place, one for one, so a pack that adds a second copy of a vanilla problem still sees it.
export function markOrigin(findings, vanillaFindings) {
  const key = (d) => `${d.level}\u0000${d.msg}\u0000${d.where || ''}`;
  const left = new Map();
  for (const d of vanillaFindings) left.set(key(d), (left.get(key(d)) || 0) + 1);
  for (const d of findings) {
    const n = left.get(key(d)) || 0;
    d.origin = n > 0 ? 'vanilla' : 'pack';
    if (n > 0) left.set(key(d), n - 1);
  }
  return findings;
}
