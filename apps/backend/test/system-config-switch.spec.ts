import { BadRequestException } from '@nestjs/common';
import { SystemConfigService } from '../src/modules/system-config/system-config.service';
import { createFakeRepository } from './fakes/repository.fake';

const DEAN_SECRETARY_KEY = 'dean_secretary_faculty_management_enabled';
const DEPARTMENT_HEAD_KEY = 'department_head_faculty_management_enabled';

describe('SystemConfigService faculty management switches', () => {
  let settings: ReturnType<typeof createFakeRepository>;
  let service: SystemConfigService;

  beforeEach(() => {
    settings = createFakeRepository([], { idKey: 'settingKey' });
    service = new SystemConfigService(
      settings as any,
      createFakeRepository() as any,
    );
  });

  it.each([DEAN_SECRETARY_KEY, DEPARTMENT_HEAD_KEY])(
    'defaults %s to disabled',
    (key) => {
      expect(service.getSettingDefaults()[key]).toBe(false);
    },
  );

  it.each([DEAN_SECRETARY_KEY, DEPARTMENT_HEAD_KEY])(
    'accepts a boolean value for %s',
    async (key) => {
      await service.updateSettings({ [key]: true });

      expect(settings.rows).toEqual([
        expect.objectContaining({ settingKey: key, value: true }),
      ]);
    },
  );

  it.each([DEAN_SECRETARY_KEY, DEPARTMENT_HEAD_KEY])(
    'rejects a string value for %s',
    async (key) => {
      await expect(service.updateSettings({ [key]: 'true' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(settings.rows).toEqual([]);
    },
  );

  it.each([DEAN_SECRETARY_KEY, DEPARTMENT_HEAD_KEY])(
    'uses the default when %s has no persisted row',
    async (key) => {
      await expect(service.getSettingValue(key)).resolves.toBe(false);
    },
  );

  it.each([DEAN_SECRETARY_KEY, DEPARTMENT_HEAD_KEY])(
    'returns the persisted value for %s',
    async (key) => {
      settings.rows.push({ settingKey: key, value: true });

      await expect(service.getSettingValue(key)).resolves.toBe(true);
    },
  );

  it('persists the two switches independently', async () => {
    await service.updateSettings({
      [DEAN_SECRETARY_KEY]: true,
      [DEPARTMENT_HEAD_KEY]: false,
    });

    expect(settings.rows).toEqual([
      expect.objectContaining({ settingKey: DEAN_SECRETARY_KEY, value: true }),
      expect.objectContaining({ settingKey: DEPARTMENT_HEAD_KEY, value: false }),
    ]);
  });
});
