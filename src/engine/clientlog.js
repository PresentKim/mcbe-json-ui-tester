// The client's own Content Log lines, and which of the tester's findings say the same thing. Messages that copy the
// client's words keep them as a prefix and may add an explanation after it; this takes the client's part back out.
// Line prefixes in a saved log ("12:00:01[UI][error]-") are dropped before comparing.

// Each pattern matches the part of a finding (or a log line) that the client prints, from the start.
export const CLIENT_FORMATS = [
  /^JSON UI control name could not be resolved: '[^']*' \(referenced by control '[^']*'\)/,
  /^UI control reference not found: '[^']*'/,
  /^Type not specified \(or @-base not found\) for control: \S+/,
  /^Type '[^']*' not recognized for control: \S+/,
  /^Unrecognized renderer: \S+/,
  /^Expected variable not found in ancestor tree: \S+/,
  /^Invalid expression: .+?(?= — |$)/,
  /^JSON UI parse failure.*$/,
  /^Must define a (?:binding name|source property name in the binding|target property name in the binding|collection name for the binding)!/,
  /^Must define bindings as an array\./,
  /^The factory name should not be empty!/,
  /^resolve_ancestor_scope and resolve_sibling_scope cannot both be true/,
];

export function clientPart(msg) {
  for (const re of CLIENT_FORMATS) {
    const m = String(msg).match(re);
    if (m) return m[0].trim();
  }
  return null;
}

// Content Log text to [{ level, text }]. Keeps only UI lines, or every line when none is tagged.
export function parseContentLog(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    const m = line.match(/\[UI\]\[(error|warning|warn|info)\]\s*-\s*(.*)$/i);
    if (m) out.push({ level: m[1].toLowerCase().startsWith('warn') ? 'warn' : m[1].toLowerCase(), text: m[2].trim() });
  }
  if (out.length) return out;
  return lines.map((text) => ({ level: null, text: text.replace(/^\S*\[[^\]]+\](\[[^\]]+\])?\s*-\s*/, '') }));
}

// Compares the tester's findings with log lines, as sets of distinct client messages (the client logs a problem
// once per control and per build, so counts depend on how often a screen was opened).
export function compareLog(findings, logLines) {
  const said = new Map();
  for (const d of findings) {
    const c = clientPart(d.msg);
    if (c && !said.has(c)) said.set(c, d);
  }
  const logged = new Set();
  for (const l of logLines) logged.add(clientPart(l.text) || l.text);
  const matched = [...logged].filter((x) => said.has(x));
  const missing = [...logged].filter((x) => !said.has(x)); // the client said it, the tester did not
  const extra = [...said.keys()].filter((x) => !logged.has(x)); // the tester says the client would, but it did not
  return { matched, missing, extra };
}
