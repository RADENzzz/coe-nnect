import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { derivePlanoBridgePassword } from './plano-auth.bridge';
import type {
  PlanoDeptHeadProfile,
  PlanoLoginResult,
} from './plano-auth.types';

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_COOLDOWN_MS = 5 * 60_000;
const MAX_COOLDOWN_MS = 15 * 60_000;

/** Upstream failure with the fields AuthService needs to map a response. */
export class PlanoAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId: string | null = null,
    readonly retryAfterMs = 0,
  ) {
    super(message);
    this.name = 'PlanoAuthError';
  }
}

@Injectable()
export class PlanoAuthClientService implements OnModuleInit {
  private readonly logger = new Logger(PlanoAuthClientService.name);
  private cooldownUntil = 0;

  constructor(private readonly config: ConfigService) {}

  /**
   * Make a misconfiguration loud at boot instead of discovering it on the
   * first Department Head login. Head logins fail closed either way; Dean and
   * secretary sign-in is unaffected.
   */
  onModuleInit(): void {
    if (!this.enabled) return;

    const missing = [
      !this.baseUrl ? 'PLANO_AUTH_BASE_URL' : null,
      !this.bridgeSecret ? 'PLANO_AUTH_BRIDGE_SECRET' : null,
    ].filter((name): name is string => Boolean(name));

    if (missing.length > 0) {
      this.logger.error(
        `Plano Department Head auth is enabled but ${missing.join(
          ' and ',
        )} is missing. Department Head sign-in will fail closed.`,
      );
      return;
    }

    this.logger.log('Plano Department Head auth is enabled.');
  }

  get enabled(): boolean {
    return (
      this.config.get<string>('PLANO_AUTH_ENABLED')?.trim().toLowerCase() ===
      'true'
    );
  }

  get baseUrl(): string {
    return (this.config.get<string>('PLANO_AUTH_BASE_URL') ?? '')
      .trim()
      .replace(/\/+$/, '');
  }

  private get bridgeSecret(): string {
    return (
      this.config.get<string>('PLANO_AUTH_BRIDGE_SECRET')?.trim() ?? ''
    );
  }

  private get timeoutMs(): number {
    const raw = Number(this.config.get<string>('PLANO_AUTH_TIMEOUT_MS'));
    return Number.isFinite(raw) && raw >= 1_000 ? raw : DEFAULT_TIMEOUT_MS;
  }

  get isReady(): boolean {
    return this.enabled && Boolean(this.baseUrl) && Boolean(this.bridgeSecret);
  }

  get provider(): 'plano' | 'local' {
    return this.isReady ? 'plano' : 'local';
  }

  bridgePasswordFor(userId: string): string | null {
    return this.bridgeSecret
      ? derivePlanoBridgePassword(this.bridgeSecret, userId)
      : null;
  }

  /**
   * Verify a Department Head with Plano. Only the profile is returned; the
   * access and refresh tokens are intentionally discarded.
   */
  async login(email: string, password: string): Promise<PlanoLoginResult> {
    if (!this.isReady) {
      throw new PlanoAuthError(
        503,
        'PLANO_AUTH_MISCONFIGURED',
        'Plano Department Head sign-in is not configured on this server.',
      );
    }

    const now = Date.now();
    if (this.cooldownUntil > now) {
      throw new PlanoAuthError(
        429,
        'RATE_LIMITED',
        'Plano has temporarily limited sign-in attempts.',
        null,
        this.cooldownUntil - now,
      );
    }

    const requestId = `coe-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Request-ID': requestId,
        },
        body: JSON.stringify({ email, password, remember: false }),
        signal: controller.signal,
      });

      const text = await response.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }

      if (response.ok) {
        const profile = body?.profile as PlanoDeptHeadProfile | undefined;
        if (!profile || profile.account_id == null) {
          throw new PlanoAuthError(
            502,
            'PLANO_AUTH_UNAVAILABLE',
            'Plano returned an invalid login response.',
            requestId,
          );
        }
        return { profile };
      }

      const error = body?.error ?? {};
      const upstreamCode =
        typeof error.code === 'string'
          ? error.code
          : 'PLANO_AUTH_UNAVAILABLE';
      const message =
        typeof error.message === 'string' && error.message.trim()
          ? error.message
          : 'Plano rejected the sign-in.';
      const upstreamRequestId = String(error.request_id ?? requestId);

      if (response.status === 429) {
        const retryAfterSeconds = Number(response.headers.get('retry-after'));
        const cooldown =
          Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
            ? Math.min(retryAfterSeconds * 1000, MAX_COOLDOWN_MS)
            : DEFAULT_COOLDOWN_MS;
        this.cooldownUntil = Date.now() + cooldown;
        this.logger.warn(
          `Plano login rate limited; cooling down ${Math.ceil(
            cooldown / 1000,
          )}s (request ${upstreamRequestId})`,
        );
        throw new PlanoAuthError(
          429,
          'RATE_LIMITED',
          'Plano has temporarily limited sign-in attempts.',
          upstreamRequestId,
          cooldown,
        );
      }

      if (response.status >= 500) {
        this.logger.error(
          `Plano login failed with ${response.status} (request ${upstreamRequestId})`,
        );
        throw new PlanoAuthError(
          503,
          'PLANO_AUTH_UNAVAILABLE',
          'Plano sign-in is temporarily unavailable.',
          upstreamRequestId,
        );
      }

      // A malformed request or a missing Plano user is a credential failure
      // from CoE-NNECT's point of view; never leak which one it was.
      if (response.status === 400 || response.status === 404) {
        throw new PlanoAuthError(
          401,
          'INVALID_CREDENTIALS',
          'Invalid email or password.',
          upstreamRequestId,
        );
      }

      throw new PlanoAuthError(
        response.status,
        upstreamCode,
        message,
        upstreamRequestId,
      );
    } catch (err) {
      if (err instanceof PlanoAuthError) throw err;

      const aborted =
        (err as { name?: string })?.name === 'AbortError';
      this.logger.warn(
        `Plano login ${aborted ? 'timed out' : 'was unreachable'} after ${
          this.timeoutMs
        }ms (request ${requestId})`,
      );
      throw new PlanoAuthError(
        503,
        'PLANO_AUTH_UNAVAILABLE',
        aborted
          ? 'Plano sign-in timed out. Please try again.'
          : 'Plano sign-in is temporarily unavailable. Please try again.',
        requestId,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
