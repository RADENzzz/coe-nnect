import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Raw, Repository } from 'typeorm';
import {
  isSupabaseAuthOutage,
  SupabaseService,
} from '../../database/supabase.service';
import { SystemStatusService } from '../system-status/system-status.service';
import { User } from '../users/entities/user.entity';
import {
  PlanoAuthClientService,
  PlanoAuthError,
} from '../plano-auth/plano-auth-client.service';
import type { PlanoDeptHeadProfile } from '../plano-auth/plano-auth.types';
import { CapService } from './cap.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private supabase: SupabaseService,
    private systemStatus: SystemStatusService,
    @InjectRepository(User) private userRepo: Repository<User>,
    private cap: CapService,
    private planoAuth: PlanoAuthClientService,
  ) {}

  async login(email: string, password: string, capToken: string) {
    // Consume the solved challenge before any credential check. A token is
    // single-use, so an attacker cannot reuse one solve for a password-spray
    // run, and a provider failure cannot silently bypass the CAPTCHA.
    await this.cap.consumeLoginToken(capToken);

    const normalizedEmail = email.trim().toLowerCase();
    const local = await this.userRepo.findOne({
      where: {
        email: Raw((alias) => `lower(${alias}) = :email`, {
          email: normalizedEmail,
        }),
      },
      relations: ['department', 'faculty'],
    });

    if (local && this.requiresPlano(local)) {
      return this.loginWithPlano(local, password);
    }

    return this.loginWithSupabase(normalizedEmail, password);
  }

  /**
   * True when this account must be verified by Plano, not Supabase.
   *
   * Only Department Heads can use Plano. An account already marked 'plano'
   * stays on this path even when the feature flag is off: its local password
   * is the server-only bridge, so there is no user-known local password to
   * fall back to. This fails closed.
   */
  private requiresPlano(
    user: Pick<User, 'authProvider' | 'role'>,
  ): boolean {
    return (
      user.role === 'department_head' &&
      (user.authProvider === 'plano' || this.planoAuth.enabled)
    );
  }

  /** Existing CoE-NNECT password flow, unchanged for non-Plano accounts. */
  private async loginWithSupabase(email: string, password: string) {
    const auth = this.supabase.getClient().auth;
    let result: Awaited<ReturnType<typeof auth.signInWithPassword>>;
    try {
      result = await auth.signInWithPassword({ email, password });
    } catch (err) {
      throw this.authProviderUnavailable(err);
    }

    const { data, error } = result;

    if (error || !data.session) {
      if (isSupabaseAuthOutage(error)) {
        throw this.authProviderUnavailable(error);
      }
      throw new UnauthorizedException(error?.message ?? 'Invalid credentials');
    }

    const profile = await this.userRepo.findOne({
      where: { userId: data.user.id },
      relations: ['department', 'faculty'],
    });

    if (!profile) throw new UnauthorizedException('User profile not found');
    if (!profile.isActive)
      throw new UnauthorizedException('Account is deactivated');

    await this.assertNotInMaintenance(profile);

    return {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      user: this.serializeProfile(profile),
    };
  }

  private async loginWithPlano(profile: User, password: string) {
    if (profile.role !== 'department_head') {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!this.planoAuth.isReady) {
      throw new ServiceUnavailableException({
        code: 'PLANO_AUTH_MISCONFIGURED',
        message:
          'Plano Department Head sign-in is not configured on this server. Contact an administrator.',
      });
    }

    let plano: PlanoDeptHeadProfile;
    try {
      ({ profile: plano } = await this.planoAuth.login(
        profile.email.trim().toLowerCase(),
        password,
      ));
    } catch (err) {
      throw this.planoException(err);
    }

    if (plano.is_department_head !== true) {
      throw new ForbiddenException({
        code: 'NOT_DEPARTMENT_HEAD',
        message: 'This Plano account is not an active Department Head.',
      });
    }
    if (String(plano.account_status).toLowerCase() !== 'active') {
      throw new ForbiddenException({
        code: `PLANO_ACCOUNT_${String(plano.account_status).toUpperCase()}`,
        message: `This Plano account is ${plano.account_status}.`,
      });
    }
    if (
      profile.planoAccountId &&
      String(profile.planoAccountId) !== String(plano.account_id)
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }
    if (!profile.isActive) {
      throw new UnauthorizedException('Account is deactivated');
    }

    await this.assertNotInMaintenance(profile);

    const session = await this.mintBridgeSession(profile);
    await this.recordPlanoLogin(profile, plano);

    return {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      user: this.serializeProfile(profile),
    };
  }

  private async assertNotInMaintenance(profile: User): Promise<void> {
    // Maintenance mode: only the hidden developer account may sign in.
    const maintenance = await this.systemStatus.getMaintenanceNotice();
    if (maintenance.active && profile.role !== 'administrator') {
      throw new ServiceUnavailableException({
        code: 'MAINTENANCE_MODE',
        message:
          maintenance.message?.trim() ||
          maintenance.title?.trim() ||
          'CoE-NNECT is under maintenance. Please try again later.',
        title: maintenance.title ?? 'Under maintenance',
      });
    }
  }

  /**
   * Mint a Supabase session with the deterministic bridge password.
   *
   * The first Plano login, or a rotated bridge secret, makes the first
   * sign-in fail. In that case set the bridge password once and retry once;
   * never loop, so a persistent Supabase failure still surfaces as 503.
   */
  private async mintBridgeSession(profile: User) {
    const bridgePassword = this.planoAuth.bridgePasswordFor(profile.userId);
    if (!bridgePassword) {
      throw new ServiceUnavailableException({
        code: 'PLANO_AUTH_MISCONFIGURED',
        message:
          'Plano Department Head sign-in is not configured on this server. Contact an administrator.',
      });
    }

    const auth = this.supabase.getClient().auth;
    const attempt = () =>
      auth.signInWithPassword({
        email: profile.email.trim().toLowerCase(),
        password: bridgePassword,
      });

    let result: Awaited<ReturnType<typeof attempt>>;
    try {
      result = await attempt();
    } catch (err) {
      throw this.authProviderUnavailable(err);
    }

    if (result.error || !result.data.session) {
      if (isSupabaseAuthOutage(result.error)) {
        throw this.authProviderUnavailable(result.error);
      }

      try {
        const { error } = await this.supabase
          .getAdminClient()
          .auth.admin.updateUserById(profile.userId, {
            password: bridgePassword,
          });
        if (error) throw this.authProviderUnavailable(error);
        result = await attempt();
      } catch (err) {
        if (err instanceof ServiceUnavailableException) throw err;
        throw this.authProviderUnavailable(err);
      }

      if (result.error || !result.data.session) {
        if (isSupabaseAuthOutage(result.error)) {
          throw this.authProviderUnavailable(result.error);
        }
        throw new UnauthorizedException('Invalid credentials');
      }
    }

    const session = result.data.session;
    if (!session) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
    };
  }

  private async recordPlanoLogin(
    profile: User,
    plano: PlanoDeptHeadProfile,
  ): Promise<void> {
    const verifiedAt = new Date();
    const patch: Partial<User> = {
      authProvider: 'plano',
      planoAccountId: String(plano.account_id),
      planoLastVerifiedAt: verifiedAt,
    };

    profile.authProvider = 'plano';
    profile.planoAccountId = String(plano.account_id);
    profile.planoLastVerifiedAt = verifiedAt;
    if (!profile.wmsuId && plano.wmsu_id_number) {
      profile.wmsuId = plano.wmsu_id_number;
      patch.wmsuId = plano.wmsu_id_number;
    }

    try {
      await this.userRepo.update(profile.userId, patch);
    } catch (err) {
      // The session is already valid; the link is retried on the next login.
      this.logger.warn(
        `Could not persist the Plano link for user=${profile.userId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const localCode = profile.department?.deptCode ?? null;
    if (
      localCode &&
      plano.department_code &&
      localCode.toUpperCase() !== plano.department_code.toUpperCase()
    ) {
      this.logger.warn(
        `Plano department mismatch for user=${profile.userId}: local=${localCode} plano=${plano.department_code}`,
      );
    }
  }

  /** Map Plano's failure codes to CoE-NNECT's stable login responses. */
  private planoException(error: unknown): HttpException {
    if (!(error instanceof PlanoAuthError)) {
      this.logger.error(
        `Unexpected Plano auth failure: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return new ServiceUnavailableException({
        code: 'PLANO_AUTH_UNAVAILABLE',
        message:
          'Plano sign-in is temporarily unavailable. Please try again shortly.',
      });
    }

    this.logger.warn(
      `Plano login failed: ${error.code} (request ${
        error.requestId ?? 'unknown'
      })`,
    );

    switch (error.code) {
      case 'INVALID_CREDENTIALS':
      case 'VALIDATION_ERROR':
      case 'USER_NOT_FOUND':
        return new UnauthorizedException({
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        });
      case 'NOT_DEPARTMENT_HEAD':
        return new ForbiddenException({
          code: 'NOT_DEPARTMENT_HEAD',
          message: error.message,
        });
      case 'RATE_LIMITED':
        return new HttpException(
          {
            code: 'PLANO_RATE_LIMITED',
            message:
              'Plano has temporarily limited sign-in attempts. Please wait a few minutes and try again.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      case 'PLANO_AUTH_MISCONFIGURED':
        return new ServiceUnavailableException({
          code: 'PLANO_AUTH_MISCONFIGURED',
          message:
            'Plano sign-in is not configured on this server. Contact an administrator.',
        });
      case 'PLANO_AUTH_UNAVAILABLE':
        return new ServiceUnavailableException({
          code: 'PLANO_AUTH_UNAVAILABLE',
          message:
            'Plano sign-in is temporarily unavailable. Please try again shortly.',
        });
      default:
        if (error.code.startsWith('ACCOUNT_')) {
          return new ForbiddenException({
            code: `PLANO_${error.code}`,
            message: error.message,
          });
        }
        return new UnauthorizedException({
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        });
    }
  }

  /**
   * Re-check the current user's password for a sensitive action.
   *
   * This route is session-authenticated, so it deliberately does not require a
   * fresh Cap solve: the user already proved humanity to get the session.
   * It also returns 400 (not 401) for a bad password so the global axios 401
   * handler cannot sign the user out.
   */
  async reauthenticate(
    userId: string,
    email: string | undefined,
    password: string,
  ) {
    if (!email) throw new UnauthorizedException('No email on session');

    const local = await this.userRepo.findOne({ where: { userId } });
    if (local && this.requiresPlano(local)) {
      if (!this.planoAuth.isReady) {
        throw new ServiceUnavailableException({
          code: 'PLANO_AUTH_MISCONFIGURED',
          message:
            'Plano Department Head sign-in is not configured on this server. Contact an administrator.',
        });
      }

      try {
        await this.planoAuth.login(
          local.email.trim().toLowerCase(),
          password,
        );
      } catch (err) {
        // Reauth must answer with 400 for a wrong password: the global axios
        // 401 handler would otherwise sign the user out of a valid session.
        if (
          err instanceof PlanoAuthError &&
          (err.code === 'INVALID_CREDENTIALS' ||
            err.code === 'VALIDATION_ERROR' ||
            err.code === 'USER_NOT_FOUND')
        ) {
          throw new BadRequestException('Incorrect password');
        }
        throw this.planoException(err);
      }

      return { verified: true };
    }

    const auth = this.supabase.getClient().auth;
    let result: Awaited<ReturnType<typeof auth.signInWithPassword>>;
    try {
      result = await auth.signInWithPassword({ email, password });
    } catch (err) {
      throw this.authProviderUnavailable(err);
    }

    const { data, error } = result;
    if (error || !data.user) {
      if (isSupabaseAuthOutage(error)) {
        throw this.authProviderUnavailable(error);
      }
      throw new BadRequestException('Incorrect password');
    }

    // The password must belong to the session that is asking. This prevents a
    // valid session from confirming somebody else's credentials.
    if (data.user.id !== userId) {
      throw new BadRequestException('Incorrect password');
    }

    return { verified: true };
  }

  /**
   * A network/provider failure while talking to Supabase is not a bad
   * password. Returning 401 for it would make the SPA treat the session as
   * expired, so report a retryable 503 instead.
   */
  private authProviderUnavailable(error: unknown): ServiceUnavailableException {
    const detail =
      error instanceof Error
        ? error.message
        : error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: unknown }).message)
          : String(error);
    this.logger.warn(`Supabase auth unavailable during login: ${detail}`);
    return new ServiceUnavailableException({
      code: 'AUTH_PROVIDER_UNAVAILABLE',
      message:
        'Authentication service is temporarily unreachable. Please try again in a moment.',
    });
  }

  async getProfile(userId: string) {
    const profile = await this.userRepo.findOne({
      where: { userId },
      relations: ['department', 'faculty'],
    });
    if (!profile) throw new UnauthorizedException('Profile not found');
    return this.serializeProfile(profile);
  }

  /** Public capability probe for the login page and admin user form. */
  getProviderInfo() {
    return { departmentHead: this.planoAuth.provider };
  }

  /**
   * Shapes the User entity into the response the frontend expects.
   *
   * `deptActive`:
   *   - true  → DH whose dept is active, or a Dean/Admin (never walled)
   *   - false → DH whose dept is inactive (frontend renders wall)
   *   - null  → no dept linked at all (data-integrity edge case)
   *
   * The frontend uses `profile.deptActive === false && role === 'department_head'`
   * as the sole "show wall" predicate.
   */
  private serializeProfile(profile: User) {
    const firstName =
      profile.faculty?.firstName ?? profile.username ?? 'User';

    // Dean/Admin are never walled — they need to see all departments to
    // reactivate one. Return true regardless of any dept.
    let deptActive: boolean | null = null;
    if (
      profile.role === 'college_dean' ||
      profile.role === 'college_secretary' ||
      profile.role === 'administrator'
    ) {
      deptActive = true;
    } else if (profile.department) {
      deptActive = profile.department.isActive === true;
    }

    return {
      id: profile.userId,
      username: profile.username,
      email: profile.email,
      role: profile.role,
      deptId: profile.deptId,
      deptCode: profile.department?.deptCode ?? null,
      deptName: profile.department?.deptName ?? null,
      deptActive,
      facultyId: profile.facultyId,
      firstName,
      authProvider: profile.authProvider ?? 'local',
    };
  }
}