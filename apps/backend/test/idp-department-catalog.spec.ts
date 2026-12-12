import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IdpController } from '../src/modules/idp/idp.controller';
import { IdpDepartmentCatalogService } from '../src/modules/idp/idp-department-catalog.service';
import { IdpDeviceGuard } from '../src/modules/idp/idp-device.guard';
import { Department } from '../src/modules/departments/entities/department.entity';
import type { Repository } from 'typeorm';

describe('IDP department catalog', () => {
  const departments = [
    {
      deptId: '1',
      deptCode: 'CPE',
      deptName: 'Computer Engineering',
      description: 'Computer engineering department',
      isActive: true,
    },
    {
      deptId: '2',
      deptCode: 'EE',
      deptName: 'Electrical Engineering',
      description: null,
      isActive: false,
    },
  ];

  function buildService(find: jest.Mock) {
    const repository = { find };
    return new IdpDepartmentCatalogService(
      repository as unknown as Repository<Department>,
    );
  }

  it('returns active departments with the IDP catalog fields by default', async () => {
    const find = jest.fn().mockResolvedValue([departments[0]]);
    const service = buildService(find);

    await expect(service.listDepartments()).resolves.toEqual([
      {
        dept_id: '1',
        dept_code: 'CPE',
        dept_name: 'Computer Engineering',
        description: 'Computer engineering department',
        is_active: true,
      },
    ]);
    expect(find).toHaveBeenCalledWith({
      where: { isActive: true },
      order: { deptName: 'ASC' },
    });
  });

  it('includes inactive departments on request', async () => {
    const find = jest.fn().mockResolvedValue(departments);
    const service = buildService(find);

    await expect(service.listDepartments(true)).resolves.toEqual([
      {
        dept_id: '1',
        dept_code: 'CPE',
        dept_name: 'Computer Engineering',
        description: 'Computer engineering department',
        is_active: true,
      },
      {
        dept_id: '2',
        dept_code: 'EE',
        dept_name: 'Electrical Engineering',
        description: null,
        is_active: false,
      },
    ]);
    expect(find).toHaveBeenCalledWith({
      where: undefined,
      order: { deptName: 'ASC' },
    });
  });

  it('mounts the department route behind the IDP device guard', async () => {
    const entries = [
      {
        dept_id: '1',
        dept_code: 'CPE',
        dept_name: 'Computer Engineering',
        description: null,
        is_active: true,
      },
    ];
    const departmentCatalog = {
      listDepartments: jest.fn().mockResolvedValue(entries),
    };
    const controller = Object.assign(Object.create(IdpController.prototype), {
      departmentCatalog,
    });

    await expect(
      controller.listDepartments(undefined),
    ).resolves.toEqual({ data: entries });
    expect(departmentCatalog.listDepartments).toHaveBeenCalledWith(false);

    const handler = IdpController.prototype.listDepartments;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('departments');
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
      IdpDeviceGuard,
    );
  });
});
