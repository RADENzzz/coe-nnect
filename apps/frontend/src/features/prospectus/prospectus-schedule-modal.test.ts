import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (relative: string) =>
  readFileSync(new URL(`../../../../../${relative}`, import.meta.url), 'utf8');

test('detail drawer exposes a prominent Edit schedule button', () => {
  const panel = read('apps/frontend/src/features/prospectus/components/ProspectusDetailPanel.tsx');
  assert.match(panel, /onEditSchedule\?: \(\) => void/);
  assert.match(panel, /Edit schedule/);
  assert.doesNotMatch(panel, /type Tab/);
  assert.doesNotMatch(panel, /ScheduleTab/);
  assert.doesNotMatch(panel, /onSaveSessions/);
});

test('page mounts the focused modal and invalidates prospectus-all', () => {
  const page = read('apps/frontend/src/features/prospectus/ProspectusPage.tsx');
  const modal = read('apps/frontend/src/features/prospectus/components/ProspectusScheduleModal.tsx');
  assert.match(page, /scheduleTarget/);
  assert.match(page, /<ProspectusScheduleModal/);
  assert.match(page, /updateScheduleMutation\.mutateAsync\(\{ id, patch \}\)/);
  assert.match(
    page,
    /const updateScheduleMutation = useMutation\(\{[\s\S]*?onSuccess:\s*\(\)\s*=>\s*invalidateAfterProspectusChange\(\),[\s\S]*?\}\);/,
  );
  assert.match(modal, /minuteOptions\(/);
  assert.match(modal, /Exact minutes/);
  assert.match(modal, /buildMeetingPatternPatch\(draft, original\)/);
  assert.match(modal, /formatDurationLabel\(minutes\)/);
  assert.doesNotMatch(modal, /\{minutes\} min/);
});

test('entry modal uses placement and review only', () => {
  const form = read('apps/frontend/src/features/prospectus/components/ProspectusFormModal.tsx');
  assert.doesNotMatch(form, /const isWizard = !editing/);
  assert.doesNotMatch(form, /label: 'Schedule'/);
  assert.doesNotMatch(form, /function ScheduleStep/);
  assert.doesNotMatch(form, /Meeting Pattern/);
  assert.doesNotMatch(form, /lectureMinutesPerSession/);
  assert.doesNotMatch(form, /labMinutesPerSession/);
  assert.match(form, /label: 'Placement'/);
  assert.match(form, /label: 'Review'/);
  assert.match(form, /renderStep\(stepIdx\)/);
});
