// Common machine-readable diagnostic fields for browser exports and headless runs.
export function diagnosticReport(findings, rules, locale = 'en') {
  const summary = { pack: { error: 0, warn: 0, info: 0 }, vanilla: { error: 0, warn: 0, info: 0 } };
  const rows = findings.map(d => {
    const origin = d.origin ?? 'pack';
    summary[origin][d.level]++;
    const ruleIds = [...new Set(String(d.msg).match(/\b[A-Z]{2,4}-\d{2,3}\b/g) || [])];
    return { ...d, origin, ruleIds };
  });
  const report = { schemaVersion: 1, summary, findings: rows };
  if (rules) {
    const ids = new Set(rows.flatMap(d => d.ruleIds));
    report.explanations = Object.fromEntries([...ids].filter(id => rules[id]).map(id => [id, rules[id][locale]]));
  }
  return report;
}
