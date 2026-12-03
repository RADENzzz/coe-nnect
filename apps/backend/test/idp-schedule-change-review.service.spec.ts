import { IdpScheduleChangeReviewService } from '../src/modules/idp/idp-schedule-change-review.service';
import { createFakeRepository } from './fakes/repository.fake';

function createService(scheduleDeptId: string) {
  const request = {
    idpRequestId: 'IDP-REQ-SCHEDULE-001',
    type: 'schedule_override',
    facultyId: null,
    status: 'pending',
    severity: 'warning',
    requiresAck: true,
    payload: {
      details: {
        coe_nnect_schedule_id: '123',
        term_code: '2026-2027-1st',
        subject_code: 'CPE 131',
        day_of_week: 'Monday',
        start_time: '13:00',
        end_time: '15:00',
      },
    },
    affectedDates: [],
    requestedAt: new Date('2026-11-25T10:00:00Z'),
    receivedAt: new Date('2026-11-25T10:01:00Z'),
    acknowledgedAt: null,
    ackAction: null,
    ackNotes: null,
    acknowledgedBy: null,
  };
  const changeRepo = createFakeRepository([request], {
    idKey: 'idpRequestId',
  });
  const facultyRepo = createFakeRepository([], { idKey: 'facultyId' });
  const departmentRepo = createFakeRepository(
    [{ deptId: '1', deptCode: 'CPE', deptName: 'Computer Engineering' }],
    { idKey: 'deptId' },
  );
  const subjectRepo = createFakeRepository(
    [
      {
        subjectId: '10',
        subjectCode: 'CPE 131',
        title: 'Algorithms',
        deptId: '1',
      },
    ],
    { idKey: 'subjectId' },
  );
  const termRepo = createFakeRepository(
    [
      {
        termId: '5',
        schoolYear: '2026-2027',
        semester: '1st',
        isActive: true,
      },
    ],
    { idKey: 'termId' },
  );
  const scheduleRepo = createFakeRepository(
    [
      {
        scheduleId: '123',
        termId: '5',
        subjectId: '10',
        facultyId: null,
        roomId: null,
        deptId: scheduleDeptId,
        section: 'CPE-1A',
        loadType: 'lecture',
        dayOfWeek: 'Monday',
        startTime: '13:00',
        endTime: '15:00',
        status: 'finalized',
        subject: {
          subjectId: '10',
          subjectCode: 'CPE 131',
          title: 'Algorithms',
          deptId: '1',
        },
        faculty: null,
        room: null,
      },
    ],
    { idKey: 'scheduleId' },
  );

  const service = new IdpScheduleChangeReviewService(
    changeRepo as any,
    facultyRepo as any,
    departmentRepo as any,
    subjectRepo as any,
    termRepo as any,
    scheduleRepo as any,
    {} as any,
    {
      validate: jest.fn().mockResolvedValue({
        hardConflicts: [],
        softWarnings: [],
      }),
    } as any,
    {} as any,
  );

  return service;
}

describe('IdpScheduleChangeReviewService', () => {
  it('shows a linked schedule change to its department head without faculty IDs or department codes', async () => {
    const result = await createService('1').list({
      role: 'department_head',
      deptId: '1',
    });

    expect(result.items.map((item) => item.idpRequestId)).toEqual([
      'IDP-REQ-SCHEDULE-001',
    ]);
  });

  it('does not expose a linked schedule change to a different department head', async () => {
    const result = await createService('2').list({
      role: 'department_head',
      deptId: '1',
    });

    expect(result.items).toHaveLength(0);
  });
});
