import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FacultyService } from '../src/modules/faculty/faculty.service';
import type { CreateFacultyDto } from '../src/modules/faculty/dto/create-faculty.dto';
import { createFakeRepository } from './fakes/repository.fake';

const SWITCH_KEY = 'dean_secretary_faculty_management_enabled';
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

function createService(switchEnabled: boolean) {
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
    getSettingValue: jest.fn().mockResolvedValue(switchEnabled),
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

describe('FacultyService faculty-management switch', () => {
  it('rejects a Dean qualification change when the switch is off', async () => {
    const { service, config, qualsRepo } = createService(false);

    await expect(
      service.addQualifications('f1', qualificationDto, dean),
    ).rejects.toThrow(BLOCKED_MESSAGE);
    expect(config.getSettingValue).toHaveBeenCalledWith(SWITCH_KEY);
    expect(qualsRepo.rows).toEqual([]);
  });

  it('rejects a Secretary create when the switch is off', async () => {
    const { service, facultyRepo } = createService(false);

    await expect(service.create(createDto, secretary)).rejects.toThrow(
      BLOCKED_MESSAGE,
    );
    expect(facultyRepo.rows).toHaveLength(1);
  });

  it('still rejects a Department Head from another department when off', async () => {
    const { service, config } = createService(false);

    await expect(
      service.addQualifications(
        'f1',
        qualificationDto,
        headInOtherDepartment,
      ),
    ).rejects.toThrow('You can only modify faculty in your own department.');
    expect(config.getSettingValue).not.toHaveBeenCalled();
  });

  it('allows a Department Head in their own department when off', async () => {
    const { service, qualsRepo, config } = createService(false);

    const result = await service.addQualifications(
      'f1',
      qualificationDto,
      headInOwnDepartment,
    );

    expect(result.added).toBe(1);
    expect(qualsRepo.rows).toHaveLength(1);
    expect(config.getSettingValue).not.toHaveBeenCalled();
  });

  it('allows a Dean when the switch is on', async () => {
    const { service, config, qualsRepo } = createService(true);

    const result = await service.addQualifications(
      'f1',
      qualificationDto,
      dean,
    );

    expect(config.getSettingValue).toHaveBeenCalledWith(SWITCH_KEY);
    expect(result.added).toBe(1);
    expect(qualsRepo.rows).toHaveLength(1);
  });

  it('blocks all local unavailability mutations when the switch is off', async () => {
    const { service, config, unavailabilityRepo } = createService(false);

    await expect(
      (service as any).addUnavailability('f1', unavailabilityDto, dean),
    ).rejects.toThrow(BLOCKED_MESSAGE);
    await expect(
      (service as any).updateUnavailability(
        'f1',
        'u1',
        { reason: 'blocked' },
        secretary,
      ),
    ).rejects.toThrow(BLOCKED_MESSAGE);
    await expect(
      (service as any).removeUnavailability('f1', 'u1', dean),
    ).rejects.toThrow(BLOCKED_MESSAGE);

    expect(config.getSettingValue).toHaveBeenCalledWith(SWITCH_KEY);
    expect(unavailabilityRepo.rows).toHaveLength(1);
    expect(unavailabilityRepo.rows[0].reason).toBeNull();
  });

  it('still scopes Department Head unavailability edits when the switch is off', async () => {
    const { service, config } = createService(false);

    await expect(
      (service as any).addUnavailability(
        'f1',
        unavailabilityDto,
        headInOtherDepartment,
      ),
    ).rejects.toThrow('You can only modify faculty in your own department.');
    expect(config.getSettingValue).not.toHaveBeenCalled();
  });

  it('allows a Department Head in their own department to edit unavailability when off', async () => {
    const { service, config, unavailabilityRepo } = createService(false);

    const result = await (service as any).addUnavailability(
      'f1',
      unavailabilityDto,
      headInOwnDepartment,
    );

    expect(result.source).toBe('local');
    expect(unavailabilityRepo.rows).toHaveLength(2);
    expect(config.getSettingValue).not.toHaveBeenCalled();
  });

  it('allows a Dean to edit unavailability when the switch is on', async () => {
    const { service, config, unavailabilityRepo } = createService(true);

    const result = await (service as any).addUnavailability(
      'f1',
      unavailabilityDto,
      dean,
    );

    expect(config.getSettingValue).toHaveBeenCalledWith(SWITCH_KEY);
    expect(result.source).toBe('local');
    expect(unavailabilityRepo.rows).toHaveLength(2);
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
