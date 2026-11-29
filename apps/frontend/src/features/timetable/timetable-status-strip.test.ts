import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const stripSource = readFileSync(
  new URL('./components/TimetableStatusStrip.tsx', import.meta.url),
  'utf8',
);

test('status strip renders compact workload and flag chips', () => {
  for (const token of [
    'TimetableStatusStripProps',
    'workload: TimetableWorkloadCounts | null',
    'missingSlots: number | null',
    'hiddenElectives: number',
    'onOpenCoverage',
    'onOpenWorkload',
    'Workload:',
    'on track',
    'no load',
    'slots not plotted',
    'elective fields hidden',
    'aria-label="Workload summary"',
    'aria-label="Prospectus coverage"',
    'role="group"',
    'flex-wrap',
    'min-h-8',
    'text-xs',
  ]) {
    assert.ok(stripSource.includes(token), `missing ${token}`);
  }

  for (const token of ['border-2', 'py-3', 'text-sm font-semibold']) {
    assert.equal(stripSource.includes(token), false, `still contains ${token}`);
  }
});

test('workload panel keeps detail out of the grid', () => {
  const panelSource = readFileSync(
    new URL('./components/WorkloadPanel.tsx', import.meta.url),
    'utf8',
  );

  for (const token of [
    'WorkloadPanelProps',
    'summary: TimetableWorkloadSummary | null',
    'role="dialog"',
    'aria-modal="true"',
    'aria-label="Faculty workload"',
    'createPortal',
    'Faculty load',
    'summary.total',
    'reportPath',
    'Workload report',
    'reports/workload',
  ]) {
    assert.ok(panelSource.includes(token), `missing ${token}`);
  }
});

test('timetable page computes scoped workload from designations', () => {
  const pageSource = readFileSync(
    new URL('./TimetablePage.tsx', import.meta.url),
    'utf8',
  );

  for (const token of [
    'fetchDesignations',
    'summarizeTimetableWorkload',
    'const workloadSummary',
    '!activeVersion',
    '!activeTerm',
    'schedules',
    'scopeDeptId',
    'workloadScopeFaculty',
  ]) {
    assert.ok(pageSource.includes(token), `missing ${token}`);
  }
});

test('timetable page replaces banners with compact status strip', () => {
  const pageSource = readFileSync(
    new URL('./TimetablePage.tsx', import.meta.url),
    'utf8',
  );

  for (const token of [
    '<TimetableStatusStrip',
    '<WorkloadPanel',
    'workload={workloadSummary}',
    'hiddenElectives={',
    'visibleUnresolved.length',
    'missingSlots={',
    'onOpenCoverage={() => setCoveragePanelOpen(true)}',
    'onOpenWorkload={() => setWorkloadPanelOpen(true)}',
    'data-tour="tt-header"',
    'data-tour="tt-filters"',
    'data-tour="tt-grid"',
  ]) {
    assert.ok(pageSource.includes(token), `missing ${token}`);
  }

  for (const token of [
    'showCoveragePill',
    'showCoverageBanner',
    'hidden from plotting',
    'prospectus slot',
    'View list',
    'Fill fields',
  ]) {
    assert.equal(pageSource.includes(token), false, `still contains ${token}`);
  }
});

test('focus plotting shows a compact workload line', () => {
  const focusSource = readFileSync(
    new URL('./components/PlotFocusMode.tsx', import.meta.url),
    'utf8',
  );
  const pageSource = readFileSync(
    new URL('./TimetablePage.tsx', import.meta.url),
    'utf8',
  );

  for (const token of [
    'TimetableWorkloadCounts',
    'workloadSummary?: TimetableWorkloadCounts | null',
    'Workload:',
    'on track',
  ]) {
    assert.ok(focusSource.includes(token), `missing focus token ${token}`);
  }

  assert.ok(
    pageSource.includes('workloadSummary={workloadSummary}'),
    'missing focus workload prop',
  );
});

test('workload counts are color coded and no-load faculty are visible', () => {
  const stripSource = readFileSync(
    new URL('./components/TimetableStatusStrip.tsx', import.meta.url),
    'utf8',
  );
  const panelSource = readFileSync(
    new URL('./components/WorkloadPanel.tsx', import.meta.url),
    'utf8',
  );
  const focusSource = readFileSync(
    new URL('./components/PlotFocusMode.tsx', import.meta.url),
    'utf8',
  );

  const cases = [
    [
      'strip',
      stripSource,
      ['text-red-700', 'text-amber-700', 'text-emerald-700', 'text-slate-500'],
    ],
    [
      'panel',
      panelSource,
      [
        'bg-red-500',
        'bg-amber-500',
        'bg-emerald-500',
        'bg-slate-400',
        'text-slate-500',
      ],
    ],
    [
      'focus',
      focusSource,
      [
        'text-red-700',
        'text-amber-700',
        'text-emerald-700',
        'text-slate-500',
        'no load',
      ],
    ],
  ] as const;

  for (const [label, source, tokens] of cases) {
    for (const token of tokens) {
      assert.ok(source.includes(token), `missing ${label} token ${token}`);
    }
  }
});

test('workload drawer lists every faculty load with colored hours', () => {
  const panelSource = readFileSync(
    new URL('./components/WorkloadPanel.tsx', import.meta.url),
    'utf8',
  );

  for (const token of [
    'Faculty load',
    'summary.rows',
    'assignedHours',
    'requiredHours',
    'formatHours',
    'STATUS_RANK',
    'STATUS_COLOR',
    'localeCompare',
    'text-red-700',
    'text-amber-700',
    'text-emerald-700',
    'text-slate-500',
    "idle: 'text-slate-500'",
    'Number.isInteger(value)',
    'value.toFixed(1)',
    'overflow-y-auto',
    'Workload report',
  ]) {
    assert.ok(panelSource.includes(token), `missing panel token ${token}`);
  }

  assert.ok(!panelSource.includes('needsReview'), 'partial review list remains');
  assert.ok(!panelSource.includes('idleFaculty'), 'partial no-load list remains');
});
