import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) =>
  readFileSync(new URL('../../../../' + path, import.meta.url), 'utf8');

const page = read('apps/frontend/src/features/prospectus/ProspectusPage.tsx');
const panel = read(
  'apps/frontend/src/features/prospectus/components/ProspectusDetailPanel.tsx',
);

test('prospectus page renders one Sessions/wk column after Units', () => {
  assert.match(page, /formatSessionsPerWeek\(e\)/);

  const unitsAt = page.indexOf("key: 'units'");
  const sessionsAt = page.indexOf("key: 'sessionsPerWeek'");
  const typeAt = page.indexOf("key: 'type'");

  assert.ok(unitsAt >= 0 && sessionsAt > unitsAt && typeAt > sessionsAt);
  assert.match(page, /header: 'Sessions\/wk'/);
  assert.match(page, /cardVariant: 'mono'/);
});

test('prospectus page no longer owns the two-field save mutation', () => {
  assert.doesNotMatch(page, /updateSessionsMutation/);
  assert.doesNotMatch(page, /onSaveSessions=/);
  assert.match(page, /updateScheduleMutation\.mutateAsync\(\{ id, patch \}\)/);
  assert.match(page, /<ProspectusScheduleModal/);
});

test('detail panel has no local meeting editor but keeps the focused action', () => {
  assert.doesNotMatch(panel, /onSaveSessions/);
  assert.doesNotMatch(panel, /SESSION_LIMITS/);
  assert.doesNotMatch(panel, /useState<SessionsPerWeekPatch>/);
  assert.doesNotMatch(panel, /buildSessionsPerWeekPatch\(draft\)/);
  assert.doesNotMatch(panel, /Save changes/);
  assert.match(panel, /Edit schedule/);
  assert.match(panel, /disabled=\{!onEditSchedule\}/);
  assert.doesNotMatch(panel, /updateProspectus\(/);
});
