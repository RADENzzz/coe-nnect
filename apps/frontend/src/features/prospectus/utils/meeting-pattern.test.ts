import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DURATION_PRESETS_MINUTES,
  buildMeetingPatternPatch,
  normalizeMeetingPatternDraft,
  validateMeetingPattern,
  type MeetingPatternDraft,
} from './meeting-pattern.ts';

test('accepts 60/90/120/150/180 minute presets', () => {
  for (const minutes of [60, 90, 120, 150, 180]) {
    assert.deepEqual(validateMeetingPattern({
      lectureSessionsPerWeek: 2, lectureMinutesPerSession: minutes,
      labSessionsPerWeek: 1, labMinutesPerSession: 180,
    }), []);
  }
});

test('rejects non-30-minute values and out-of-range sessions', () => {
  const errors = validateMeetingPattern({
    lectureSessionsPerWeek: 6, lectureMinutesPerSession: 95,
    labSessionsPerWeek: 0, labMinutesPerSession: 330,
  });
  assert.ok(errors.length >= 4);
});

test('exposes the shared duration presets', () => {
  assert.deepEqual([...DURATION_PRESETS_MINUTES], [60, 90, 120, 150, 180]);
});

test('builds a four-field patch and applies the lecture/lab defaults', () => {
  const draft: MeetingPatternDraft = {
    lectureSessionsPerWeek: 2,
    lectureMinutesPerSession: null,
    labSessionsPerWeek: undefined,
    labMinutesPerSession: undefined,
  };
  assert.deepEqual(buildMeetingPatternPatch(draft), {
    lectureSessionsPerWeek: 2,
    lectureMinutesPerSession: 60,
    labSessionsPerWeek: 1,
    labMinutesPerSession: 180,
  });
});

test('keeps valid minutes and drops unrelated draft keys from the patch', () => {
  const draft = {
    lectureSessionsPerWeek: 1,
    lectureMinutesPerSession: 240,
    labSessionsPerWeek: 3,
    labMinutesPerSession: 300,
    slotLabel: 'ignored',
  };
  assert.deepEqual(
    buildMeetingPatternPatch(draft as MeetingPatternDraft),
    {
      lectureSessionsPerWeek: 1,
      lectureMinutesPerSession: 240,
      labSessionsPerWeek: 3,
      labMinutesPerSession: 300,
    },
  );
  assert.deepEqual(Object.keys(buildMeetingPatternPatch(draft)).sort(), [
    'labMinutesPerSession',
    'labSessionsPerWeek',
    'lectureMinutesPerSession',
    'lectureSessionsPerWeek',
  ]);
});

test('normalizes hidden stored zeros so they cannot block saving', () => {
  const lectureOnly = normalizeMeetingPatternDraft(
    {
      lectureSessionsPerWeek: 2,
      lectureMinutesPerSession: 90,
      labSessionsPerWeek: 0,
      labMinutesPerSession: 0,
    },
    { lecture: true, lab: false },
  );
  assert.deepEqual(lectureOnly, {
    lectureSessionsPerWeek: 2,
    lectureMinutesPerSession: 90,
    labSessionsPerWeek: 1,
    labMinutesPerSession: 180,
  });
  assert.deepEqual(validateMeetingPattern(lectureOnly), []);
  assert.deepEqual(buildMeetingPatternPatch(lectureOnly), lectureOnly);

  const labOnly = normalizeMeetingPatternDraft(
    {
      lectureSessionsPerWeek: 0,
      lectureMinutesPerSession: 0,
      labSessionsPerWeek: 2,
      labMinutesPerSession: 120,
    },
    { lecture: false, lab: true },
  );
  assert.deepEqual(labOnly, {
    lectureSessionsPerWeek: 1,
    lectureMinutesPerSession: 60,
    labSessionsPerWeek: 2,
    labMinutesPerSession: 120,
  });
  assert.deepEqual(validateMeetingPattern(labOnly), []);
  assert.deepEqual(buildMeetingPatternPatch(labOnly), labOnly);
});
