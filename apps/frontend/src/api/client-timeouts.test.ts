import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const client = readFileSync(new URL('client.ts', import.meta.url), 'utf8');

test('heavy timetable endpoints get timeout headroom', () => {
  assert.ok(
    client.includes('\\/auto-generate\\/confirm/, 300_000'),
    'auto-generate confirm must get 300s',
  );
  assert.ok(
    client.includes('\\/draft-snapshots/, 180_000'),
    'draft snapshots must get 180s',
  );
  assert.ok(
    client.includes('\\/published-versions\\/.*\\/(preflight|reuse)/, 180_000'),
    'published version preflight/reuse must get 180s',
  );
  assert.ok(
    client.includes('\\/solve(\\?|$)/, 150_000'),
    'solve timeout must stay 150s',
  );
  assert.ok(
    client.includes('\\/extract(\\?|$)/, 120_000'),
    'extract timeout must stay 120s',
  );
});
