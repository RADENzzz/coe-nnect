import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');

test('schedule drawer files publish requests and shows the Dean response', () => {
  const source = read(
    'apps/frontend/src/features/timetable/components/ScheduleDetailDrawer.tsx',
  );

  assert.match(source, /const STATUS_OPTIONS = \['draft', 'review', 'finalized'\] as const/);
  assert.match(source, /published: 'Published'/);
  assert.match(source, /entry\.status !== 'published'/);
  assert.match(source, /fetchSchedulePublishRequest/);
  assert.match(source, /createPublishRequest/);
  assert.match(source, /Request publish approval/);
  assert.match(source, /Publish approval pending/);
  assert.match(source, /Dean note/);
  assert.match(source, /\['schedule-publish-request', entry\?\.id\]/);
  assert.match(source, /feedback\.success\(/);
  assert.doesNotMatch(source, /alert\(|confirm\(|prompt\(/);
  assert.doesNotMatch(source, /const \[publishError, setPublishError\]/);

  assert.match(source, /fetchScheduleChangeRequest/);
  assert.match(source, /\['schedule-change-request', entry\?\.id\]/);
  assert.match(source, /Request change pending/);
  assert.match(source, /Dean approved the change request/);
  assert.match(source, /Dean note/);
  assert.match(source, /RequestChangeModal/);
  assert.match(source, /\['schedule-change-requests'\]/);
  assert.doesNotMatch(source, /window\.alert|window\.confirm|window\.prompt/);
});

test('publication stays behind the approval flow and rejections stay visible', () => {
  const source = read(
    'apps/frontend/src/features/timetable/components/ScheduleDetailDrawer.tsx',
  );
  const api = read('apps/frontend/src/api/schedule.api.ts');
  const plot = read(
    'apps/frontend/src/features/plot-subject/PlotSubjectModal.tsx',
  );

  assert.match(
    api,
    /export type EditableScheduleStatus = 'draft' \| 'review' \| 'finalized';/,
  );
  const statusUpdater = api.slice(
    api.indexOf('export async function updateScheduleStatus'),
  );
  assert.match(statusUpdater, /status: EditableScheduleStatus/);
  assert.doesNotMatch(statusUpdater.slice(0, 200), /'published'/);

  assert.match(
    source,
    /const handleStatusChange = \(newStatus: EditableScheduleStatus\)/,
  );
  assert.doesNotMatch(source, /statusMutation\.mutate\(newStatus as any\)/);
  assert.doesNotMatch(
    source,
    /publishRequest\?\.status === 'rejected' && entry\.status === 'draft'/,
  );
  assert.match(source, /Dean note — previous publish request/);
  assert.match(source, /Cancel finalization/);
  assert.match(source, /updateScheduleStatus\(entry!\.id, 'draft'\)/);
  assert.match(source, /Finalization cancelled/);

  assert.doesNotMatch(
    plot,
    /updateScheduleStatus|createPublishRequest|'published'/,
  );
});

test('schedule workflow controls lead the drawer and preserve existing access rules', () => {
  const source = read(
    'apps/frontend/src/features/timetable/components/ScheduleDetailDrawer.tsx',
  );
  const workflowStart = source.indexOf('aria-label="Schedule workflow"');
  const scrollStart = source.indexOf('overflow-y-auto');
  const subjectDetailsStart = source.indexOf('{entry.subjectCode}');
  const statusControlStart = source.indexOf('<select');
  const workflow = source.slice(workflowStart, scrollStart);
  const workflowStatusesStart = source.indexOf('const WORKFLOW_STATUSES = [');
  const workflowStatusesEnd = source.indexOf('] as const;', workflowStatusesStart);
  const workflowStatuses = source.slice(
    workflowStatusesStart,
    workflowStatusesEnd,
  );

  assert.ok(workflowStart >= 0);
  assert.ok(scrollStart > workflowStart);
  assert.ok(subjectDetailsStart > scrollStart);
  assert.ok(statusControlStart > workflowStart && statusControlStart < scrollStart);
  assert.match(
    workflowStatuses,
    /value: 'draft', label: 'Draft'[\s\S]*value: 'review', label: 'In Review'[\s\S]*value: 'finalized', label: 'Finalized'[\s\S]*value: 'published', label: 'Published'/,
  );
  assert.match(workflow, /WORKFLOW_STATUSES\.map/);
  assert.match(workflow, /\{step\.label\}/);
  assert.match(workflow, /Current status/);
  assert.match(source, /STATUS_OPTIONS = \['draft', 'review', 'finalized'\] as const/);
  assert.doesNotMatch(
    source,
    /STATUS_OPTIONS\s*=\s*\[[^\]]*'published'/,
  );
  assert.match(source, /Request publish approval/);
  assert.match(source, /Request unfinalize/);
  assert.match(source, /requestPending \|\|[\s\S]*publishPending/);
  assert.match(source, /const writable = !readOnly && !isForeignEntry/);
  assert.match(source, /disabled=\{statusMutation\.isPending \|\| locked\}/);
  assert.match(source, /label="Section"/);
  assert.match(source, /onClick=\{handleDeleteClick\}/);
  assert.match(source, /onClick=\{\(\) => onEdit\(entry\)\}/);
  assert.match(source, /feedback\.success\(/);
});
