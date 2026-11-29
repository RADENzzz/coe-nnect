import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (relative: string) =>
  readFileSync(new URL(`../../../../../${relative}`, import.meta.url), 'utf8');

test('detail drawer exposes a prominent Edit schedule button', () => {
  const panel = read('apps/frontend/src/features/prospectus/components/ProspectusDetailPanel.tsx');
  assert.match(panel, /onEditSchedule\?: \(\) => void/);
  assert.match(panel, /Edit schedule/);
});

test('page mounts the focused modal and invalidates prospectus-all', () => {
  const page = read('apps/frontend/src/features/prospectus/ProspectusPage.tsx');
  assert.match(page, /scheduleTarget/);
  assert.match(page, /<ProspectusScheduleModal/);
  assert.match(page, /invalidateAfterProspectusChange\(\)/);
});
