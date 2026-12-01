import { IdpSyncController } from '../src/modules/idp/idp.controller';

const dto = { departmentCode: 'CPE' };

function createController(values: Record<string, boolean> = {}) {
  const sync = {
    resolveDepartmentScope: jest.fn().mockResolvedValue('CPE'),
    syncFaculty: jest.fn().mockResolvedValue({ fetched: 0 }),
  };
  const config = {
    getSettingValue: jest.fn(async (key: string) => values[key] ?? false),
  };
  const controller = new (IdpSyncController as any)(
    sync,
    {},
    {},
    {},
    config,
  ) as IdpSyncController;

  return { controller, sync, config };
}

describe('IdpSyncController faculty-management switches', () => {
  it.each([
    { role: 'college_dean', profile: { role: 'college_dean', deptId: null } },
    { role: 'college_secretary', profile: { role: 'college_secretary', deptId: null } },
    { role: 'department_head', profile: { role: 'department_head', deptId: '10' } },
  ])('allows a $role refresh when faculty management is off', async ({ profile }) => {
    const { controller, sync, config } = createController();

    await expect(controller.syncFaculty(dto, { profile })).resolves.toEqual({
      data: { fetched: 0 },
    });
    expect(config.getSettingValue).not.toHaveBeenCalled();
    expect(sync.syncFaculty).toHaveBeenCalledWith(
      expect.objectContaining({ departmentCode: 'CPE' }),
    );
  });

  it('allows a refresh when the faculty-management switch is on', async () => {
    const { controller, sync } = createController({
      dean_secretary_faculty_management_enabled: true,
      department_head_faculty_management_enabled: true,
    });

    await expect(
      controller.syncFaculty(dto, { profile: { role: 'college_dean', deptId: null } }),
    ).resolves.toEqual({ data: { fetched: 0 } });
    expect(sync.syncFaculty).toHaveBeenCalledWith(
      expect.objectContaining({ departmentCode: 'CPE' }),
    );
  });
});
