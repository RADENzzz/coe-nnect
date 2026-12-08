import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from '../src/modules/auth/auth.service';
import { PlanoAuthError } from '../src/modules/plano-auth/plano-auth-client.service';
import { createFakeRepository } from './fakes/repository.fake';

function createService(
  signInResult: any,
  profiles: Record<string, any>[] = [],
  maintenance = { active: false, title: null, message: null },
  consumeLoginToken = jest.fn().mockResolvedValue(undefined),
  planoOverrides: Record<string, any> = {},
  signInWithPasswordOverride?: jest.Mock,
) {
  const signInWithPassword =
    signInWithPasswordOverride ??
    jest.fn(() =>
      signInResult instanceof Error
        ? Promise.reject(signInResult)
        : Promise.resolve(signInResult),
    );
  const adminUpdateUserById = jest
    .fn()
    .mockResolvedValue({ data: { user: { id: 'user-head' } }, error: null });
  const supabase = {
    getClient: () => ({ auth: { signInWithPassword } }),
    getAdminClient: () => ({
      auth: { admin: { updateUserById: adminUpdateUserById } },
    }),
  };
  const systemStatus = {
    getMaintenanceNotice: jest.fn().mockResolvedValue(maintenance),
  };
  const userRepo = createFakeRepository(profiles, { idKey: 'userId' });
  const cap = { consumeLoginToken };
  const planoAuth = {
    enabled: false,
    isReady: false,
    provider: 'local',
    login: jest.fn(),
    bridgePasswordFor: jest.fn(() => 'bridge-password'),
    ...planoOverrides,
  };
  return {
    service: new AuthService(
      supabase as any,
      systemStatus as any,
      userRepo as any,
      cap as any,
      planoAuth as any,
    ),
    userRepo,
    cap,
    signInWithPassword,
    adminUpdateUserById,
    planoAuth,
  };
}

describe('AuthService', () => {
  it('rejects invalid Supabase credentials', async () => {
    const { service } = createService({
      data: { session: null, user: null },
      error: { message: 'Invalid login credentials' },
    });

    await expect(
      service.login('missing@wmsu.edu.ph', 'wrong-password', 'cap-token'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('returns 503 instead of 401 when Supabase auth is unreachable', async () => {
    const { service } = createService({
      data: { session: null, user: null },
      error: {
        name: 'AuthRetryableFetchError',
        status: 0,
        message: 'fetch failed',
      },
    });

    expect.assertions(2);
    try {
      await service.login('head@wmsu.edu.ph', 'correct-password', 'cap-token');
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect((err as ServiceUnavailableException).getResponse()).toMatchObject({
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      });
    }
  });

  it('returns 503 when the Supabase client throws a network error', async () => {
    const { service } = createService(new TypeError('fetch failed'));

    await expect(
      service.login('head@wmsu.edu.ph', 'correct-password', 'cap-token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('still returns 401 for genuinely invalid credentials', async () => {
    const { service } = createService({
      data: { session: null, user: null },
      error: { status: 400, message: 'Invalid login credentials' },
    });

    await expect(
      service.login('head@wmsu.edu.ph', 'wrong-password', 'cap-token'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a deactivated profile after a valid password', async () => {
    const { service } = createService(
      {
        data: {
          session: { access_token: 'token', refresh_token: 'refresh' },
          user: { id: 'user-inactive' },
        },
        error: null,
      },
      [
        {
          userId: 'user-inactive',
          username: 'inactive',
          email: 'inactive@wmsu.edu.ph',
          role: 'department_head',
          deptId: '1',
          isActive: false,
        },
      ],
    );

    await expect(
      service.login('inactive@wmsu.edu.ph', 'correct-password', 'cap-token'),
    ).rejects.toThrow('Account is deactivated');
  });

  it('rejects a non-admin sign-in while maintenance mode is on', async () => {
    const { service } = createService(
      {
        data: {
          session: { access_token: 'token', refresh_token: 'refresh' },
          user: { id: 'user-head' },
        },
        error: null,
      },
      [
        {
          userId: 'user-head',
          username: 'head',
          email: 'head@wmsu.edu.ph',
          role: 'department_head',
          deptId: '1',
          isActive: true,
        },
      ],
      {
        active: true,
        title: 'Scheduled maintenance',
        message: 'CoE-NNECT is down for upgrades.',
      },
    );

    await expect(
      service.login('head@wmsu.edu.ph', 'correct-password', 'cap-token'),
    ).rejects.toThrow('CoE-NNECT is down for upgrades.');
  });

  it('consumes the Cap token before checking the password', async () => {
    const { service, cap } = createService(
      {
        data: {
          session: { access_token: 'token', refresh_token: 'refresh' },
          user: { id: 'user-head' },
        },
        error: null,
      },
      [
        {
          userId: 'user-head',
          username: 'head',
          email: 'head@wmsu.edu.ph',
          role: 'department_head',
          deptId: '1',
          isActive: true,
        },
      ],
    );

    await service.login('head@wmsu.edu.ph', 'correct-password', 'solved-token');

    expect(cap.consumeLoginToken).toHaveBeenCalledWith('solved-token');
  });

  it('does not contact Supabase when the Cap token is rejected', async () => {
    const capError = new BadRequestException({
      code: 'CAPTCHA_FAILED',
      message: 'Human verification failed.',
    });
    const consumeLoginToken = jest.fn().mockRejectedValue(capError);
    const { service, signInWithPassword } = createService(
      {
        data: { session: null, user: null },
        error: { message: 'Invalid login credentials' },
      },
      [],
      { active: false, title: null, message: null },
      consumeLoginToken,
    );

    await expect(
      service.login('head@wmsu.edu.ph', 'correct-password', 'bad-token'),
    ).rejects.toBe(capError);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  describe('reauthenticate', () => {
    const success = {
      data: {
        session: { access_token: 'token', refresh_token: 'refresh' },
        user: { id: 'user-head' },
      },
      error: null,
    };

    it('verifies the signed-in user password', async () => {
      const { service } = createService(success);

      await expect(
        service.reauthenticate('user-head', 'head@wmsu.edu.ph', 'correct'),
      ).resolves.toEqual({ verified: true });
    });

    it('rejects a wrong password with a 400 so the SPA is not signed out', async () => {
      const { service } = createService({
        data: { session: null, user: null },
        error: { status: 400, message: 'Invalid login credentials' },
      });

      await expect(
        service.reauthenticate('user-head', 'head@wmsu.edu.ph', 'wrong'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects credentials for a different account', async () => {
      const { service } = createService({
        data: {
          session: { access_token: 'token', refresh_token: 'refresh' },
          user: { id: 'someone-else' },
        },
        error: null,
      });

      await expect(
        service.reauthenticate('user-head', 'other@wmsu.edu.ph', 'correct'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('requires an email on the session', async () => {
      const { service } = createService(success);

      await expect(
        service.reauthenticate('user-head', undefined, 'correct'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    const planoHead = {
      userId: 'user-head',
      username: 'head',
      email: 'head@wmsu.edu.ph',
      role: 'department_head',
      deptId: '1',
      isActive: true,
      authProvider: 'plano',
    };
    const planoProfile = {
      account_id: 201,
      email: 'head@wmsu.edu.ph',
      wmsu_id_number: 'F-201',
      is_department_head: true,
      account_status: 'active',
      department_code: 'CPE',
    };

    it('re-verifies a Plano head against Plano, not Supabase', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn().mockResolvedValue({ profile: planoProfile }),
      };
      const { service, signInWithPassword } = createService(
        success,
        [planoHead],
        undefined,
        undefined,
        plano,
      );

      await expect(
        service.reauthenticate('user-head', 'head@wmsu.edu.ph', 'plano-pw'),
      ).resolves.toEqual({ verified: true });

      expect(plano.login).toHaveBeenCalledWith(
        'head@wmsu.edu.ph',
        'plano-pw',
      );
      expect(signInWithPassword).not.toHaveBeenCalled();
    });

    it('keeps a wrong Plano password as a 400 so the SPA stays signed in', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest
          .fn()
          .mockRejectedValue(
            new PlanoAuthError(
              401,
              'INVALID_CREDENTIALS',
              'Invalid email or password.',
            ),
          ),
      };
      const { service } = createService(
        success,
        [planoHead],
        undefined,
        undefined,
        plano,
      );

      await expect(
        service.reauthenticate('user-head', 'head@wmsu.edu.ph', 'wrong'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reports a Plano outage as 503, not a bad password', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest
          .fn()
          .mockRejectedValue(
            new PlanoAuthError(
              503,
              'PLANO_AUTH_UNAVAILABLE',
              'Plano is down.',
            ),
          ),
      };
      const { service } = createService(
        success,
        [planoHead],
        undefined,
        undefined,
        plano,
      );

      const error = await service
        .reauthenticate('user-head', 'head@wmsu.edu.ph', 'pw')
        .catch((err) => err);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(error.getResponse()).toMatchObject({
        code: 'PLANO_AUTH_UNAVAILABLE',
      });
    });

    it('keeps the Supabase path for a local user', async () => {
      const { service, signInWithPassword, planoAuth } = createService(
        success,
        [
          {
            userId: 'user-head',
            username: 'head',
            email: 'head@wmsu.edu.ph',
            role: 'department_head',
            deptId: '1',
            isActive: true,
            authProvider: 'local',
          },
        ],
      );

      await service.reauthenticate('user-head', 'head@wmsu.edu.ph', 'local-pw');

      expect(planoAuth.login).not.toHaveBeenCalled();
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'head@wmsu.edu.ph',
        password: 'local-pw',
      });
    });
  });

  describe('Plano Department Head login', () => {
    const headProfile = {
      userId: 'user-head',
      username: 'head',
      email: 'head@wmsu.edu.ph',
      role: 'department_head',
      deptId: '1',
      isActive: true,
      authProvider: 'local',
      wmsuId: null,
    };
    const planoProfile = {
      account_id: 201,
      email: 'head@wmsu.edu.ph',
      wmsu_id_number: 'F-201',
      is_department_head: true,
      account_status: 'active',
      department_code: 'CPE',
    };
    const bridgeSession = {
      data: {
        session: { access_token: 'access', refresh_token: 'refresh' },
        user: { id: 'user-head' },
      },
      error: null,
    };

    it('verifies a head with Plano and mints the session with the bridge password', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn().mockResolvedValue({ profile: planoProfile }),
      };
      const { service, signInWithPassword, userRepo } = createService(
        bridgeSession,
        [headProfile],
        undefined,
        undefined,
        plano,
      );

      const response = await service.login(
        'HEAD@wmsu.edu.ph',
        'plano-password',
        'cap-token',
      );

      expect(plano.login).toHaveBeenCalledWith(
        'head@wmsu.edu.ph',
        'plano-password',
      );
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'head@wmsu.edu.ph',
        password: 'bridge-password',
      });
      expect(response.user.authProvider).toBe('plano');
      expect(userRepo.rows[0]).toMatchObject({
        authProvider: 'plano',
        planoAccountId: '201',
        wmsuId: 'F-201',
      });
    });

    it('persists only permitted columns without restoring concurrently changed fields', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn().mockResolvedValue({ profile: planoProfile }),
      };
      const { service, userRepo } = createService(
        bridgeSession,
        [
          {
            ...headProfile,
            employeeId: 'EMP-1',
            wmsuId: 'F-EXISTING',
            updatedAt: new Date(1),
          },
        ],
        undefined,
        undefined,
        plano,
      );

      const originalProfile = { ...userRepo.rows[0] };
      userRepo.findOne.mockImplementationOnce(async () => ({
        ...originalProfile,
      }));

      const realUpdate = userRepo.update.getMockImplementation();
      const concurrentlyChanged = {
        username: 'renamed-concurrently',
        email: 'concurrent@wmsu.edu.ph',
        role: 'college_dean',
        deptId: '999',
        facultyId: '999',
        isActive: false,
        employeeId: 'EMP-CONCURRENT',
        wmsuId: 'F-CONCURRENT',
        updatedAt: new Date(123456),
      };
      userRepo.update.mockImplementationOnce(async (id, patch) => {
        Object.assign(userRepo.rows[0], concurrentlyChanged);
        if (realUpdate) return realUpdate({ userId: id }, patch);
        return { affected: 1 };
      });

      await service.login(originalProfile.email, 'pw', 'cap-token');

      expect(userRepo.save).not.toHaveBeenCalled();
      expect(userRepo.update).toHaveBeenCalledTimes(1);

      const [id, patch] = userRepo.update.mock.calls[0];
      expect(id).toBe(originalProfile.userId);
      expect(Object.keys(patch).sort()).toEqual([
        'authProvider',
        'planoAccountId',
        'planoLastVerifiedAt',
      ]);
      expect(patch).toEqual({
        authProvider: 'plano',
        planoAccountId: '201',
        planoLastVerifiedAt: expect.any(Date),
      });
      expect(userRepo.rows[0]).toMatchObject(concurrentlyChanged);
      expect(userRepo.rows[0]).toMatchObject({
        authProvider: 'plano',
        planoAccountId: '201',
        planoLastVerifiedAt: expect.any(Date),
      });
    });

    it('never forwards a Dean password to Plano', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn(),
      };
      const { service, signInWithPassword } = createService(
        {
          data: {
            session: { access_token: 'access', refresh_token: 'refresh' },
            user: { id: 'user-dean' },
          },
          error: null,
        },
        [
          {
            userId: 'user-dean',
            username: 'dean',
            email: 'dean@wmsu.edu.ph',
            role: 'college_dean',
            deptId: null,
            isActive: true,
            authProvider: 'local',
          },
        ],
        undefined,
        undefined,
        plano,
      );

      await service.login('dean@wmsu.edu.ph', 'dean-password', 'cap-token');

      expect(plano.login).not.toHaveBeenCalled();
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'dean@wmsu.edu.ph',
        password: 'dean-password',
      });
    });

    it.each(['college_dean', 'college_secretary', 'administrator', 'viewer'])(
      'keeps %s accounts with authProvider=plano on Supabase',
      async (role) => {
        const plano = {
          enabled: true,
          isReady: true,
          provider: 'plano',
          login: jest.fn(),
        };
        const email = `${role}@wmsu.edu.ph`;
        const password = `${role}-password`;
        const { service, signInWithPassword } = createService(
          {
            data: {
              session: { access_token: 'access', refresh_token: 'refresh' },
              user: { id: `user-${role}` },
            },
            error: null,
          },
          [
            {
              userId: `user-${role}`,
              username: role,
              email,
              role,
              deptId: null,
              isActive: true,
              authProvider: 'plano',
            },
          ],
          undefined,
          undefined,
          plano,
        );

        await service.login(email, password, 'cap-token');

        expect(plano.login).not.toHaveBeenCalled();
        expect(signInWithPassword).toHaveBeenCalledWith({
          email,
          password,
        });
      },
    );

    it('rechecks local role before entering the Plano path', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn(),
      };
      const { service } = createService(
        bridgeSession,
        [headProfile],
        undefined,
        undefined,
        plano,
      );

      await expect(
        (service as any).loginWithPlano(
          { ...headProfile, role: 'college_dean', authProvider: 'plano' },
          'dean-password',
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(plano.login).not.toHaveBeenCalled();
    });

    it('rejects a bad Plano password without minting a Supabase session', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest
          .fn()
          .mockRejectedValue(
            new PlanoAuthError(
              401,
              'INVALID_CREDENTIALS',
              'Invalid email or password.',
            ),
          ),
      };
      const { service, signInWithPassword } = createService(
        bridgeSession,
        [headProfile],
        undefined,
        undefined,
        plano,
      );

      await expect(
        service.login('head@wmsu.edu.ph', 'wrong', 'cap-token'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(signInWithPassword).not.toHaveBeenCalled();
    });

    it('rejects a Plano account that is no longer a Department Head', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn().mockResolvedValue({
          profile: { ...planoProfile, is_department_head: false },
        }),
      };
      const { service } = createService(
        bridgeSession,
        [headProfile],
        undefined,
        undefined,
        plano,
      );

      const error = await service
        .login('head@wmsu.edu.ph', 'pw', 'cap-token')
        .catch((err) => err);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error.getResponse()).toMatchObject({ code: 'NOT_DEPARTMENT_HEAD' });
    });

    it('refuses a Plano account linked to a different local user', async () => {
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn().mockResolvedValue({ profile: planoProfile }),
      };
      const { service, signInWithPassword } = createService(
        bridgeSession,
        [{ ...headProfile, planoAccountId: '999' }],
        undefined,
        undefined,
        plano,
      );

      await expect(
        service.login('head@wmsu.edu.ph', 'pw', 'cap-token'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(signInWithPassword).not.toHaveBeenCalled();
    });

    it('sets the bridge password and retries when the local password still exists', async () => {
      const failure = {
        data: { session: null, user: null },
        error: { status: 400, message: 'Invalid login credentials' },
      };
      const signIn = jest
        .fn()
        .mockResolvedValueOnce(failure)
        .mockResolvedValueOnce(bridgeSession);
      const plano = {
        enabled: true,
        isReady: true,
        provider: 'plano',
        login: jest.fn().mockResolvedValue({ profile: planoProfile }),
      };
      const { service, adminUpdateUserById } = createService(
        bridgeSession,
        [headProfile],
        undefined,
        undefined,
        plano,
        signIn,
      );

      await expect(
        service.login('head@wmsu.edu.ph', 'pw', 'cap-token'),
      ).resolves.toMatchObject({ accessToken: 'access' });

      expect(adminUpdateUserById).toHaveBeenCalledWith('user-head', {
        password: 'bridge-password',
      });
      expect(signIn).toHaveBeenCalledTimes(2);
    });

    it('fails closed when Plano is enabled but not configured', async () => {
      const plano = {
        enabled: true,
        isReady: false,
        provider: 'local',
        login: jest.fn(),
      };
      const { service, signInWithPassword } = createService(
        bridgeSession,
        [headProfile],
        undefined,
        undefined,
        plano,
      );

      const error = await service
        .login('head@wmsu.edu.ph', 'pw', 'cap-token')
        .catch((err) => err);

      expect(error.getStatus()).toBe(503);
      expect(error.getResponse()).toMatchObject({
        code: 'PLANO_AUTH_MISCONFIGURED',
      });
      expect(plano.login).not.toHaveBeenCalled();
      expect(signInWithPassword).not.toHaveBeenCalled();
    });

    it('keeps the local Supabase path for heads while Plano is disabled', async () => {
      const { service, signInWithPassword, planoAuth } = createService(
        bridgeSession,
        [headProfile],
      );

      await service.login('head@wmsu.edu.ph', 'local-password', 'cap-token');

      expect(planoAuth.login).not.toHaveBeenCalled();
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'head@wmsu.edu.ph',
        password: 'local-password',
      });
    });
  });
});
