import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IdpController } from '../src/modules/idp/idp.controller';
import { IdpDeviceGuard } from '../src/modules/idp/idp-device.guard';
import { IdpSubjectCatalogService } from '../src/modules/idp/idp-subject-catalog.service';
import { Subject } from '../src/modules/subjects/entities/subject.entity';
import type { Repository } from 'typeorm';

describe('IDP subject catalog', () => {
  const subjects = [
    {
      subjectCode: 'CPE 101',
      title: 'Programming I',
      isActive: true,
      subjectId: '1',
    },
    {
      subjectCode: 'CPE 102',
      title: 'Programming II',
      isActive: false,
      subjectId: '2',
    },
  ];

  it('returns all subjects with only IDP catalog fields', async () => {
    const repository = {
      find: jest.fn().mockResolvedValue(subjects),
    };
    const service = new IdpSubjectCatalogService(
      repository as unknown as Repository<Subject>,
    );

    await expect(service.listSubjects()).resolves.toEqual([
      {
        subject_code: 'CPE 101',
        subject_name: 'Programming I',
        is_active: true,
      },
      {
        subject_code: 'CPE 102',
        subject_name: 'Programming II',
        is_active: false,
      },
    ]);
    expect(repository.find).toHaveBeenCalledWith({
      order: { subjectCode: 'ASC' },
    });
  });

  it('returns the catalog in the IDP response envelope', async () => {
    const entries = [
      {
        subject_code: 'CPE 101',
        subject_name: 'Programming I',
        is_active: true,
      },
    ];
    const catalog = {
      listSubjects: jest.fn().mockResolvedValue(entries),
    };
    const controller = new IdpController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      catalog as never,
      {} as never,
    );

    await expect(controller.subjects()).resolves.toEqual({ data: entries });
  });

  it('mounts the catalog route behind the IDP device guard', () => {
    const handler = IdpController.prototype.subjects;

    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('subjects');
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
      IdpDeviceGuard,
    );
  });
});
