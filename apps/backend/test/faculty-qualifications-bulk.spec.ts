import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FacultyService } from '../src/modules/faculty/faculty.service';
import type { BulkAddQualificationsDto } from '../src/modules/faculty/dto/bulk-add-qualifications.dto';
import { createFakeRepository } from './fakes/repository.fake';

const dto = (subjectIds: string[]): BulkAddQualificationsDto => ({ subjectIds });
const dean = { role: 'college_dean', deptId: null } as any;

describe('FacultyService.addQualifications', () => {
  let facultyRepo: ReturnType<typeof createFakeRepository>;
  let qualsRepo: ReturnType<typeof createFakeRepository>;
  let subjectsRepo: ReturnType<typeof createFakeRepository>;
  let departments: { assertDepartmentActive: jest.Mock };
  let service: FacultyService;

  beforeEach(() => {
    facultyRepo = createFakeRepository([{ facultyId: 'f1', deptId: '10' }], {
      idKey: 'facultyId',
    });
    qualsRepo = createFakeRepository([], { idKey: 'qualId', autoId: true });
    subjectsRepo = createFakeRepository(
      [
        { subjectId: '1', subjectCode: 'A' },
        { subjectId: '2', subjectCode: 'B' },
        { subjectId: '3', subjectCode: 'C' },
      ],
      { idKey: 'subjectId' },
    );
    departments = { assertDepartmentActive: jest.fn() };
    service = new FacultyService(
      facultyRepo as any,
      qualsRepo as any,
      createFakeRepository() as any,
      subjectsRepo as any,
      createFakeRepository() as any,
      departments as any,
      {
        getSettingValue: jest.fn().mockResolvedValue(true),
      } as any,
    );
  });

  it('de-duplicates ids and saves only new qualifications', async () => {
    const result = await service.addQualifications(
      'f1',
      dto(['1', '1', '2']),
      dean,
    );

    expect(result.added).toBe(2);
    expect(qualsRepo.rows).toHaveLength(2);
    expect(qualsRepo.save).toHaveBeenCalledTimes(2);
    expect(
      result.qualifications.map((q) => String(q.subjectId)).sort(),
    ).toEqual(['1', '2']);
  });

  it('skips subjects that are already qualified', async () => {
    qualsRepo.rows.push({
      qualId: '99',
      facultyId: 'f1',
      subjectId: '1',
      sourceSystem: 'seed',
    });

    const result = await service.addQualifications('f1', dto(['1', '2']), dean);

    expect(result.added).toBe(1);
    expect(qualsRepo.rows.filter((row) => row.subjectId === '1')).toHaveLength(
      1,
    );
    expect(qualsRepo.save).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown subject id', async () => {
    await expect(
      service.addQualifications('f1', dto(['9']), dean),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an empty subject list', async () => {
    await expect(
      service.addQualifications('f1', dto([]), dean),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('skips a concurrent duplicate without failing the batch', async () => {
    qualsRepo.save.mockRejectedValueOnce({ code: '23505' });

    const result = await service.addQualifications('f1', dto(['1', '2']), dean);

    expect(result.added).toBe(1);
    expect(qualsRepo.rows.map((row) => row.subjectId)).toEqual(['2']);
  });

  it('still enforces department-head ownership', async () => {
    const head = { role: 'department_head', deptId: '99' } as any;
    await expect(
      service.addQualifications('f1', dto(['1']), head),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('registers an audited bulk-add route on the faculty controller', () => {
    const source = readFileSync(
      join(__dirname, '../src/modules/faculty/faculty.controller.ts'),
      'utf8',
    );
    expect(source).toContain("@Post(':id/qualifications/bulk-add')");
    expect(source).toContain("action: 'faculty.qualification.bulk_add'");
  });
});
