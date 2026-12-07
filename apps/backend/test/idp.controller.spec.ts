import 'reflect-metadata';
import { IdpController } from '../src/modules/idp/idp.controller';
import { IdpDeviceGuard } from '../src/modules/idp/idp-device.guard';

describe('IdpController room catalog', () => {
  it('returns active rooms through the device-key-protected route', async () => {
    const activeRooms = [
      {
        roomId: '1',
        roomNumber: '101',
        building: 'Main',
        roomType: 'lecture',
        capacity: 40,
        deptId: null,
        isActive: true,
      },
    ];
    const roomService = {
      findAll: jest.fn().mockResolvedValue(activeRooms),
    };
    const controller = Object.assign(Object.create(IdpController.prototype), {
      roomService,
    });
    const listRooms = Reflect.get(
      IdpController.prototype,
      'listRooms',
    ) as ((this: IdpController) => Promise<{ data: unknown[] }>) | undefined;

    expect(listRooms).toEqual(expect.any(Function));
    if (!listRooms) throw new Error('IDP rooms handler is missing.');
    await expect(listRooms?.call(controller)).resolves.toEqual({
      data: activeRooms,
    });
    expect(roomService.findAll).toHaveBeenCalledTimes(1);
    expect(Reflect.getMetadata('__guards__', listRooms)).toContain(
      IdpDeviceGuard,
    );
  });
});
