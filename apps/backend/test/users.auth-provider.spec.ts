import { UsersService } from '../src/modules/users/users.service';
import { createFakeRepository } from './fakes/repository.fake';

function createService(options: {
  users?: Record<string, any>[];
  plano?: Record<string, any>;
} = {}) {
  const userRepo = createFakeRepository(options.users ?? [], {
    idKey: 'userId',
  });
  const presenceRepo = {
    find: jest.fn(async () => []),
    upsert: jest.fn(async () => ({
      identifiers: [],
      generatedMaps: [],
      raw: [],
    })),
  };
  const deptRepo = {
    findOne: jest.fn(async (args: any) =>
      args?.where?.deptId
        ? {
            deptId: args.where.deptId,
            deptCode: 'CPE',
            deptName: 'Computer Engineering',
          }
        : null,
    ),
  };
  const facultyRepo = { findOne: jest.fn(async () => null) };
  const createUser = jest.fn(async (_payload: any) => ({
    data: { user: { id: 'new-user' } },
    error: null,
  }));
  const updateUserById = jest.fn(async () => ({
    data: { user: {} },
    error: null,
  }));
  const supabase = {
    getAdminClient: () => ({
      auth: { admin: { createUser, updateUserById } },
    }),
  };
  const dispatcher = { dispatch: jest.fn(async () => undefined) };
  const recipients = { administrators: jest.fn(async () => []) };
  const planoAuth = {
    enabled: true,
    isReady: true,
    provider: 'plano',
    login: jest.fn(),
    bridgePasswordFor: jest.fn(() => 'bridge-password'),
    ...options.plano,
  };

  return {
    service: new UsersService(
      supabase as any,
      userRepo as any,
      presenceRepo as any,
      deptRepo as any,
      facultyRepo as any,
      dispatcher as any,
      recipients as any,
      planoAuth as any,
    ),
    userRepo,
    createUser,
    updateUserById,
    planoAuth,
  };
}

describe('UsersService auth provider lifecycle', () => {
  it('creates a Plano head with a random placeholder password', async () => {
    const { service, createUser } = createService();

    const saved = await service.create({
      email: 'head@wmsu.edu.ph',
      username: 'head',
      role: 'department_head',
      deptId: '1',
    } as any);

    const created = createUser.mock.calls[0][0] as any;
    expect(created.password).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.password).not.toBe('Admin!2345');
    expect(saved.authProvider).toBe('plano');
  });

  it('keeps the admin password for a local secretary', async () => {
    const { service, createUser } = createService();

    const saved = await service.create({
      email: 'secretary@wmsu.edu.ph',
      username: 'secretary',
      role: 'college_secretary',
      password: 'Admin!2345',
    });

    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({ password: 'Admin!2345' }),
    );
    expect(saved.authProvider).toBe('local');
  });

  it('rejects a local account with no password', async () => {
    const { service } = createService();

    await expect(
      service.create({
        email: 'secretary@wmsu.edu.ph',
        username: 'secretary',
        role: 'college_secretary',
      } as any),
    ).rejects.toThrow(/password is required/i);
  });

  it('blocks self-service password changes for a Plano head', async () => {
    const { service, updateUserById } = createService({
      users: [
        {
          userId: 'u1',
          username: 'head',
          email: 'head@wmsu.edu.ph',
          role: 'department_head',
          authProvider: 'plano',
          isActive: true,
        },
      ],
    });

    await expect(
      service.changeOwnPassword('u1', 'head@wmsu.edu.ph', 'pw', 'NewPass@123'),
    ).rejects.toThrow(/managed by Plano/i);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('restores a local provider with a random password when a Plano head is demoted', async () => {
    const { service, updateUserById } = createService({
      users: [
        {
          userId: 'u1',
          username: 'head',
          email: 'head@wmsu.edu.ph',
          role: 'department_head',
          deptId: '1',
          authProvider: 'plano',
          isActive: true,
        },
      ],
    });

    const saved = await service.update('u1', {
      role: 'college_secretary',
      deptId: null,
    });

    expect(saved.authProvider).toBe('local');
    expect(updateUserById).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        password: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      }),
    );
  });

  it('switches a promoted head to Plano and sets the bridge immediately', async () => {
    const { service, updateUserById } = createService({
      users: [
        {
          userId: 'u1',
          username: 'secretary',
          email: 'secretary@wmsu.edu.ph',
          role: 'college_secretary',
          authProvider: 'local',
          isActive: true,
        },
      ],
    });

    const saved = await service.update('u1', {
      role: 'department_head',
      deptId: '1',
    });

    expect(saved.authProvider).toBe('plano');
    expect(updateUserById).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ password: 'bridge-password' }),
    );
  });

  it('keeps a local head on the local provider when only their profile changes', async () => {
    const { service, updateUserById } = createService({
      users: [
        {
          userId: 'u1',
          username: 'head',
          email: 'head@wmsu.edu.ph',
          role: 'department_head',
          deptId: '1',
          authProvider: 'local',
          isActive: true,
        },
      ],
    });

    const saved = await service.update('u1', { username: 'head-renamed' });

    expect(saved.authProvider).toBe('local');
    expect(updateUserById).toHaveBeenCalledTimes(1);
    expect(updateUserById).toHaveBeenCalledWith(
      'u1',
      expect.not.objectContaining({ password: expect.anything() }),
    );
  });

  it('does not flip the provider when Supabase cannot set the bridge', async () => {
    const { service, updateUserById, userRepo } = createService({
      users: [
        {
          userId: 'u1',
          username: 'secretary',
          email: 'secretary@wmsu.edu.ph',
          role: 'college_secretary',
          authProvider: 'local',
          isActive: true,
        },
      ],
    });
    updateUserById.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'Auth is down' },
    });

    await expect(
      service.update('u1', { role: 'department_head', deptId: '1' }),
    ).rejects.toThrow(/could not be updated/i);

    expect(userRepo.save).not.toHaveBeenCalled();
  });

  it('maps a thrown provider-password sync failure without saving', async () => {
    const { service, updateUserById, userRepo } = createService({
      users: [
        {
          userId: 'u1',
          username: 'secretary',
          email: 'secretary@wmsu.edu.ph',
          role: 'college_secretary',
          authProvider: 'local',
          isActive: true,
        },
      ],
    });
    updateUserById.mockRejectedValueOnce(new Error('Auth is down'));

    let caught: unknown;
    try {
      await service.update('u1', { role: 'department_head', deptId: '1' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toMatchObject({
      status: 503,
      response: {
        code: 'AUTH_PROVIDER_SYNC_FAILED',
      },
    });
    expect((caught as Error).message).toMatch(/could not be updated/i);
    expect(userRepo.save).not.toHaveBeenCalled();
  });
});
