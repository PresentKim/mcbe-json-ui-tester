// Every rule the tester cites has to be a rule of the guide (PresentKim/bedrock-research), as data/rules.json has it.
// Refresh the snapshot with: node tools/sync-rules.mjs <bedrock-research dir>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { citedIds } from '../tools/sync-rules.mjs';

const snapshot = JSON.parse(fs.readFileSync(new URL('../data/rules.json', import.meta.url), 'utf8'));

test('every cited rule ID is a rule of the guide', () => {
  const missing = [...citedIds()].filter(([id]) => !snapshot.rules[id]).map(([id, files]) => `${id} (${[...files].join(', ')})`);
  assert.deepEqual(missing, []);
});

test('the snapshot names the bedrock-research commit it came from', () => {
  assert.equal(snapshot.source.repo, 'PresentKim/bedrock-research');
  assert.match(snapshot.source.commit, /^[0-9a-f]{40}$/);
});
