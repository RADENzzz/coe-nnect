import { IdpScheduleChangeReviewService } from '../src/modules/idp/idp-schedule-change-review.service';
import { createFakeRepository } from './fakes/repository.fake';

const noConflicts = { hardConflicts: [], softWarnings: [] };
const blockingConflict = {
  hardConflicts: [
    { ruleId: 'ROOM-OVERLAP', ruleName: 'Room overlap', reason: 'Room is busy.' },
  ],
  softWarnings: [],
};

function createService(
  scheduleDeptId: string,
  options: {
    type?: string;
    scheduleStatus?: string;
    proposedRoomId?: string;
    validationResults?: Array<
      | {
          hardConflicts: Array<{
            ruleId: string;
            ruleName: string;
            reason: string;
          }>;
          softWarnings: Array<{
            ruleId: string;
            ruleName: string;
            reason: string;
          }>;
        }
      | Error
    >;
  } = {},
) {
  const request = {
    idpRequestId: 'IDP-REQ-SCHEDULE-001',
    type: options.type ?? 'schedule_override',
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
        ...(options.proposedRoomId
          ? { room_id: options.proposedRoomId }
          : {}),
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
        status: options.scheduleStatus ?? 'finalized',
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

  const validationResults = options.validationResults ?? [noConflicts];
  let validationIndex = 0;
  const scheduling = {
    validate: jest.fn(async (input: { roomId?: string }) => {
      if (options.proposedRoomId && input.roomId === options.proposedRoomId) {
        return blockingConflict;
      }
      const result =
        validationResults[Math.min(validationIndex, validationResults.length - 1)];
      validationIndex += 1;
      if (result instanceof Error) throw result;
      return result;
    }),
  };
  const changeRequests = {
    acknowledge: jest.fn().mockResolvedValue({ idpRequestId: request.idpRequestId }),
  };
  const unfinalize = {
    findPendingForSchedule: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ requestId: 'DEAN-REQ-001' }),
  };

  const service = new IdpScheduleChangeReviewService(
    changeRepo as any,
    facultyRepo as any,
    departmentRepo as any,
    subjectRepo as any,
    termRepo as any,
    scheduleRepo as any,
    changeRequests as any,
    scheduling as any,
    unfinalize as any,
  );

  return { service, changeRequests, scheduling, unfinalize };
}

describe('IdpScheduleChangeReviewService', () => {
  it('shows a linked schedule change to its department head without faculty IDs or department codes', async () => {
    const { service } = createService('1');
    const result = await service.list({
      role: 'department_head',
      deptId: '1',
    });

    expect(result.items.map((item) => item.idpRequestId)).toEqual([
      'IDP-REQ-SCHEDULE-001',
    ]);
  });

  it('does not expose a linked schedule change to a different department head', async () => {
    const { service } = createService('2');
    const result = await service.list({
      role: 'department_head',
      deptId: '1',
    });

    expect(result.items).toHaveLength(0);
  });

  it('files a Dean unfinalize request after approving a conflict-free published schedule override', async () => {
    const { service, changeRequests, unfinalize } = createService('1', {
      scheduleStatus: 'published',
    });

    const result = await service.decide(
      'IDP-REQ-SCHEDULE-001',
      { action: 'accepted' },
      { role: 'department_head', deptId: '1', userId: 'head-1' },
    );

    expect(changeRequests.acknowledge).toHaveBeenCalledTimes(1);
    expect(unfinalize.findPendingForSchedule).toHaveBeenCalledWith(
      '123',
      expect.objectContaining({ role: 'department_head' }),
    );
    expect(unfinalize.create).toHaveBeenCalledTimes(1);
    expect(result.unfinalize).toEqual({
      filed: true,
      requestId: 'DEAN-REQ-001',
    });
  });

  it('reuses a pending Dean unfinalize request instead of creating a duplicate', async () => {
    const { service, unfinalize } = createService('1', {
      scheduleStatus: 'published',
    });
    unfinalize.findPendingForSchedule.mockResolvedValue({
      requestId: 'DEAN-REQ-EXISTING',
    });

    const result = await service.decide(
      'IDP-REQ-SCHEDULE-001',
      { action: 'accepted' },
      { role: 'department_head', deptId: '1', userId: 'head-1' },
    );

    expect(result.unfinalize).toEqual({
      filed: true,
      requestId: 'DEAN-REQ-EXISTING',
    });
    expect(unfinalize.create).not.toHaveBeenCalled();
  });

  it('rejects a conflict in the proposed room before acknowledging the request', async () => {
    const { service, scheduling, changeRequests, unfinalize } = createService(
      '1',
      { scheduleStatus: 'published', proposedRoomId: 'ROOM-NEW' },
    );

    await expect(
      service.decide(
        'IDP-REQ-SCHEDULE-001',
        { action: 'accepted' },
        { role: 'department_head', deptId: '1', userId: 'head-1' },
      ),
    ).rejects.toThrow();

    expect(scheduling.validate).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'ROOM-NEW' }),
    );
    expect(changeRequests.acknowledge).not.toHaveBeenCalled();
    expect(unfinalize.findPendingForSchedule).not.toHaveBeenCalled();
    expect(unfinalize.create).not.toHaveBeenCalled();
  });

  it.each(['warning', 'conflict', 'unknown'] as const)(
    'does not approve a %s schedule override, even when the stale conflict override is sent',
    async (state) => {
      const validationResult =
        state === 'conflict'
          ? blockingConflict
          : state === 'warning'
            ? {
                hardConflicts: [],
                softWarnings: [
                  {
                    ruleId: 'ROOM-CAPACITY',
                    ruleName: 'Room capacity',
                    reason: 'Room capacity needs review.',
                  },
                ],
              }
            : new Error('Conflict check unavailable.');
      const { service, changeRequests, unfinalize } = createService('1', {
        scheduleStatus: 'published',
        validationResults: [validationResult],
      });

      await expect(
        service.decide(
          'IDP-REQ-SCHEDULE-001',
          { action: 'accepted', acknowledgeConflicts: true } as any,
          { role: 'department_head', deptId: '1', userId: 'head-1' },
        ),
      ).rejects.toThrow();

      expect(changeRequests.acknowledge).not.toHaveBeenCalled();
      expect(unfinalize.findPendingForSchedule).not.toHaveBeenCalled();
      expect(unfinalize.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['finalized schedule override', 'schedule_override', 'finalized'],
    ['unavailability change', 'unavailability_change', 'published'],
  ])(
    'does not file a Dean request for an accepted %s',
    async (_description, type, scheduleStatus) => {
      const { service, unfinalize } = createService('1', {
        type,
        scheduleStatus,
      });

      const result = await service.decide(
        'IDP-REQ-SCHEDULE-001',
        { action: 'accepted' },
        { role: 'department_head', deptId: '1', userId: 'head-1' },
      );

      expect(result.unfinalize.filed).toBe(false);
      expect(unfinalize.findPendingForSchedule).not.toHaveBeenCalled();
      expect(unfinalize.create).not.toHaveBeenCalled();
    },
  );

  it('uses a fresh conflict check when deciding instead of the earlier list result', async () => {
    const { service, scheduling, changeRequests, unfinalize } = createService('1', {
      scheduleStatus: 'published',
      validationResults: [noConflicts, blockingConflict],
    });

    const listed = await service.list({
      role: 'department_head',
      deptId: '1',
    });
    expect(listed.items[0].conflict.state).toBe('ok');

    await expect(
      service.decide(
        'IDP-REQ-SCHEDULE-001',
        { action: 'accepted', acknowledgeConflicts: true } as any,
        { role: 'department_head', deptId: '1', userId: 'head-1' },
      ),
    ).rejects.toThrow();

    expect(scheduling.validate).toHaveBeenCalledTimes(2);
    expect(changeRequests.acknowledge).not.toHaveBeenCalled();
    expect(unfinalize.findPendingForSchedule).not.toHaveBeenCalled();
    expect(unfinalize.create).not.toHaveBeenCalled();
  });
});
