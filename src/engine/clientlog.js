// The client's own Content Log lines, and which of the tester's findings say the same thing. Messages that copy the
// client's words keep them as a prefix and may add an explanation after it; this takes the client's part back out.
// Line prefixes in a saved log ("12:00:01[UI][error]-") are dropped before comparing.

// Each pattern matches the part of a finding (or a log line) that the client prints, from the start. They follow the
// format strings in the client's code (bedrock-research native-binary/json-ui-1.26.70.3/messages.json); a tester
// finding may add its own explanation after the client's words.
const Q = "'[^']*'";
export const CLIENT_FORMATS = [
  new RegExp(`^JSON UI control name could not be resolved: ${Q} \\(referenced by control ${Q}\\)`),
  new RegExp(`^UI control reference not found: ${Q}`),
  /^Type not specified \(or @-base not found\) for control: \S+/,
  new RegExp(`^Type ${Q} not recognized for control: \\S+`),
  new RegExp(`^Unrecognized renderer: (?:${Q}|\\S+)`),
  new RegExp(`^Expected variable not found in ancestor tree: (?:${Q}|\\S+)`),
  /^JSON UI parse failure: (?:Must define (?:state_controls as an array|'images' as an array|a binding name|a collection name for the binding|a source property name in the binding|a target property name in the binding)!|Must define bindings as an array\.|Invalid anim reference!|resolve_ancestor_scope and resolve_sibling_scope cannot both be set!|The factory name should not be empty!|factory_variables should all be strings of json variables created higher up the tree\.|Expected an array for property 'focus_mapping'\.|Expected an object inside array for property 'focus_mapping'\.|Expected a focus identifier\.|(?:Up|Down|Left|Right) Override set to blank string\. This is redundant as blank strings imply no override\.|Expected a focus direction override\.|Expected a string for '(?:backup_)?font_type'\.|The # sign cannot be used without quotes around it|Invalid expression\.)/,
  /^JSON UI parse failure: Unterminated string in expression: '.*'(?=$|\. )/,
  /^JSON UI parse failure - expected (?:a string|an object)\./,
  /^Unrecognized mapping type String: \S*/,
  new RegExp(`^JSON UI binding loop detected: View bindings on property ${Q} form a cycle`),
  /^Data bindings must have at least one property to bind!/,
  new RegExp(`^JSON UI unrecognized anchor or alignment value: ${Q}`),
  /^Dangling number \(no % or px in Size\)/,
  /^JSON UI unsolvable layout rule set for controls: '[^']*'(?:, '[^']*')*(?:, \.\.\.)?/,
  /^Unknown properties found in def\[[^\]]*\] from namespace\[[^\]]*\](?: - Unknown property \[[^\]]*\])*/,
  new RegExp(`^(?:Failed to resolve companion texture info for ${Q}\\. The texture's nine-slice insets and base size will not be populated\\.|Companion texture info for ${Q} does not contain nine-slice insets\\. The texture's nine-slice insets will not be populated\\.)`),
];

export function clientPart(msg) {
  for (const re of CLIENT_FORMATS) {
    const m = String(msg).match(re);
    if (m) return m[0].trim();
  }
  return null;
}

// Before its message the client writes the context it was in, each part followed by " | ": "UI Control: <name>" for
// each control whose children were being made, "On Control Path: /screen/.../name" while one control was made, or
// "UI Control Key: <key>" while a child key is read (golden unset-variable-base), or "Unknown_Scope" (NB-442). The comparison is on the message alone.
export function stripContext(text) {
  let s = String(text);
  for (;;) {
    const m = s.match(/^(?:UI Control: [^|]*|UI Control Key: [^|]*|On Control Path: [^|]*|Unknown_Scope) \| /);
    if (!m) return s;
    s = s.slice(m[0].length);
  }
}

// Content Log text to [{ level, text }]. Keeps the UI lines and the Json lines (where "Dangling number" goes, NB-441),
// joins the "- Unknown property [x]" lines to the block that opens them, or keeps every line when none is tagged.
export function parseContentLog(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    const m = line.match(/\[(UI|Json)\]\[(error|warning|warn|info)\]\s*-\s*(.*)$/i);
    if (m) out.push({ level: m[2].toLowerCase().startsWith('warn') ? 'warn' : m[2].toLowerCase(), area: m[1], text: stripContext(m[3].trim()).replace(/%%/g, '%') });
    else if (out.length && /^- Unknown property \[/.test(line)) out[out.length - 1].text += ` ${line}`;
  }
  if (out.length) return out;
  return lines.map((text) => ({ level: null, text: stripContext(text.replace(/^\S*\[[^\]]+\](\[[^\]]+\])?\s*-\s*/, '')) }));
}

// Compares the tester's findings with log lines, as sets of distinct client messages (the client logs a problem
// once per control and per build, so counts depend on how often a screen was opened).
export function compareLog(findings, logLines) {
  const said = new Map();
  for (const d of findings) {
    const c = clientPart(d.msg);
    if (c && !said.has(c)) said.set(c, d);
  }
  const logged = new Map();
  for (const l of logLines) { const k = clientPart(l.text) || l.text; if (!logged.has(k)) logged.set(k, l.level ?? null); }
  const matched = [...logged.keys()].filter((x) => said.has(x));
  const missing = [...logged.keys()].filter((x) => !said.has(x)); // the client said it, the tester did not
  const extra = [...said.keys()].filter((x) => !logged.has(x)); // the tester says the client would, but it did not
  // the same message at another level: the tester calls a warning an error, or the other way round
  const level = matched.filter((x) => logged.get(x) && said.get(x).level !== logged.get(x)).map((x) => ({ msg: x, tester: said.get(x).level, client: logged.get(x) }));
  return { matched, missing, extra, level };
}
