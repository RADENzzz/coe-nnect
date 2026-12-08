import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');

test('schedule override approval requires an ok conflict check', () => {
  const page = read(
    'apps/frontend/src/features/approvals/ScheduleChangeApprovalsPage.tsx',
  );

  assert.match(
    page,
    /const canApprove =\s*request\.type !== 'schedule_override'\s*\|\|\s*request\.conflict\.state === 'ok'/,
  );
  assert.match(page, /disabled=\{submitting \|\| !canApprove\}/);
});

test('the detail explains why approval is unavailable for a non-ok check', () => {
  const page = read(
    'apps/frontend/src/features/approvals/ScheduleChangeApprovalsPage.tsx',
  );

  assert.match(
    page,
    /role="status"[\s\S]*warnings, conflicts, or an unknown check[\s\S]*before approval/i,
  );
});

test('the old conflict override control and payload field are absent', () => {
  const page = read(
    'apps/frontend/src/features/approvals/ScheduleChangeApprovalsPage.tsx',
  );
  const api = read('apps/frontend/src/api/idp.api.ts');

  assert.doesNotMatch(
    page,
    /ackConflicts|onAckConflicts|acknowledgeConflicts|blocking conflicts and still want to approve/,
  );
  assert.doesNotMatch(api, /acknowledgeConflicts/);
});

test('rejection remains available for a pending schedule override', () => {
  const page = read(
    'apps/frontend/src/features/approvals/ScheduleChangeApprovalsPage.tsx',
  );

  assert.match(
    page,
    /disabled=\{submitting\}\s+onClick=\{\(\) => onDecide\('rejected'\)\}/,
  );
});

test('Dean request success and filing failure feedback remain explicit', () => {
  const page = read(
    'apps/frontend/src/features/approvals/ScheduleChangeApprovalsPage.tsx',
  );

  assert.match(page, /result\.unfinalize\.filed/);
  assert.match(page, /A Dean unfinalize request was filed/);
  assert.match(page, /result\.unfinalize\.message/);
  assert.match(page, /could not be filed:/);
});
