import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function run(status, ...args) {
  const result = spawnSync(process.execPath, ['cli.mjs', '--json', ...args], { encoding: 'utf8' });
  assert.equal(result.status, status, result.stderr + result.stdout);
  assert.equal(result.stderr, '');
  const data = JSON.parse(result.stdout);
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.exitCode, status);
  return data;
}

const sample = ['--sample', '--root', 'demo.playground'];

test('discover definitions and inspect a sample with localized rule explanations', () => {
  const { roots } = run(0, '--sample', '--list-roots');
  assert.equal(roots.find(r => r.id === sample[2]).path, 'ui/demo.json');
  const report = run(0, ...sample, '--explain', '--ui-lang', 'ko');
  assert.ok(report.labels.length && report.controls);
  assert.match(report.explanations['EXP-16'], /[가-힣]/);
  assert.ok(report.findings.some(d => d.origin === 'pack' && d.ruleIds.includes('EXP-16')));
  assert.ok(report.summary.pack.warn > 0);
});

test('warning threshold gates only pack findings', () => {
  run(1, ...sample, '--fail-on', 'warn');
  const report = run(0, '--vanilla', 'test/golden/missing-base/pack', '--pack', 'test/golden/default-size/pack',
    '--root', 'golden_missing_base.root', '--fail-on', 'warn');
  assert.ok(report.summary.vanilla.warn > 0);
  assert.equal(report.summary.pack.warn, 0);
});

test('missing roots keep catalog diagnostics in the JSON error response', () => {
  const report = run(2, '--sample', '--root', 'missing.screen');
  assert.equal(report.error.code, 'ROOT_NOT_FOUND');
  assert.ok(report.findings.some(d => d.ruleIds.includes('FILE-01')));
});

test('invalid inputs produce one JSON document without a stack trace', () => {
  for (const args of [['--unknown'], ['--root'], ['--pack', './nonexistent', '--list-roots'],
    [...sample, '--w', '0'], [...sample, '--host', 'typo'], [...sample, '--fail-on', 'wa rn']]) {
    const { error } = run(2, ...args);
    assert.ok(error.code && error.message);
  }
});

test('plain help succeeds and does not leak module source', () => {
  const result = spawnSync(process.execPath, ['cli.mjs', '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--list-roots/);
  assert.doesNotMatch(result.stdout, /import fs/);
});
