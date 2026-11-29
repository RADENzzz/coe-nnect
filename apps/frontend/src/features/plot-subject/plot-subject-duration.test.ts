import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  formatMeetingMinutes,
  isDurationMatch,
  meetingMinutes,
  resolvePlotEndTime,
  resolveProspectusMinutes,
} from './plot-subject-duration.ts';

const read = (relative: string) =>
  readFileSync(new URL(`../../../../../${relative}`, import.meta.url), 'utf8');

test('resolves the lab duration from the subject option', () => {
  assert.equal(
    resolveProspectusMinutes(
      { lectureMinutesPerSession: 90, labMinutesPerSession: 120 },
      'laboratory',
    ),
    120,
  );
});

test('resolves the lecture duration from the subject option', () => {
  assert.equal(
    resolveProspectusMinutes(
      { lectureMinutesPerSession: 90, labMinutesPerSession: 120 },
      'lecture',
    ),
    90,
  );
});

test('uses the lecture and lab defaults when prospectus minutes are missing or invalid', () => {
  assert.equal(resolveProspectusMinutes({}, 'lecture'), 60);
  assert.equal(resolveProspectusMinutes({}, 'laboratory'), 180);
  assert.equal(
    resolveProspectusMinutes(
      { lectureMinutesPerSession: 95, labMinutesPerSession: 330 },
      'lecture',
    ),
    60,
  );
  assert.equal(
    resolveProspectusMinutes(
      { lectureMinutesPerSession: 95, labMinutesPerSession: 330 },
      'laboratory',
    ),
    180,
  );
});

test('uses the configured scheduling fallback when prospectus minutes are missing or invalid', () => {
  const fallback = { lectureMinutes: 90, labMinutes: 120 };
  assert.equal(resolveProspectusMinutes({}, 'lecture', fallback), 90);
  assert.equal(resolveProspectusMinutes({}, 'laboratory', fallback), 120);
  assert.equal(
    resolveProspectusMinutes(
      { lectureMinutesPerSession: 95, labMinutesPerSession: 330 },
      'lecture',
      fallback,
    ),
    90,
  );
  assert.equal(
    resolveProspectusMinutes(
      { lectureMinutesPerSession: 95, labMinutesPerSession: 330 },
      'laboratory',
      fallback,
    ),
    120,
  );
});

test('has no resolved duration without a selected subject', () => {
  assert.equal(resolveProspectusMinutes(undefined, 'lecture'), undefined);
  assert.equal(resolveProspectusMinutes(null, 'laboratory'), undefined);
});

test('seeds an exact 30-minute end time', () => {
  assert.equal(
    resolvePlotEndTime('08:00', 150, '09:30', [
      '08:00',
      '08:30',
      '09:00',
      '09:30',
      '10:00',
      '10:30',
    ]),
    '10:30',
  );
});

test('falls back when the duration is not on the grid', () => {
  assert.equal(
    resolvePlotEndTime('08:00', 95, '09:30', [
      '08:00',
      '08:30',
      '09:00',
      '09:30',
    ]),
    '09:30',
  );
});

test('falls back when the duration would run past the grid', () => {
  assert.equal(
    resolvePlotEndTime('18:00', 180, '19:00', [
      '18:00',
      '18:30',
      '19:00',
    ]),
    '19:00',
  );
});

test('falls back when no duration is resolved', () => {
  assert.equal(
    resolvePlotEndTime('08:00', undefined, '09:30', [
      '08:00',
      '08:30',
      '09:30',
    ]),
    '09:30',
  );
});

test('matches a start/end pair only when it has the resolved duration', () => {
  assert.equal(meetingMinutes('08:00', '09:30'), 90);
  assert.equal(meetingMinutes('09:30', '08:00'), undefined);
  assert.equal(isDurationMatch('08:00', '09:30', 90), true);
  assert.equal(isDurationMatch('08:00', '10:00', 90), false);
  assert.equal(isDurationMatch('08:00', '09:30', undefined), false);
});

test('formats meeting minutes for the modal helper text', () => {
  assert.equal(formatMeetingMinutes(60), '1h');
  assert.equal(formatMeetingMinutes(90), '1h 30m');
  assert.equal(formatMeetingMinutes(180), '3h');
  assert.equal(formatMeetingMinutes(undefined), null);
});

test('edit mode preserves the stored duration when start time changes', () => {
  const source = read(
    'apps/frontend/src/features/plot-subject/PlotSubjectModal.tsx',
  );
  assert.match(source, /endTime: editing\.endTime/);
  assert.match(source, /meetingMinutes\(editing\.startTime, editing\.endTime\)/);
  assert.match(source, /storedEditMinutes/);
  assert.doesNotMatch(source, /if \(isEditMode\) return;\s*\n\s*if \(!open \|\| !form\.subjectId\) return;/);
});

test('create flow shows the resolved duration in helper text', () => {
  const source = read(
    'apps/frontend/src/features/plot-subject/PlotSubjectModal.tsx',
  );
  assert.match(source, /Meeting duration:/);
  assert.match(source, /formatMeetingMinutes\(/);
  assert.match(source, /meetingMinutes\(editing\.startTime, editing\.endTime\)/);
});

test('create mode rejects mismatched end times through the shared feedback API', () => {
  const source = read(
    'apps/frontend/src/features/plot-subject/PlotSubjectModal.tsx',
  );
  assert.match(source, /isDurationMatch\(/);
  assert.match(source, /End time must match the prospectus meeting duration\./);
  assert.match(source, /feedback\.failed\(/);
  assert.doesNotMatch(source, /\b(alert|confirm|prompt)\s*\(/);
});
