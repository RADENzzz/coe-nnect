import { BadRequestException } from '@nestjs/common';
import { SystemConfigService } from '../src/modules/system-config/system-config.service';
import { createFakeRepository } from './fakes/repository.fake';

const SWITCH_KEY = 'dean_secretary_faculty_management_enabled';

describe('SystemConfigService faculty management switch', () => {
  let settings: ReturnType<typeof createFakeRepository>;
  let service: SystemConfigService;

  beforeEach(() => {
    settings = createFakeRepository([], { idKey: 'settingKey' });
    service = new SystemConfigService(
      settings as any,
      createFakeRepository() as any,
    );
  });

  it('defaults Dean/Secretary faculty management to disabled', () => {
    expect(service.getSettingDefaults()[SWITCH_KEY]).toBe(false);
  });

  it('accepts a boolean switch value', async () => {
    await service.updateSettings({ [SWITCH_KEY]: true });

    expect(settings.rows).toEqual([
      expect.objectContaining({ settingKey: SWITCH_KEY, value: true }),
    ]);
  });

  it('rejects a string switch value', async () => {
    await expect(
      service.updateSettings({ [SWITCH_KEY]: 'true' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(settings.rows).toEqual([]);
  });

  it('uses the default when the switch has no persisted row', async () => {
    await expect(service.getSettingValue(SWITCH_KEY)).resolves.toBe(false);
  });

  it('returns the persisted switch value', async () => {
    settings.rows.push({ settingKey: SWITCH_KEY, value: true });

    await expect(service.getSettingValue(SWITCH_KEY)).resolves.toBe(true);
  });
});
