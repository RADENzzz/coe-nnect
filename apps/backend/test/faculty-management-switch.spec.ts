import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FacultyService } from '../src/modules/faculty/faculty.service';
import type { CreateFacultyDto } from '../src/modules/faculty/dto/create-faculty.dto';
import { createFakeRepository } from './fakes/repository.fake';

const DEAN_SECRETARY_KEY = 'dean_secretary_faculty_management_enabled';
const DEPARTMENT_HEAD_KEY = 'department_head_faculty_management_enabled';
const BLOCKED_MESSAGE =
  'Faculty management is disabled by system configuration.';

const controllerSource = readFileSync(
  join(__dirname, '../src/modules/faculty/faculty.controller.ts'),
  'utf8',
);

const dean = { role: 'college_dean', deptId: null } as any;
const secretary = { role: 'college_secretary', deptId: null } as any;
const headInOwnDepartment = { role: 'department_head', deptId: '10' } as any;
const headInOtherDepartment = { role: 'department_head', deptId: '99' } as any;
const administrator = { role: 'administrator', deptId: null } as any;

interface SwitchState {
  deanSecretary: boolean;
  departmentHead: boolean;
}

function createService(switches: SwitchState) {
  const values: Record<string, boolean> = {
    [DEAN_SECRETARY_KEY]: switches.deanSecretary,
    [DEPARTMENT_HEAD_KEY]: switches.departmentHead,
  };
  const facultyRepo = createFakeRepository(
    [{ facultyId: 'f1', deptId: '10' }],
    { idKey: 'facultyId' },
  );
  const qualsRepo = createFakeRepository([], {
    idKey: 'qualId',
    autoId: true,
  });
  const subjectsRepo = createFakeRepository(
    [{ subjectId: '1', subjectCode: 'A' }],
    { idKey: 'subjectId' },
  );
  const unavailabilityRepo = createFakeRepository(
    [
      {
        unavailabilityId: 'u1',
        facultyId: 'f1',
        dayOfWeek: 'Monday',
        startTime: '08:00:00',
        endTime: '09:00:00',
        reason: null,
      },
    ],
    { idKey: 'unavailabilityId', autoId: true },
  );
  const config = {
    getSettingValue: jest.fn(async (key: string) => values[key] ?? false),
  };
  const service = new (FacultyService as any)(
    facultyRepo,
    qualsRepo,
    createFakeRepository(),
    subjectsRepo,
    unavailabilityRepo,
    { assertDepartmentActive: jest.fn() },
    config,
  ) as FacultyService;

  return { service, facultyRepo, qualsRepo, unavailabilityRepo, config };
}

const off: SwitchState = { deanSecretary: false, departmentHead: false };
const deanOn: SwitchState = { deanSecretary: true, departmentHead: false };
const headOn: SwitchState = { deanSecretary: false, departmentHead: true };

const createDto: CreateFacultyDto = {
  firstName: 'New',
  lastName: 'Faculty',
  deptId: '10',
  classification: 'regular',
};

const qualificationDto = { subjectIds: ['1'] };
const unavailabilityDto = {
  dayOfWeek: 'Tuesday',
  startTime: '10:00',
  endTime: '11:00',
};

describe('FacultyService faculty-management switches', () => {
  const mutations: Array<{
    name: string;
    call: (service: FacultyService, profile: any) => Promise<unknown>;
  }> = [
    { name: 'create', call: (s, p) => s.create(createDto, p) },
    { name: 'update', call: (s, p) => s.update('f1', {}, p) },
    { name: 'toggleActive', call: (s, p) => s.toggleActive('f1', p) },
    { name: 'remove', call: (s, p) => s.remove('f1', p) },
    {
      name: 'addQualification',
      call: (s, p) => s.addQualification('f1', { subjectId: '1' }, p),
    },
    {
      name: 'addQualifications',
      call: (s, p) => s.addQualifications('f1', qualificationDto, p),
    },
    {
      name: 'updateQualification',
      call: (s, p) => s.updateQualification('f1', 'q1', {}, p),
    },
    {
      name: 'removeQualification',
      call: (s, p) => s.removeQualification('f1', 'q1', p),
    },
    {
      name: 'removeQualifications',
      call: (s, p) => s.removeQualifications('f1', { qualIds: ['q1'] }, p),
    },
    {
      name: 'addPreference',
      call: (s, p) =>
        s.addPreference(
          'f1',
          {
            preferredDay: 'Mon',
            preferredStartTime: '08:00',
            preferredEndTime: '09:00',
          },
          p,
        ),
    },
    {
      name: 'updatePreference',
      call: (s, p) => s.updatePreference('f1', 'p1', {}, p),
    },
    {
      name: 'removePreference',
      call: (s, p) => s.removePreference('f1', 'p1', p),
    },
    {
      name: 'addUnavailability',
      call: (s, p) =>
        (s as any).addUnavailability('f1', unavailabilityDto, p),
    },
    {
      name: 'updateUnavailability',
      call: (s, p) =>
        (s as any).updateUnavailability('f1', 'u1', { reason: 'blocked' }, p),
    },
    {
      name: 'removeUnavailability',
      call: (s, p) => (s as any).removeUnavailability('f1', 'u1', p),
    },
  ];

  it.each(mutations)('blocks Dean $name when the switch is off', async ({ call }) => {
    const { service, config } = createService(off);

    await expect(call(service, dean)).rejects.toThrow(BLOCKED_MESSAGE);
    expect(config.getSettingValue).toHaveBeenCalledWith(DEAN_SECRETARY_KEY);
  });

  it.each(mutations)(
    'blocks Department Head $name when only the Dean switch is on',
    async ({ call }) => {
      const { service, config } = createService(deanOn);

      await expect(call(service, headInOwnDepartment)).rejects.toThrow(
        BLOCKED_MESSAGE,
      );
      expect(config.getSettingValue).toHaveBeenCalledWith(DEPARTMENT_HEAD_KEY);
    },
  );

  it('blocks a Secretary create when the Dean/Secretary switch is off', async () => {
    const { service, facultyRepo } = createService(off);

    await expect(service.create(createDto, secretary)).rejects.toThrow(
      BLOCKED_MESSAGE,
    );
    expect(facultyRepo.rows).toHaveLength(1);
  });

  it('blocks a Department Head create when the Department Head switch is off', async () => {
    const { service, facultyRepo } = createService(deanOn);

    await expect(
      service.create(createDto, headInOwnDepartment),
    ).rejects.toThrow(BLOCKED_MESSAGE);
    expect(facultyRepo.rows).toHaveLength(1);
  });

  it('allows a Dean when only the Dean/Secretary switch is on', async () => {
    const { service, config, qualsRepo } = createService(deanOn);

    const result = await service.addQualifications(
      'f1',
      qualificationDto,
      dean,
    );

    expect(config.getSettingValue).toHaveBeenCalledWith(DEAN_SECRETARY_KEY);
    expect(config.getSettingValue).not.toHaveBeenCalledWith(DEPARTMENT_HEAD_KEY);
    expect(result.added).toBe(1);
    expect(qualsRepo.rows).toHaveLength(1);
  });

  it('allows a Department Head when only the Department Head switch is on', async () => {
    const { service, config, qualsRepo } = createService(headOn);

    const result = await service.addQualifications(
      'f1',
      qualificationDto,
      headInOwnDepartment,
    );

    expect(config.getSettingValue).toHaveBeenCalledWith(DEPARTMENT_HEAD_KEY);
    expect(config.getSettingValue).not.toHaveBeenCalledWith(DEAN_SECRETARY_KEY);
    expect(result.added).toBe(1);
    expect(qualsRepo.rows).toHaveLength(1);
  });

  it('still rejects a Department Head from another department when on', async () => {
    const { service } = createService(headOn);

    await expect(
      service.addQualifications(
        'f1',
        qualificationDto,
        headInOtherDepartment,
      ),
    ).rejects.toThrow('You can only modify faculty in your own department.');
  });

  it('still scopes Department Head unavailability edits when the switch is on', async () => {
    const { service } = createService(headOn);

    await expect(
      (service as any).addUnavailability(
        'f1',
        unavailabilityDto,
        headInOtherDepartment,
      ),
    ).rejects.toThrow('You can only modify faculty in your own department.');
  });

  it('allows unavailability edits for each role under its own switch', async () => {
    const deanService = createService(deanOn);
    const headService = createService(headOn);

    await expect(
      (deanService.service as any).addUnavailability(
        'f1',
        unavailabilityDto,
        dean,
      ),
    ).resolves.toMatchObject({ source: 'local' });
    await expect(
      (headService.service as any).addUnavailability(
        'f1',
        unavailabilityDto,
        headInOwnDepartment,
      ),
    ).resolves.toMatchObject({ source: 'local' });
    expect(deanService.unavailabilityRepo.rows).toHaveLength(2);
    expect(headService.unavailabilityRepo.rows).toHaveLength(2);
  });

  it('lets administrators bypass both switches', async () => {
    const { service, config, facultyRepo } = createService(off);

    await expect(service.create(createDto, administrator)).resolves.toBeDefined();
    expect(config.getSettingValue).not.toHaveBeenCalled();
    expect(facultyRepo.rows).toHaveLength(2);
  });

  it('passes the authenticated profile through every unavailability route', () => {
    for (const method of [
      'addUnavailability',
      'updateUnavailability',
      'removeUnavailability',
    ]) {
      const start = controllerSource.indexOf(`async ${method}(`);
      expect(start).toBeGreaterThanOrEqual(0);
      const end = controllerSource.indexOf('\n  }', start);
      expect(end).toBeGreaterThan(start);
      const body = controllerSource.slice(start, end);
      expect(body).toMatch(/@Req\(\) req: any/);
      expect(body).toMatch(/req\.profile/);
    }
  });
});
