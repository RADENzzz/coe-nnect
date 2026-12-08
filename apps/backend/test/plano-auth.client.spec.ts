import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlanoAuthClientService } from '../src/modules/plano-auth/plano-auth-client.service';
import { derivePlanoBridgePassword } from '../src/modules/plano-auth/plano-auth.bridge';

const PROFILE = {
  account_id: 201,
  email: 'cpe.head@wmsu.edu.ph',
  wmsu_id_number: 'F-201',
  is_department_head: true,
  account_status: 'active',
  department_code: 'CPE',
};

function createClient(overrides: Record<string, unknown> = {}) {
  return new PlanoAuthClientService(
    new ConfigService({
      PLANO_AUTH_ENABLED: 'true',
      PLANO_AUTH_BASE_URL: 'https://plano.test/api/auth/dept-head',
      PLANO_AUTH_BRIDGE_SECRET: 'test-bridge-secret',
      PLANO_AUTH_TIMEOUT_MS: '2000',
      ...overrides,
    }),
  );
}

function reply(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('PlanoAuthClientService', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('derives a stable, different bridge password per user and secret', () => {
    const first = derivePlanoBridgePassword('secret-a', 'user-1');
    const second = derivePlanoBridgePassword('secret-a', 'user-1');
    const otherUser = derivePlanoBridgePassword('secret-a', 'user-2');
    const rotated = derivePlanoBridgePassword('secret-b', 'user-1');

    expect(first).toBe(second);
    expect(first).not.toBe(otherUser);
    expect(first).not.toBe(rotated);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('reports readiness and provider only when the flag and values are present', () => {
    const ready = createClient();
    const noSecret = createClient({ PLANO_AUTH_BRIDGE_SECRET: '' });
    const disabled = createClient({ PLANO_AUTH_ENABLED: 'false' });

    expect(ready.enabled).toBe(true);
    expect(ready.isReady).toBe(true);
    expect(ready.provider).toBe('plano');
    expect(noSecret.isReady).toBe(false);
    expect(noSecret.provider).toBe('local');
    expect(disabled.provider).toBe('local');
    expect(disabled.bridgePasswordFor('user-1')).toBeTruthy();
  });

  it('logs an error at startup when enabled but incomplete', () => {
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    createClient({ PLANO_AUTH_BRIDGE_SECRET: '' }).onModuleInit();

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('PLANO_AUTH_BRIDGE_SECRET'),
    );
  });

  it('posts the credentials and drops the Plano tokens from the result', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(200, {
        accessToken: 'plano-access',
        refreshToken: 'plano-refresh',
        profile: PROFILE,
      }),
    );

    const result = await createClient().login(
      'cpe.head@wmsu.edu.ph',
      'plano-password',
    );

    expect(result).toEqual({ profile: PROFILE });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://plano.test/api/auth/dept-head/login',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'cpe.head@wmsu.edu.ph',
          password: 'plano-password',
          remember: false,
        }),
      }),
    );
    expect(JSON.stringify(result)).not.toContain('plano-access');
    expect(JSON.stringify(result)).not.toContain('plano-refresh');
  });

  it('preserves documented 403 account-state codes', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(403, {
        error: {
          code: 'NOT_DEPARTMENT_HEAD',
          message: 'Only Department Heads may sign in.',
          request_id: 'req-1',
        },
      }),
    );

    await expect(createClient().login('dean@wmsu.edu.ph', 'pw')).rejects.toMatchObject({
      status: 403,
      code: 'NOT_DEPARTMENT_HEAD',
      requestId: 'req-1',
    });
  });

  it('maps a Plano timeout to a retryable 503', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error('aborted'), { name: 'AbortError' }),
    );

    await expect(createClient().login('head@wmsu.edu.ph', 'pw')).rejects.toMatchObject({
      status: 503,
      code: 'PLANO_AUTH_UNAVAILABLE',
    });
  });

  it('cools down after a 429 and retries only after the window expires', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
    const client = createClient();

    fetchMock.mockResolvedValueOnce(
      reply(
        429,
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many attempts.',
            request_id: 'req-429',
          },
        },
        { 'retry-after': '120' },
      ),
    );

    await expect(client.login('head@wmsu.edu.ph', 'pw')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterMs: 120_000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    await expect(client.login('head@wmsu.edu.ph', 'pw')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    jest.setSystemTime(Date.now() + 121_000);
    fetchMock.mockResolvedValueOnce(reply(200, { profile: PROFILE }));
    await expect(client.login('head@wmsu.edu.ph', 'pw')).resolves.toEqual({
      profile: PROFILE,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails closed when enabled without a base URL or secret', async () => {
    await expect(
      createClient({ PLANO_AUTH_BASE_URL: '' }).login('head@wmsu.edu.ph', 'pw'),
    ).rejects.toMatchObject({ status: 503, code: 'PLANO_AUTH_MISCONFIGURED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
