// The client's own Content Log against the tester, case by case (test/golden/README.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeScreen } from '../src/engine/analyze.js';
import { parseContentLog, compareLog } from '../src/engine/clientlog.js';
import { walk } from '../src/engine/bind.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'golden');
const readTree = (root) => {
  const files = {};
  const visit = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = `${rel}/${e.name}`; if (e.isDirectory()) visit(path.join(d, e.name), r); else files[r.slice(1)] = fs.readFileSync(path.join(d, e.name), 'utf8'); } };
  visit(root, '');
  return files;
};

for (const name of fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
  const caseDir = path.join(dir, name);
  const c = JSON.parse(fs.readFileSync(path.join(caseDir, 'case.json'), 'utf8'));
  const logFile = path.join(caseDir, 'content-log.txt');
  const hasLog = fs.existsSync(logFile);
  const measured = hasLog || !!c.measured;
  test(`golden ${name}: ${c.what}`, { skip: measured ? false : 'not measured in the client yet' }, () => {
    const r = analyzeScreen({ packs: [{ name, files: readTree(path.join(caseDir, 'pack')) }], root: c.root });
    assert.ok(!r.missing, `${c.root} is not defined`);
    if (hasLog) {
      const cmp = compareLog(r.findings, parseContentLog(fs.readFileSync(logFile, 'utf8')));
      assert.deepEqual(cmp.missing.sort(), (c.known_missing || []).map((k) => k.line ?? k).sort(), 'client lines the tester does not give');
      assert.deepEqual(cmp.extra.sort(), (c.known_extra || []).map((k) => k.line ?? k).sort(), 'tester lines the client did not print');
    }
    const widthsFile = path.join(caseDir, 'widths.json');
    if (fs.existsSync(widthsFile)) {
      const want = JSON.parse(fs.readFileSync(widthsFile, 'utf8'));
      const got = {};
      walk(r.tree, (n) => { if (n.name in want) got[n.name] = Math.round(n.rect?.w ?? NaN); });
      assert.deepEqual(got, want, 'widths the client drew');
    }
    const labelsFile = path.join(caseDir, 'labels.json');
    if (fs.existsSync(labelsFile)) {
      const want = JSON.parse(fs.readFileSync(labelsFile, 'utf8'));
      const got = {};
      walk(r.tree, (n) => { if (n.name in want) got[n.name] = n.eff?.text ?? ''; });
      assert.deepEqual(got, want, 'label text the client drew');
    }
  });
}
