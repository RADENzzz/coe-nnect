import { IdpSyncService } from '../src/modules/idp/idp-sync.service';
import { createFakeRepository } from './fakes/repository.fake';

const departmentRow = { deptId: '1', deptCode: 'CPE' };
const subjectRow = { subjectId: '10', subjectCode: 'CPE 111' };
const termRow = { termId: '5', schoolYear: '2026-2027', semester: '1st' };

function baseFaculty(overrides: Record<string, any> = {}) {
  return {
    facultyId: '1',
    wmsuId: '2019-00123',
    employeeId: null,
    firstName: 'Juan',
    lastName: 'Dela Cruz',
    email: 'juan@wmsu.edu.ph',
    contact: null,
    deptId: '1',
    designationId: null,
    classification: 'regular',
    requiredHours: null,
    syncStatus: 'synced',
    lastSyncedAt: new Date('2026-10-01T00:00:00Z'),
    isActive: true,
    ...overrides,
  };
}

function rosterRecord(overrides: Record<string, any> = {}) {
  return {
    wmsu_id: '2019-00123',
    employee_id: null,
    first_name: 'Juan',
    last_name: 'Dela Cruz',
    email: 'juan@wmsu.edu.ph',
    contact: null,
    department_code: 'CPE',
    is_active: true,
    ...overrides,
  };
}

describe('IdpSyncService â€” Milestone 1', () => {
  let service: IdpSyncService;
  let facultyRepo: ReturnType<typeof createFakeRepository>;
  let qualRepo: ReturnType<typeof createFakeRepository>;
  let unavailabilityRepo: ReturnType<typeof createFakeRepository>;
  let departmentRepo: ReturnType<typeof createFakeRepository>;
  let subjectRepo: ReturnType<typeof createFakeRepository>;
  let termRepo: ReturnType<typeof createFakeRepository>;
  let processedEventRepo: ReturnType<typeof createFakeRepository>;
  let client: any;
  let gateway: { broadcast: jest.Mock };

  beforeEach(() => {
    facultyRepo = createFakeRepository([], { idKey: 'facultyId' });
    qualRepo = createFakeRepository([], { idKey: 'qualId' });
    unavailabilityRepo = createFakeRepository([], {
      idKey: 'unavailabilityId',
    });
    departmentRepo = createFakeRepository([departmentRow], { idKey: 'deptId' });
    subjectRepo = createFakeRepository([subjectRow], { idKey: 'subjectId' });
    termRepo = createFakeRepository([termRow], { idKey: 'termId' });
    processedEventRepo = createFakeRepository([], { idKey: 'eventId' });

    let nextFacultyId = 1;
    facultyRepo.create.mockImplementation(
      (input: Record<string, any>) =>
        ({ facultyId: String(nextFacultyId++), ...input }) as any,
    );

    const rawOne = jest.fn(async () => ({ lastSyncedAt: null }));
    facultyRepo.createQueryBuilder = jest.fn(() => {
      const builder: any = {
        select: jest.fn(() => builder),
        getRawOne: rawOne,
      };
      return builder;
    }) as any;

    client = {
      enabled: true,
      baseUrl: 'https://idp.example.test',
      hasApiKey: true,
      hasWebhookSecret: true,
      hasDeviceApiKey: true,
      listFaculty: jest.fn(async () => []),
      listQualifications: jest.fn(async () => []),
      listUnavailability: jest.fn(async () => []),
    };
    gateway = { broadcast: jest.fn() };

    service = createService();
  });

  function createService(): IdpSyncService {
    return new IdpSyncService(
      facultyRepo as any,
      qualRepo as any,
      unavailabilityRepo as any,
      departmentRepo as any,
      subjectRepo as any,
      termRepo as any,
      processedEventRepo as any,
      client,
      gateway as any,
    );
  }

  it('creates a faculty row and tags IDP qualifications', async () => {
    client.listFaculty.mockResolvedValue([
      {
        wmsu_id: '2019-00123',
        employee_id: null,
        first_name: 'Juan',
        last_name: 'Dela Cruz',
        email: 'juan@wmsu.edu.ph',
        contact: null,
        department_code: 'CPE',
        is_active: true,
      },
    ]);
    client.listQualifications.mockResolvedValue([
      { faculty_wmsu_id: '2019-00123', subject_code: 'CPE 111' },
    ]);

    const summary = await service.syncFaculty({ includeQualifications: true });

    expect(summary.created).toBe(1);
    expect(summary.qualificationsAdded).toBe(1);
    expect(client.listQualifications).toHaveBeenCalledTimes(1);
    expect(summary.errors).toEqual([]);

    expect(facultyRepo.rows).toHaveLength(1);
    expect(facultyRepo.rows[0]).toMatchObject({
      wmsuId: '2019-00123',
      deptId: '1',
      syncStatus: 'synced',
    });
    expect(facultyRepo.rows[0].lastSyncedAt).toBeInstanceOf(Date);

    expect(qualRepo.rows).toHaveLength(1);
    expect(qualRepo.rows[0]).toMatchObject({
      facultyId: '1',
      subjectId: '10',
      sourceSystem: 'IDP',
    });
  });

  it('is a no-op when the same roster is pulled twice', async () => {
    client.listFaculty.mockResolvedValue([
      {
        wmsu_id: '2019-00123',
        employee_id: null,
        first_name: 'Juan',
        last_name: 'Dela Cruz',
        email: 'juan@wmsu.edu.ph',
        contact: null,
        department_code: 'CPE',
        is_active: true,
      },
    ]);

    const first = await service.syncFaculty({ includeQualifications: false });
    const second = await service.syncFaculty({ includeQualifications: false });

    expect(first.created).toBe(1);
    expect(second.created).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(1);
    expect(facultyRepo.rows).toHaveLength(1);
  });

  it('rejects an unknown department without creating a row', async () => {
    client.listFaculty.mockResolvedValue([
      {
        wmsu_id: '2019-00123',
        first_name: 'Juan',
        last_name: 'Dela Cruz',
        department_code: 'BSCPE',
        is_active: true,
      },
    ]);

    const summary = await service.syncFaculty({ includeQualifications: false });

    expect(summary.created).toBe(0);
    expect(summary.failed).toBe(1);
    expect(summary.errors[0].code).toBe('unknown_department');
    expect(facultyRepo.rows).toHaveLength(0);
  });

  it('adopts an existing faculty when IDP reissues the wmsu_id but keeps the email', async () => {
    facultyRepo.rows.push(
      baseFaculty({
        wmsuId: 'CPE-003',
        employeeId: 'CPE-003',
        firstName: 'Lemuel S.',
        lastName: 'Bigay',
        isActive: false,
      }),
    );

    client.listFaculty.mockResolvedValue([
      rosterRecord({
        wmsu_id: '202300001',
        employee_id: '202300001',
        first_name: 'Lemuel',
        last_name: 'Bigay',
      }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: false });

    expect(summary.created).toBe(0);
    expect(summary.updated).toBe(1);
    expect(facultyRepo.rows).toHaveLength(1);
    expect(facultyRepo.rows[0]).toMatchObject({
      wmsuId: '202300001',
      employeeId: '202300001',
      firstName: 'Lemuel',
      isActive: true,
    });
  });

  it('rejects a record whose ID and email resolve to different faculty', async () => {
    facultyRepo.rows.push(
      baseFaculty(),
      baseFaculty({
        facultyId: '2',
        wmsuId: 'CPE-999',
        employeeId: null,
        firstName: 'Other',
        lastName: 'Faculty',
        email: 'other@wmsu.edu.ph',
      }),
    );

    client.listFaculty.mockResolvedValue([
      rosterRecord({ email: 'other@wmsu.edu.ph' }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: false });

    expect(summary.failed).toBe(1);
    expect(summary.errors[0].code).toBe('faculty_key_conflict');
    expect(facultyRepo.rows).toHaveLength(2);
    expect(facultyRepo.rows[0].email).toBe('juan@wmsu.edu.ph');
    expect(facultyRepo.rows[1].email).toBe('other@wmsu.edu.ph');
  });

  it('skips a row with a pending local edit (409 local_edit_pending)', async () => {
    facultyRepo.rows.push(
      baseFaculty({
        email: 'local@wmsu.edu.ph',
        syncStatus: 'pending',
        lastSyncedAt: new Date('2026-10-01T00:00:00Z'),
      }),
    );

    client.listFaculty.mockResolvedValue([
      {
        wmsu_id: '2019-00123',
        first_name: 'Juan',
        last_name: 'Dela Cruz',
        email: 'idp@wmsu.edu.ph',
        department_code: 'CPE',
        is_active: true,
      },
    ]);

    const summary = await service.syncFaculty({ includeQualifications: false });

    expect(summary.updated).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(summary.errors[0].code).toBe('local_edit_pending');
    expect(facultyRepo.rows[0].email).toBe('local@wmsu.edu.ph');
  });

  it('applies a webhook once and treats an identical retry as a duplicate', async () => {
    facultyRepo.rows.push(baseFaculty());

    const event = {
      event_id: 'evt-1',
      event: 'faculty.updated',
      faculty_wmsu_id: '2019-00123',
      faculty_employee_id: null,
      change_summary: { email: 'new@wmsu.edu.ph' },
      changed_at: '2026-11-08T10:00:00Z',
    };

    const first = await service.handleFacultyChange(event as any);
    const second = await service.handleFacultyChange(event as any);

    expect(first.status).toBe('applied');
    expect(second.status).toBe('duplicate');
    expect(facultyRepo.rows[0].email).toBe('new@wmsu.edu.ph');
    expect(facultyRepo.rows[0].syncStatus).toBe('synced');
  });

  it('returns 409 duplicate_key when an event id is reused with a different body', async () => {
    facultyRepo.rows.push(baseFaculty());

    const event = {
      event_id: 'evt-2',
      event: 'faculty.updated',
      faculty_wmsu_id: '2019-00123',
      change_summary: { email: 'first@wmsu.edu.ph' },
      changed_at: '2026-11-08T10:00:00Z',
    };

    await service.handleFacultyChange(event as any);

    await expect(
      service.handleFacultyChange({
        ...event,
        change_summary: { email: 'second@wmsu.edu.ph' },
      } as any),
    ).rejects.toMatchObject({
      response: { error: { code: 'duplicate_key' } },
      status: 409,
    });
  });

  it('creates a faculty row from a faculty.created webhook', async () => {
    const result = await service.handleFacultyChange({
      event_id: 'evt-3',
      event: 'faculty.created',
      faculty_wmsu_id: '2020-00001',
      faculty_employee_id: null,
      change_summary: {
        first_name: 'Maria',
        last_name: 'Santos',
        email: 'maria@wmsu.edu.ph',
        department_code: 'CPE',
        is_active: true,
      },
      changed_at: '2026-11-08T10:00:00Z',
    } as any);

    expect(result.status).toBe('applied');
    expect(facultyRepo.rows).toHaveLength(1);
    expect(facultyRepo.rows[0]).toMatchObject({
      wmsuId: '2020-00001',
      firstName: 'Maria',
      deptId: '1',
      syncStatus: 'synced',
    });
  });

  it('keeps webhook dedupe across a service restart (durable table)', async () => {
    facultyRepo.rows.push(baseFaculty());

    const event = {
      event_id: 'evt-restart',
      event: 'faculty.updated',
      faculty_wmsu_id: '2019-00123',
      change_summary: { email: 'restart@wmsu.edu.ph' },
      changed_at: '2026-11-08T10:00:00Z',
    };

    await service.handleFacultyChange(event as any);

    // A fresh instance shares only the database, not the old process Map.
    const restarted = createService();
    const replay = await restarted.handleFacultyChange(event as any);

    expect(replay.status).toBe('duplicate');
    expect(replay.faculty_id).toBe('1');
    expect(processedEventRepo.rows).toHaveLength(1);
    expect(processedEventRepo.rows[0]).toMatchObject({
      eventId: 'evt-restart',
      eventType: 'faculty.updated',
      facultyId: '1',
    });
  });

  it('sweeps processed events older than 30 days', async () => {
    const now = new Date('2026-11-11T03:00:00Z');
    processedEventRepo.rows.push(
      {
        eventId: 'evt-old',
        bodyHash: 'a',
        eventType: 'faculty.updated',
        facultyId: '1',
        processedAt: new Date('2026-10-01T03:00:00Z'),
      },
      {
        eventId: 'evt-new',
        bodyHash: 'b',
        eventType: 'faculty.updated',
        facultyId: '1',
        processedAt: new Date('2026-11-01T03:00:00Z'),
      },
    );

    const result = await service.cleanupProcessedEvents(now);

    expect(result.deleted).toBe(1);
    expect(processedEventRepo.rows.map((row: any) => row.eventId)).toEqual([
      'evt-new',
    ]);
  });

  it('applies a faculty snapshot pushed to the Pattern C inbox', async () => {
    const summary = await service.applyFacultySnapshot({
      faculty: [
        {
          wmsu_id: '2019-00123',
          employee_id: null,
          first_name: 'Juan',
          last_name: 'Dela Cruz',
          email: 'juan@wmsu.edu.ph',
          department_code: 'CPE',
          is_active: true,
        },
      ],
    });

    expect(summary.received).toBe(1);
    expect(summary.created).toBe(1);
    expect(summary.failed).toBe(0);
    expect(summary.errors).toEqual([]);
    expect(facultyRepo.rows[0]).toMatchObject({
      wmsuId: '2019-00123',
      syncStatus: 'synced',
    });
  });

  it('reports per-record inbox failures without aborting the snapshot', async () => {
    const summary = await service.applyFacultySnapshot([
      {
        wmsu_id: '2019-00123',
        first_name: 'Juan',
        last_name: 'Dela Cruz',
        department_code: 'CPE',
        is_active: true,
      },
      {
        wmsu_id: '2020-99999',
        first_name: 'Unknown',
        last_name: 'Dept',
        department_code: 'NOPE',
        is_active: true,
      },
    ]);

    expect(summary.received).toBe(2);
    expect(summary.created).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.errors[0]).toMatchObject({
      code: 'unknown_department',
      wmsu_id: '2020-99999',
    });
    expect(facultyRepo.rows).toHaveLength(1);
  });

  it('rejects an inbox body that is not a faculty array', async () => {
    await expect(
      service.applyFacultySnapshot({ nope: true } as any),
    ).rejects.toMatchObject({
      response: { error: { code: 'validation_error' } },
      status: 422,
    });
  });

  it('applies embedded qualifications without calling the separate endpoint', async () => {
    client.listFaculty.mockResolvedValue([
      rosterRecord({
        qualifications: [
          { subject_code: 'CPE 111', subject_name: 'Programming I' },
          { subject_code: 'TEST', subject_name: 'tsetsts' },
        ],
      }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: true });

    expect(client.listQualifications).not.toHaveBeenCalled();
    expect(summary.qualificationsAdded).toBe(1);
    expect(summary.errors).toEqual([
      expect.objectContaining({
        code: 'unknown_subject',
        subject_code: 'TEST',
        wmsu_id: '2019-00123',
      }),
    ]);
    expect(qualRepo.rows).toHaveLength(1);
    expect(qualRepo.rows[0]).toMatchObject({
      facultyId: '1',
      subjectId: '10',
      sourceSystem: 'IDP',
    });
  });

  it('skips a malformed embedded qualification row without aborting the sync', async () => {
    client.listFaculty.mockResolvedValue([
      rosterRecord({
        qualifications: [null, { subject_code: 'CPE 111' }] as any,
      }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: true });

    expect(client.listQualifications).not.toHaveBeenCalled();
    expect(summary.qualificationsAdded).toBe(1);
    expect(summary.errors).toEqual([
      expect.objectContaining({
        code: 'validation_error',
        message: expect.stringContaining('Malformed IDP qualification row'),
        wmsu_id: '2019-00123',
      }),
    ]);
    expect(qualRepo.rows).toHaveLength(1);
    expect(qualRepo.rows[0]).toMatchObject({
      facultyId: '1',
      subjectId: '10',
      sourceSystem: 'IDP',
    });
  });

  it('treats an empty embedded qualification array as no qualifications', async () => {
    client.listFaculty.mockResolvedValue([
      rosterRecord({ qualifications: [] }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: true });

    expect(client.listQualifications).not.toHaveBeenCalled();
    expect(summary.qualificationsAdded).toBe(0);
    expect(qualRepo.rows).toHaveLength(0);
  });

  it('falls back to the separate endpoint when qualifications is not an array', async () => {
    client.listFaculty.mockResolvedValue([
      rosterRecord({ qualifications: 'unexpected' }),
    ]);
    client.listQualifications.mockResolvedValue([
      { faculty_wmsu_id: '2019-00123', subject_code: 'CPE 111' },
    ]);

    const summary = await service.syncFaculty({ includeQualifications: true });

    expect(client.listQualifications).toHaveBeenCalledTimes(1);
    expect(summary.qualificationsAdded).toBe(1);
    expect(qualRepo.rows).toHaveLength(1);
  });

  it('does not take ownership of an existing qualification pair', async () => {
    facultyRepo.rows.push(baseFaculty());
    qualRepo.rows.push({
      qualId: '99',
      facultyId: '1',
      subjectId: '10',
      sourceSystem: null,
    });
    client.listFaculty.mockResolvedValue([
      rosterRecord({
        qualifications: [{ subject_code: 'CPE 111' }],
      }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: true });

    expect(summary.qualificationsAdded).toBe(0);
    expect(qualRepo.rows).toHaveLength(1);
    expect(qualRepo.rows[0].sourceSystem).toBeNull();
  });

  it('does not apply embedded qualifications when includeQualifications is false', async () => {
    client.listFaculty.mockResolvedValue([
      rosterRecord({
        qualifications: [{ subject_code: 'CPE 111' }],
      }),
    ]);

    const summary = await service.syncFaculty({ includeQualifications: false });

    expect(client.listQualifications).not.toHaveBeenCalled();
    expect(summary.qualificationsAdded).toBe(0);
    expect(qualRepo.rows).toHaveLength(0);
  });

  it('reports Pattern C readiness separately from Pattern A', async () => {
    const status = await service.health();

    expect(status.configured).toMatchObject({
      baseUrl: true,
      apiKey: true,
      webhookSecret: true,
      deviceApiKey: true,
    });
    expect(status.inboundReady).toBe(true);
    expect(status.outboundReady).toBe(true);
    expect(status.status).toBe('ok');
  });

  it('broadcasts faculty:changed after a pull that changes the roster', async () => {
    client.listFaculty.mockResolvedValue([rosterRecord()]);

    await service.syncFaculty({ includeQualifications: false });

    expect(gateway.broadcast).toHaveBeenCalledWith(
      'faculty:changed',
      expect.objectContaining({ source: 'pull', created: 1 }),
    );
  });

  it('does not broadcast when a pull changes nothing', async () => {
    client.listFaculty.mockResolvedValue([]);

    await service.syncFaculty({ includeQualifications: false });

    expect(gateway.broadcast).not.toHaveBeenCalled();
  });

  it('broadcasts a change received through the Pattern C inbox', async () => {
    const summary = await service.applyFacultySnapshot([rosterRecord()]);

    expect(summary.created).toBe(1);
    expect(gateway.broadcast).toHaveBeenCalledWith(
      'faculty:changed',
      expect.objectContaining({ source: 'inbox', created: 1 }),
    );
  });

  it('skips the background pull when IDP is disabled', async () => {
    client.enabled = false;

    await service.syncFacultyInBackground();

    expect(client.listFaculty).not.toHaveBeenCalled();
    expect(gateway.broadcast).not.toHaveBeenCalled();
  });

  it('runs the background pull without the per-faculty qualification calls', async () => {
    client.listFaculty.mockResolvedValue([rosterRecord()]);

    await service.syncFacultyInBackground();

    expect(client.listFaculty).toHaveBeenCalledTimes(1);
    expect(client.listQualifications).not.toHaveBeenCalled();
    expect(gateway.broadcast).toHaveBeenCalledWith(
      'faculty:changed',
      expect.objectContaining({ source: 'pull', created: 1 }),
    );
  });

  it('applies embedded qualifications in the background pull', async () => {
    client.listFaculty.mockResolvedValue([
      rosterRecord({
        qualifications: [
          { subject_code: 'CPE 111', subject_name: 'Programming I' },
        ],
      }),
    ]);

    await service.syncFacultyInBackground();

    expect(client.listQualifications).not.toHaveBeenCalled();
    expect(qualRepo.rows).toHaveLength(1);
    expect(qualRepo.rows[0]).toMatchObject({
      facultyId: '1',
      subjectId: '10',
      sourceSystem: 'IDP',
    });
    expect(gateway.broadcast).toHaveBeenCalledWith(
      'faculty:changed',
      expect.objectContaining({
        source: 'pull',
        created: 1,
        qualificationsAdded: 1,
      }),
    );
  });

  it('deletes a synced faculty who is absent from a full roster reconcile', async () => {
    facultyRepo.rows.push(
      baseFaculty({
        facultyId: '2',
        wmsuId: 'GONE-001',
        email: 'gone-001@wmsu.edu.ph',
        firstName: 'Removed',
        lastName: 'Faculty',
      }),
    );
    client.listFaculty.mockResolvedValue([rosterRecord()]);

    const summary = await service.syncFaculty({
      includeQualifications: false,
      reconcile: true,
    });

    expect(summary.deleted).toBe(1);
    expect(summary.deactivated).toBe(0);
    expect(facultyRepo.rows.map((row) => row.wmsuId)).toEqual(['2019-00123']);
    expect(client.listFaculty).toHaveBeenCalledWith({});
    expect(gateway.broadcast).toHaveBeenCalledWith(
      'faculty:changed',
      expect.objectContaining({ source: 'pull', deleted: 1 }),
    );
  });

  it('keeps local-only faculty during reconciliation', async () => {
    facultyRepo.rows.push(
      baseFaculty({
        facultyId: '2',
        wmsuId: 'LOCAL-ONLY',
        email: 'local-only@wmsu.edu.ph',
        syncStatus: 'pending',
        lastSyncedAt: null,
      }),
    );
    client.listFaculty.mockResolvedValue([rosterRecord()]);

    const summary = await service.syncFaculty({
      includeQualifications: false,
      reconcile: true,
    });

    expect(summary.deleted).toBe(0);
    expect(
      facultyRepo.rows.some((row) => row.wmsuId === 'LOCAL-ONLY'),
    ).toBe(true);
  });

  it('does not delete anything when the full roster is empty', async () => {
    facultyRepo.rows.push(baseFaculty());
    client.listFaculty.mockResolvedValue([]);

    const summary = await service.syncFaculty({
      includeQualifications: false,
      reconcile: true,
    });

    expect(summary.deleted).toBe(0);
    expect(facultyRepo.rows).toHaveLength(1);
  });

  it('deactivates instead of failing when a hard delete is blocked', async () => {
    facultyRepo.rows.push(
      baseFaculty({
        facultyId: '2',
        wmsuId: 'SCHEDULED-001',
        email: 'scheduled-001@wmsu.edu.ph',
      }),
    );
    client.listFaculty.mockResolvedValue([rosterRecord()]);
    facultyRepo.delete.mockRejectedValueOnce(
      new Error('schedule reference prevents deletion'),
    );

    const summary = await service.syncFaculty({
      includeQualifications: false,
      reconcile: true,
    });

    expect(summary.deleted).toBe(0);
    expect(summary.deactivated).toBe(1);
    expect(
      facultyRepo.rows.find((row) => row.wmsuId === 'SCHEDULED-001')?.isActive,
    ).toBe(false);
  });

  it('checks the full roster before removing department-scoped faculty', async () => {
    departmentRepo.rows.push({ deptId: '2', deptCode: 'ECE' });
    facultyRepo.rows.push(
      baseFaculty({
        facultyId: '2',
        wmsuId: 'TRANSFERRED',
        email: 'transferred@wmsu.edu.ph',
        deptId: '1',
      }),
      baseFaculty({
        facultyId: '3',
        wmsuId: 'GONE-CPE',
        email: 'gone-cpe@wmsu.edu.ph',
        deptId: '1',
      }),
      baseFaculty({
        facultyId: '4',
        wmsuId: 'OTHER-DEPT',
        email: 'other-dept@wmsu.edu.ph',
        deptId: '2',
      }),
    );
    client.listFaculty.mockResolvedValue([
      rosterRecord(),
      rosterRecord({
        wmsu_id: 'TRANSFERRED',
        email: 'transferred@wmsu.edu.ph',
        first_name: 'Transferred',
        last_name: 'Faculty',
        department_code: 'ECE',
      }),
    ]);

    const summary = await service.syncFaculty({
      departmentCode: 'CPE',
      includeQualifications: false,
      reconcile: true,
    });

    expect(summary.deleted).toBe(1);
    expect(
      facultyRepo.rows.some((row) => row.wmsuId === 'GONE-CPE'),
    ).toBe(false);
    expect(
      facultyRepo.rows.some((row) => row.wmsuId === 'TRANSFERRED'),
    ).toBe(true);
    expect(
      facultyRepo.rows.some((row) => row.wmsuId === 'OTHER-DEPT'),
    ).toBe(true);
  });

  it('runs the first background pull as a full reconciliation', async () => {
    facultyRepo.rows.push(
      baseFaculty({
        facultyId: '2',
        wmsuId: 'GONE-001',
        email: 'gone-001@wmsu.edu.ph',
      }),
    );
    client.listFaculty.mockResolvedValue([rosterRecord()]);

    await service.syncFacultyInBackground();

    expect(client.listFaculty).toHaveBeenCalledWith({});
    expect(
      facultyRepo.rows.some((row) => row.wmsuId === 'GONE-001'),
    ).toBe(false);
    expect(gateway.broadcast).toHaveBeenCalledWith(
      'faculty:changed',
      expect.objectContaining({ source: 'pull', deleted: 1 }),
    );
  });
});
