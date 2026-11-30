import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTimetableWorkload } from './timetable-workload.ts';

const faculty = (id: string, overrides: Record<string, unknown> = {}) => ({
  facultyId: id,
  firstName: `First${id}`,
  lastName: `Last${id}`,
  deptId: 'dept-1',
  designationId: null,
  requiredHours: 18,
  ...overrides,
});

const schedule = (
  facultyId: string,
  startTime?: string | null,
  endTime?: string | null,
) => ({ facultyId, startTime, endTime });

test('classifies load using clock hours and release time', () => {
  const result = summarizeTimetableWorkload(
    [
      faculty('1', { requiredHours: 8 }), // 12h vs 8h → over (>10)
      faculty('2'), // 9h vs 18h → under (<16)
      faculty('3', { designationId: 'd1' }), // 13h vs 18-4=14h → on track
      faculty('4'), // 0h → no load
    ],
    [
      schedule('1', '07:00', '19:00'),
      schedule('2', '08:00', '17:00'),
      schedule('3', '07:00', '20:00'),
    ],
    [{ designationId: 'd1', releaseHours: 4 }],
  );

  assert.deepEqual(
    {
      over: result.over,
      under: result.under,
      onTrack: result.onTrack,
      noLoad: result.noLoad,
      total: result.total,
    },
    { over: 1, under: 1, onTrack: 1, noLoad: 1, total: 4 },
  );
});

test('uses timeSlot when direct schedule times are absent', () => {
  const result = summarizeTimetableWorkload(
    [faculty('1')],
    [{ facultyId: '1', timeSlot: { startTime: '08:00', endTime: '12:00' } }],
    [],
  );

  assert.equal(result.rows[0].assignedHours, 4);
  assert.equal(result.rows[0].status, 'under');
});

test('floors required hours at zero after release', () => {
  const result = summarizeTimetableWorkload(
    [faculty('1', { requiredHours: 2, designationId: 'd1' })],
    [schedule('1', '08:00', '09:00')],
    [{ designationId: 'd1', releaseHours: 5 }],
  );

  // Raw 2 - 5 = -3 would classify 1h as under; flooring at 0 makes it on track.
  assert.equal(result.rows[0].requiredHours, 0);
  assert.equal(result.rows[0].status, 'full');
});

test('ignores schedules with no faculty id or missing times', () => {
  const result = summarizeTimetableWorkload(
    [faculty('1')],
    [
      schedule('', '08:00', '10:00'),
      schedule('1', null, '10:00'),
      schedule('1', '10:00', null),
    ],
    [],
  );

  assert.equal(result.rows[0].assignedHours, 0);
  assert.equal(result.rows[0].status, 'idle');
});

test('orders faculty needing review by distance from required', () => {
  const result = summarizeTimetableWorkload(
    [
      faculty('over', { requiredHours: 4 }), // 12h vs 4h → over, distance 8
      faculty('under'), // 3h vs 18h → under, distance 15
      faculty('ok', { requiredHours: 9 }), // 9h vs 9h → on track
    ],
    [
      schedule('over', '07:00', '19:00'),
      schedule('under', '08:00', '11:00'),
      schedule('ok', '08:00', '17:00'),
    ],
    [],
  );

  assert.deepEqual(
    result.needsReview.map((row) => row.facultyId),
    ['under', 'over'],
  );
});
