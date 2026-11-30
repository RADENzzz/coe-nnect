import { ForbiddenException } from '@nestjs/common';
import { FacultyService } from '../src/modules/faculty/faculty.service';
import type { CreateFacultyDto } from '../src/modules/faculty/dto/create-faculty.dto';
import { createFakeRepository } from './fakes/repository.fake';

const SWITCH_KEY = 'dean_secretary_faculty_management_enabled';
const BLOCKED_MESSAGE =
  'Faculty management is disabled by system configuration.';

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
  const config = {
    getSettingValue: jest.fn().mockResolvedValue(switchEnabled),
  };
  const service = new (FacultyService as any)(
    facultyRepo,
    qualsRepo,
    createFakeRepository(),
    subjectsRepo,
    createFakeRepository(),
    { assertDepartmentActive: jest.fn() },
    config,
  ) as FacultyService;

  return { service, facultyRepo, qualsRepo, config };
}

const createDto: CreateFacultyDto = {
  firstName: 'New',
  lastName: 'Faculty',
  deptId: '10',
  classification: 'regular',
};

const qualificationDto = { subjectIds: ['1'] };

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
});
