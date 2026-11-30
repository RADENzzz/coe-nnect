import { IdpSyncController } from '../src/modules/idp/idp.controller';

const DEAN_SECRETARY_KEY = 'dean_secretary_faculty_management_enabled';
const DEPARTMENT_HEAD_KEY = 'department_head_faculty_management_enabled';
const BLOCKED_MESSAGE =
  'Faculty management is disabled by system configuration.';

const dean = { role: 'college_dean', deptId: null } as any;
const secretary = { role: 'college_secretary', deptId: null } as any;
const head = { role: 'department_head', deptId: '10' } as any;

function createController(values: Record<string, boolean>) {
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
  const dto = { departmentCode: 'CPE' };

  it.each([
    { role: 'college_dean', profile: dean, key: DEAN_SECRETARY_KEY },
    { role: 'college_secretary', profile: secretary, key: DEAN_SECRETARY_KEY },
    { role: 'department_head', profile: head, key: DEPARTMENT_HEAD_KEY },
  ])('blocks a $role refresh when its switch is off', async ({ profile, key }) => {
    const { controller, sync, config } = createController({});

    await expect(controller.syncFaculty(dto, { profile })).rejects.toThrow(
      BLOCKED_MESSAGE,
    );
    expect(config.getSettingValue).toHaveBeenCalledWith(key);
    expect(sync.resolveDepartmentScope).not.toHaveBeenCalled();
    expect(sync.syncFaculty).not.toHaveBeenCalled();
  });

  it.each([
    {
      role: 'college_dean',
      profile: dean,
      values: { [DEAN_SECRETARY_KEY]: true },
      key: DEAN_SECRETARY_KEY,
    },
    {
      role: 'department_head',
      profile: head,
      values: { [DEPARTMENT_HEAD_KEY]: true },
      key: DEPARTMENT_HEAD_KEY,
    },
  ])('allows a $role refresh when its switch is on', async ({ profile, values, key }) => {
    const { controller, sync, config } = createController(values);

    await expect(controller.syncFaculty(dto, { profile })).resolves.toEqual({
      data: { fetched: 0 },
    });
    expect(config.getSettingValue).toHaveBeenCalledWith(key);
    expect(sync.syncFaculty).toHaveBeenCalledWith(
      expect.objectContaining({ departmentCode: 'CPE' }),
    );
  });

  it('does not let the Dean switch enable Department Head refresh', async () => {
    const { controller, sync } = createController({
      [DEAN_SECRETARY_KEY]: true,
    });

    await expect(controller.syncFaculty(dto, { profile: head })).rejects.toThrow(
      BLOCKED_MESSAGE,
    );
    expect(sync.syncFaculty).not.toHaveBeenCalled();
  });
});
