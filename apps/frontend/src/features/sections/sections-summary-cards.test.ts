import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL(
    '../../../../../apps/frontend/src/features/sections/SectionsPage.tsx',
    import.meta.url,
  ),
  'utf8',
);

test('removes the upper section summary cards and keeps the year/table controls', () => {
  assert.ok(!source.includes('<StatCard'), 'summary cards are removed');
  assert.ok(source.includes('By year'), 'year filters remain');
  assert.ok(source.includes('<ResponsiveTable'), 'sections table remains');
  assert.ok(source.includes('programFilter'), 'program filter remains');
  assert.ok(source.includes('statusFilter'), 'status filter remains');
  assert.ok(source.includes('debouncedSearch'), 'search filter remains');
});
