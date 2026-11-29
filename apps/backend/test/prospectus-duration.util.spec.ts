import {
  buildExpectedDurationMap,
  expectedDurationKey,
  resolveLabMinutes,
  resolveLectureMinutes,
  selectDurationRow,
} from '../src/modules/scheduling/services/prospectus-duration.util';
import type {
  DurationFallback,
  DurationRow,
} from '../src/modules/scheduling/services/prospectus-duration.util';

const fallback: DurationFallback = { lectureMinutes: 60, labMinutes: 180 };

describe('prospectus duration resolver', () => {
  test('uses valid prospectus minutes', () => {
    expect(
      resolveLectureMinutes({ lectureMinutesPerSession: 90 }, fallback),
    ).toBe(90);
    expect(resolveLabMinutes({ labMinutesPerSession: 120 }, fallback)).toBe(
      120,
    );
  });

  test('falls back for non-30-minute or out-of-range values', () => {
    expect(
      resolveLectureMinutes({ lectureMinutesPerSession: 95 }, fallback),
    ).toBe(60);
    expect(resolveLabMinutes({ labMinutesPerSession: 330 }, fallback)).toBe(
      180,
    );
  });

  test('prefers an exact program/year/semester row', () => {
    const rows: DurationRow[] = [
      {
        prospectusId: 'p1',
        subjectId: 's1',
        programId: 'a',
        yearLevel: 1,
        semester: '1st',
        lectureMinutesPerSession: 90,
      },
      {
        prospectusId: 'p2',
        subjectId: 's1',
        programId: 'b',
        yearLevel: 2,
        semester: '2nd',
        lectureMinutesPerSession: 120,
      },
    ];
    expect(
      selectDurationRow(rows, {
        subjectId: 's1',
        programId: 'b',
        yearLevel: 2,
        semester: '2nd',
      })?.prospectusId,
    ).toBe('p2');
  });

  test('builds expected duration keys deterministically regardless of input order', () => {
    const rows: DurationRow[] = [
      {
        prospectusId: 'p2',
        subjectId: 's1',
        programId: 'b',
        yearLevel: 2,
        semester: '2nd',
        lectureMinutesPerSession: 150,
        labMinutesPerSession: 180,
      },
      {
        prospectusId: 'p1',
        subjectId: 's1',
        programId: 'a',
        yearLevel: 1,
        semester: '1st',
        lectureMinutesPerSession: 90,
        labMinutesPerSession: 120,
      },
    ];
    const map = buildExpectedDurationMap(rows, fallback);
    expect(map.get(expectedDurationKey('s1', 'lecture'))).toBe(90);
    expect(map.get(expectedDurationKey('s1', 'laboratory'))).toBe(120);

    const reversed = buildExpectedDurationMap([...rows].reverse(), fallback);
    expect(reversed.get(expectedDurationKey('s1', 'lecture'))).toBe(90);
    expect(reversed.get(expectedDurationKey('s1', 'laboratory'))).toBe(120);
  });
});
