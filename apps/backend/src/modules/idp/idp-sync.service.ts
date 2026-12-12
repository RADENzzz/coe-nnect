import {
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { LessThan, Repository } from 'typeorm';
import { Department } from '../departments/entities/department.entity';
import { Faculty } from '../faculty/entities/faculty.entity';
import { FacultyQualification } from '../faculty/entities/faculty-qualification.entity';
import { FacultyUnavailability } from '../faculty/entities/faculty-unavailability.entity';
import { Subject } from '../subjects/entities/subject.entity';
import { Term } from '../terms/entities/term.entity';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { IdpProcessedEvent } from './entities/idp-processed-event.entity';
import { IdpClientService, IdpUpstreamError } from './idp-client.service';
import { IdpError, idpErrors } from './idp.errors';
import { isUniqueViolation } from './idp-persistence.util';
import { TERM_CODE_PATTERN } from './term-code';
import type {
  IdpFacultyChangeEvent,
  IdpFacultyInboxBody,
  IdpFacultyInboxSummary,
  IdpFacultyQualification,
  IdpFacultyRecord,
  IdpFacultySyncSummary,
  IdpFacultyUnavailability,
  IdpHealthStatus,
  IdpSyncError,
} from './idp.types';

const DAYS = new Set([
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]);

const EVENT_KEY_TTL_MS = 30 * 24 * 60 * 60 * 1000; // contract 7.4: 30 days
const FACULTY_RECONCILE_INTERVAL_MS = 60 * 60 * 1000;

type RosterCounters = {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  errors: IdpSyncError[];
};

type AppliedFaculty = {
  faculty: Faculty;
  record: IdpFacultyRecord;
};

/**
 * Milestone 1 — faculty roster, qualifications, and unavailability sync.
 *
 * All writes bypass FacultyService on purpose: the sync must set
 * `sync_status`/`last_synced_at` directly and must not be treated as a local
 * edit. Local edits are marked pending in FacultyService and block incoming
 * IDP updates that target an already-synced row.
 */
@Injectable()
export class IdpSyncService {
  private readonly logger = new Logger(IdpSyncService.name);
  private facultySyncInFlight = false;
  private lastFacultyReconcileAt: Date | null = null;

  constructor(
    @InjectRepository(Faculty)
    private readonly facultyRepo: Repository<Faculty>,
    @InjectRepository(FacultyQualification)
    private readonly qualRepo: Repository<FacultyQualification>,
    @InjectRepository(FacultyUnavailability)
    private readonly unavailabilityRepo: Repository<FacultyUnavailability>,
    @InjectRepository(Department)
    private readonly departmentRepo: Repository<Department>,
    @InjectRepository(Subject)
    private readonly subjectRepo: Repository<Subject>,
    @InjectRepository(Term)
    private readonly termRepo: Repository<Term>,
    @InjectRepository(IdpProcessedEvent)
    private readonly processedEventRepo: Repository<IdpProcessedEvent>,
    private readonly client: IdpClientService,
    private readonly gateway: NotificationsGateway,
  ) {}

  // ────────────────────────────────────────────────────────────
  // Health
  // ────────────────────────────────────────────────────────────

  async health(): Promise<IdpHealthStatus> {
    const latest = await this.facultyRepo
      .createQueryBuilder('f')
      .select('MAX(f.last_synced_at)', 'lastSyncedAt')
      .getRawOne<{ lastSyncedAt: Date | string | null }>();

    const lastSyncAt = latest?.lastSyncedAt
      ? new Date(latest.lastSyncedAt).toISOString()
      : null;

    const enabled = this.client.enabled;
    const configured = {
      baseUrl: this.client.baseUrl.length > 0,
      apiKey: this.client.hasApiKey,
      webhookSecret: this.client.hasWebhookSecret,
      deviceApiKey: this.client.hasDeviceApiKey,
    };
    const inboundReady = configured.deviceApiKey && configured.webhookSecret;
    const outboundReady = enabled && configured.baseUrl;
    const anyConfigured =
      enabled ||
      configured.baseUrl ||
      configured.apiKey ||
      configured.webhookSecret ||
      configured.deviceApiKey;

    return {
      status:
        inboundReady || outboundReady
          ? 'ok'
          : anyConfigured
            ? 'degraded'
            : 'disabled',
      service: 'coe-nnect-idp-integration',
      enabled,
      configured,
      inboundReady,
      outboundReady,
      lastSyncAt,
      timestamp: new Date().toISOString(),
    };
  }

  // ────────────────────────────────────────────────────────────
  // Faculty roster sync (contract 5.1)
  // ────────────────────────────────────────────────────────────

  /**
   * Enforce department scoping for the "Refresh from IDP" action.
   *
   * Deans and the college secretary may refresh the whole college or one
   * department. A department head is always pinned to their own department.
   */
  async resolveDepartmentScope(
    profile: { role?: string; deptId?: string | number | null } | undefined,
    requestedCode?: string,
  ): Promise<string | undefined> {
    const requested = requestedCode?.trim() || undefined;
    if (profile?.role !== 'department_head') return requested;

    if (!profile.deptId) {
      throw new ForbiddenException(
        'Your account is not assigned to a department.',
      );
    }
    const dept = await this.departmentRepo.findOne({
      where: { deptId: String(profile.deptId) },
      select: ['deptId', 'deptCode'],
    });
    if (!dept) {
      throw new ForbiddenException(
        'Your department could not be resolved. Contact the college dean.',
      );
    }
    if (requested && requested !== dept.deptCode) {
      throw new ForbiddenException(
        'Department heads can only refresh faculty in their own department.',
      );
    }
    return dept.deptCode;
  }

  async syncFaculty(options: {
    departmentCode?: string;
    termCode?: string;
    includeQualifications?: boolean;
    /**
     * When false, a record without an embedded qualifications array is left
     * alone instead of triggering the per-faculty qualification endpoint.
     * The background poll uses this to stay within one roster request.
     */
    includeQualificationFallback?: boolean;
    includeUnavailability?: boolean;
    updatedSince?: string;
    /**
     * Pull the complete roster instead of the incremental window, then delete
     * IDP-linked faculty who are absent from it. A department-scoped reconcile
     * still checks the full roster for presence, but only removes rows in that
     * department, so a faculty transfer does not delete the old row.
     */
    reconcile?: boolean;
  }): Promise<IdpFacultySyncSummary> {
    this.assertEnabled();

    const startedAt = new Date();
    const summary: IdpFacultySyncSummary = {
      fetched: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      skipped: 0,
      failed: 0,
      deleted: 0,
      deactivated: 0,
      qualificationsAdded: 0,
      unavailabilitySynced: 0,
      errors: [],
      startedAt: startedAt.toISOString(),
      finishedAt: startedAt.toISOString(),
    };

    const departmentMap = await this.loadDepartmentMap();
    const requestedCode = options.departmentCode?.trim() || undefined;
    if (requestedCode && !departmentMap.has(requestedCode)) {
      throw idpErrors.unknownDepartment(requestedCode);
    }

    // Resolve the term once so an invalid term fails fast (422) instead of
    // mid-way through the loop.
    const termId = options.termCode
      ? await this.resolveTermId(options.termCode)
      : null;

    let records: IdpFacultyRecord[];
    let fullRoster: IdpFacultyRecord[] | null = null;
    try {
      if (options.reconcile) {
        // Presence has to be checked against the whole roster, never the
        // department filter or the incremental cursor.
        fullRoster = await this.client.listFaculty({});
        records = requestedCode
          ? fullRoster.filter(
              (record) =>
                normalizeKey(record?.department_code) === requestedCode,
            )
          : fullRoster;
      } else {
        const updatedSince =
          options.updatedSince ?? (await this.latestSyncedAtIso());
        records = await this.client.listFaculty({
          departmentCode: requestedCode,
          updatedSince,
        });
      }
    } catch (err) {
      throw this.toUpstreamException(err);
    }

    summary.fetched = records.length;

    const eligible = await this.applyRoster(records, departmentMap, summary);

    if (fullRoster) {
      await this.reconcileMissingFaculty(
        fullRoster,
        requestedCode,
        departmentMap,
        summary,
      );
    }

    // Qualifications (contract 5.2) are embedded in the roster when IDP
    // provides them; otherwise they are a per-faculty IDP call. Sync them for
    // every eligible faculty; a failure in one faculty must not abort the
    // roster. Unavailability (5.3) remains a per-faculty IDP call.
    const withQualifications = options.includeQualifications !== false;
    const allowQualificationFallback =
      options.includeQualificationFallback !== false;
    if (withQualifications) {
      // Load the subject map only when a record actually has qualifications
      // to apply. The background poll runs every minute, so an all-clear
      // roster should not cost an extra subject-catalog query.
      let subjectMap: Map<string, string> | null = null;
      const getSubjectMap = async (): Promise<Map<string, string>> => {
        subjectMap ??= await this.loadSubjectMap();
        return subjectMap;
      };

      for (const { faculty, record } of eligible) {
        const embeddedRows = Array.isArray(record.qualifications)
          ? record.qualifications
          : null;
        if (embeddedRows?.length) {
          summary.qualificationsAdded += await this.applyQualificationRows(
            faculty,
            embeddedRows,
            await getSubjectMap(),
            summary,
          );
        } else if (!embeddedRows && allowQualificationFallback) {
          summary.qualificationsAdded += await this.syncQualifications(
            faculty,
            await getSubjectMap(),
            summary,
          );
        }
      }
    }

    if (options.includeUnavailability && termId !== null) {
      for (const { faculty } of eligible) {
        summary.unavailabilitySynced += await this.syncUnavailability(
          faculty,
          options.termCode as string,
          termId,
          summary,
        );
      }
    }

    summary.finishedAt = new Date().toISOString();
    this.logger.log(
      `IDP faculty sync: fetched=${summary.fetched} created=${summary.created} ` +
        `updated=${summary.updated} unchanged=${summary.unchanged} ` +
        `deleted=${summary.deleted} deactivated=${summary.deactivated} ` +
        `skipped=${summary.skipped} failed=${summary.failed}`,
    );

    this.notifyFacultyChanged('pull', summary);
    return summary;
  }

  /**
   * Keep the local roster close to IDP without a user pressing Refresh.
   *
   * Most runs are incremental (the client sends `updated_since`) and apply
   * embedded qualifications from the roster response. Once an hour, the same
   * job pulls the complete roster and reconciles faculty deleted at IDP. The
   * per-faculty qualification endpoint is never called, so the cron stays
   * within one roster request; term unavailability remains manual. Inbound IDP
   * snapshots and webhooks still apply immediately and notify separately.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async syncFacultyInBackground(): Promise<void> {
    if (!this.client.enabled || !this.client.baseUrl) return;
    if (this.facultySyncInFlight) return;

    this.facultySyncInFlight = true;
    try {
      const reconcile =
        this.lastFacultyReconcileAt === null ||
        Date.now() - this.lastFacultyReconcileAt.getTime() >=
          FACULTY_RECONCILE_INTERVAL_MS;

      await this.syncFaculty({
        includeQualifications: true,
        includeQualificationFallback: false,
        reconcile,
      });

      if (reconcile) {
        this.lastFacultyReconcileAt = new Date();
      }
    } catch (err) {
      this.logger.warn(
        `Background IDP faculty sync failed: ${(err as Error).message}`,
      );
    } finally {
      this.facultySyncInFlight = false;
    }
  }

  /**
   * Pattern C — the IDP desktop app pushes its faculty snapshot when online.
   *
   * The body is either a bare array of Faculty Record (contract 4.1) or an
   * envelope `{ "faculty": [...] }`. Each record is applied with the same
   * matching, ownership, and `local_edit_pending` rules as the Pattern A pull.
   * A bad record is reported in `errors[]` without aborting the snapshot.
   */
  async applyFacultySnapshot(
    body: unknown,
    requestId?: string,
  ): Promise<IdpFacultyInboxSummary> {
    const records = normalizeInboxRecords(body);
    const startedAt = new Date();
    const summary: IdpFacultyInboxSummary = {
      received: records.length,
      created: 0,
      updated: 0,
      unchanged: 0,
      skipped: 0,
      failed: 0,
      errors: [],
      startedAt: startedAt.toISOString(),
      finishedAt: startedAt.toISOString(),
    };

    const departmentMap = await this.loadDepartmentMap();
    await this.applyRoster(records, departmentMap, summary);

    summary.finishedAt = new Date().toISOString();
    this.logger.log(
      `IDP faculty inbox: received=${summary.received} created=${summary.created} ` +
        `updated=${summary.updated} unchanged=${summary.unchanged} ` +
        `skipped=${summary.skipped} failed=${summary.failed}` +
        (requestId ? ` [request ${requestId}]` : ''),
    );

    this.notifyFacultyChanged('inbox', summary);
    return summary;
  }

  private async applyRoster(
    records: IdpFacultyRecord[],
    departmentMap: Map<string, string>,
    summary: RosterCounters,
  ): Promise<AppliedFaculty[]> {
    const eligible: AppliedFaculty[] = [];

    for (const record of records) {
      const keys = {
        wmsu_id: normalizeKey(record?.wmsu_id),
        employee_id: normalizeKey(record?.employee_id),
      };

      try {
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
          throw idpErrors.validation(
            'Each faculty record must be a JSON object.',
          );
        }

        const result = await this.applyFacultyRecord(record, departmentMap);
        summary[result.outcome] += 1;
        eligible.push({ faculty: result.faculty, record });
      } catch (err) {
        const error = this.toSyncError(err, keys);
        if (err instanceof IdpError && err.getStatus() === 409) {
          summary.skipped += 1;
        } else {
          summary.failed += 1;
        }
        summary.errors.push(error);
        this.logger.warn(
          `IDP apply skipped ${keys.wmsu_id ?? keys.employee_id ?? '<unknown>'}: ${error.code} ${error.message}`,
        );
      }
    }

    return eligible;
  }

  /**
   * Remove local faculty that no longer exist on the IDP side.
   *
   * Only rows that already came from IDP (`last_synced_at` is set) are
   * candidates. Local-only faculty are never touched. A department-scoped
   * refresh checks the full roster for presence and removes only rows in that
   * department, so a transfer keeps the existing local row until the next
   * college-wide reconcile moves it.
   *
   * A hard delete can be blocked by schedule or request references. Those rows
   * are deactivated instead of leaving the sync broken; they disappear from
   * the active faculty list while keeping the historical references intact.
   */
  private async reconcileMissingFaculty(
    fullRoster: IdpFacultyRecord[],
    requestedCode: string | undefined,
    departmentMap: Map<string, string>,
    summary: IdpFacultySyncSummary,
  ): Promise<void> {
    if (fullRoster.length === 0) {
      this.logger.warn(
        'IDP returned an empty full roster; skipped missing-faculty cleanup.',
      );
      return;
    }

    const present = new Set<string>();
    for (const record of fullRoster) {
      const wmsuId = normalizeKey(record?.wmsu_id);
      const employeeId = normalizeKey(record?.employee_id);
      if (wmsuId) present.add(`wmsu:${wmsuId}`);
      if (employeeId) present.add(`employee:${employeeId}`);
    }

    const scopedDeptId = requestedCode
      ? departmentMap.get(requestedCode)
      : undefined;
    const localRows = scopedDeptId
      ? await this.facultyRepo.find({ where: { deptId: scopedDeptId } })
      : await this.facultyRepo.find();

    const missing = localRows.filter((faculty) => {
      if (faculty.lastSyncedAt === null) return false;
      const wmsuId = normalizeKey(faculty.wmsuId);
      const employeeId = normalizeKey(faculty.employeeId);
      if (!wmsuId && !employeeId) return false;
      return !(
        (wmsuId && present.has(`wmsu:${wmsuId}`)) ||
        (employeeId && present.has(`employee:${employeeId}`))
      );
    });

    for (const faculty of missing) {
      const errorKey = {
        wmsu_id: faculty.wmsuId,
        employee_id: faculty.employeeId,
      };
      try {
        const result = await this.facultyRepo.delete({
          facultyId: faculty.facultyId,
        });
        const affected = result.affected ?? 0;
        summary.deleted += affected;
        if (affected > 0) {
          this.logger.log(
            `Deleted faculty ${faculty.lastName}, ${faculty.firstName} because it is absent from the IDP roster.`,
          );
        }
      } catch (err) {
        // Already deactivated on an earlier reconciliation: leave it alone.
        if (!faculty.isActive) continue;
        try {
          faculty.isActive = false;
          await this.facultyRepo.save(faculty);
          summary.deactivated += 1;
          this.logger.warn(
            `Deactivated faculty ${faculty.lastName}, ${faculty.firstName}; ` +
              `hard delete was blocked: ${(err as Error).message}`,
          );
        } catch (fallbackErr) {
          summary.failed += 1;
          summary.errors.push({
            code: 'reconcile_delete_failed',
            message:
              `Could not delete or deactivate ${faculty.lastName}, ` +
              `${faculty.firstName}: ${(fallbackErr as Error).message}`,
            ...errorKey,
          });
        }
      }
    }
  }

  private async applyFacultyRecord(
    record: IdpFacultyRecord,
    departmentMap: Map<string, string>,
  ): Promise<{
    outcome: 'created' | 'updated' | 'unchanged';
    faculty: Faculty;
  }> {
    const wmsuId = normalizeKey(record.wmsu_id);
    const employeeId = normalizeKey(record.employee_id);

    if (!wmsuId && !employeeId) {
      throw idpErrors.validation(
        'At least one of wmsu_id or employee_id is required.',
        { field: 'wmsu_id' },
      );
    }
    if (!record.first_name?.trim() || !record.last_name?.trim()) {
      throw idpErrors.validation('first_name and last_name are required.');
    }
    const departmentCode = normalizeKey(record.department_code);
    if (!departmentCode) {
      throw idpErrors.validation('department_code is required.', {
        field: 'department_code',
      });
    }
    if (typeof record.is_active !== 'boolean') {
      throw idpErrors.validation('is_active must be a boolean.', {
        field: 'is_active',
      });
    }

    const deptId = departmentMap.get(departmentCode);
    if (!deptId) throw idpErrors.unknownDepartment(departmentCode);

    const email = normalizeKey(record.email);

    const [byWmsu, byEmployee, byEmail] = await Promise.all([
      wmsuId
        ? this.facultyRepo.findOne({ where: { wmsuId } })
        : Promise.resolve(null),
      employeeId
        ? this.facultyRepo.findOne({ where: { employeeId } })
        : Promise.resolve(null),
      email
        ? this.facultyRepo.findOne({ where: { email } })
        : Promise.resolve(null),
    ]);

    if (byWmsu && byEmployee && byWmsu.facultyId !== byEmployee.facultyId) {
      throw idpErrors.facultyKeyConflict(wmsuId, employeeId, email);
    }

    const keyMatch = byWmsu ?? byEmployee;
    if (keyMatch && byEmail && byEmail.facultyId !== keyMatch.facultyId) {
      throw idpErrors.facultyKeyConflict(wmsuId, employeeId, email);
    }

    // IDP sometimes reissues a faculty's wmsu_id/employee_id. Email is unique
    // locally, so it is the safe fallback that keeps the existing row (and its
    // schedules and qualifications) instead of failing on the unique email.
    const existing = keyMatch ?? byEmail;

    if (!existing) {
      const entity = this.facultyRepo.create({
        wmsuId,
        employeeId,
        firstName: record.first_name.trim(),
        lastName: record.last_name.trim(),
        email: normalizeKey(record.email),
        contact: normalizeKey(record.contact),
        deptId,
        // CoE-NNECT-owned fields keep their local defaults on creation.
        classification: 'regular',
        syncStatus: 'synced',
        lastSyncedAt: new Date(),
        isActive: record.is_active,
      });
      return {
        outcome: 'created',
        faculty: await this.facultyRepo.save(entity),
      };
    }

    this.assertNotLocallyPending(existing);

    const patch: Partial<Faculty> = {};
    if (record.first_name.trim() !== existing.firstName) {
      patch.firstName = record.first_name.trim();
    }
    if (record.last_name.trim() !== existing.lastName) {
      patch.lastName = record.last_name.trim();
    }
    if (email !== existing.email) patch.email = email;
    const contact = normalizeKey(record.contact);
    if (contact !== existing.contact) patch.contact = contact;
    if (wmsuId && wmsuId !== existing.wmsuId) patch.wmsuId = wmsuId;
    if (employeeId && employeeId !== existing.employeeId) {
      patch.employeeId = employeeId;
    }
    if (String(existing.deptId ?? '') !== String(deptId)) {
      patch.deptId = deptId;
    }
    if (record.is_active !== existing.isActive) {
      patch.isActive = record.is_active;
    }

    if (Object.keys(patch).length === 0 && existing.syncStatus === 'synced') {
      return { outcome: 'unchanged', faculty: existing };
    }

    Object.assign(existing, patch, {
      syncStatus: 'synced',
      lastSyncedAt: new Date(),
    });
    return {
      outcome: 'updated',
      faculty: await this.facultyRepo.save(existing),
    };
  }

  // ────────────────────────────────────────────────────────────
  // Qualifications (contract 5.2)
  // ────────────────────────────────────────────────────────────

  private async syncQualifications(
    faculty: Faculty,
    subjectMap: Map<string, string>,
    summary: IdpFacultySyncSummary,
  ): Promise<number> {
    const key = faculty.wmsuId ?? faculty.employeeId;
    if (!key) return 0;

    let rows: IdpFacultyQualification[];
    try {
      rows = await this.client.listQualifications(key);
    } catch (err) {
      // A 404 means IDP does not track qualifications for this faculty.
      if (err instanceof IdpUpstreamError && err.status === 404) return 0;
      summary.errors.push({
        code: err instanceof IdpUpstreamError ? err.code : 'internal_error',
        message:
          err instanceof Error ? err.message : 'Qualification pull failed.',
        wmsu_id: faculty.wmsuId,
        employee_id: faculty.employeeId,
      });
      return 0;
    }

    return this.applyQualificationRows(faculty, rows, subjectMap, summary);
  }

  private async applyQualificationRows(
    faculty: Faculty,
    rows: IdpFacultyQualification[],
    subjectMap: Map<string, string>,
    summary: IdpFacultySyncSummary,
  ): Promise<number> {
    let added = 0;
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        summary.errors.push({
          code: 'validation_error',
          message: 'Malformed IDP qualification row was skipped.',
          wmsu_id: faculty.wmsuId,
          employee_id: faculty.employeeId,
        });
        continue;
      }

      const subjectCode = normalizeKey(row.subject_code);
      if (!subjectCode) continue;
      const subjectId = subjectMap.get(subjectCode);
      if (!subjectId) {
        summary.errors.push({
          code: 'unknown_subject',
          message: `Subject code '${subjectCode}' is not configured in CoE-NNECT.`,
          wmsu_id: faculty.wmsuId,
          employee_id: faculty.employeeId,
          subject_code: subjectCode,
        });
        continue;
      }

      const existing = await this.qualRepo.findOne({
        where: { facultyId: faculty.facultyId, subjectId },
      });
      if (existing) {
        // The pair already exists. Keep it as-is: if it was a local row
        // (source_system NULL), IDP must not take ownership of it.
        continue;
      }

      await this.qualRepo.save(
        this.qualRepo.create({
          facultyId: faculty.facultyId,
          subjectId,
          sourceSystem: 'IDP',
        }),
      );
      added += 1;
    }

    return added;
  }

  // ────────────────────────────────────────────────────────────
  // Unavailability (contract 5.3)
  // ────────────────────────────────────────────────────────────

  private async syncUnavailability(
    faculty: Faculty,
    termCode: string,
    termId: string,
    summary: IdpFacultySyncSummary,
  ): Promise<number> {
    const key = faculty.wmsuId ?? faculty.employeeId;
    if (!key) return 0;

    let rows: IdpFacultyUnavailability[];
    try {
      rows = await this.client.listUnavailability(key, termCode);
    } catch (err) {
      if (err instanceof IdpUpstreamError && err.status === 404) return 0;
      summary.errors.push({
        code: err instanceof IdpUpstreamError ? err.code : 'internal_error',
        message:
          err instanceof Error ? err.message : 'Unavailability pull failed.',
        wmsu_id: faculty.wmsuId,
        employee_id: faculty.employeeId,
      });
      return 0;
    }

    // Full replace of IDP-owned rows for this faculty/term. Local rows stay.
    await this.unavailabilityRepo.delete({
      facultyId: faculty.facultyId,
      termId,
      source: 'idp',
    });

    const syncedAt = new Date();
    let saved = 0;
    for (const row of rows) {
      try {
        const day = normalizeKey(row.day_of_week);
        if (!day || !DAYS.has(day)) {
          throw idpErrors.validation(
            `day_of_week '${String(row.day_of_week)}' is not a valid day.`,
            { field: 'day_of_week', value: row.day_of_week },
          );
        }
        const start = normalizeTime(row.start_time);
        const end = normalizeTime(row.end_time);
        if (!start || !end || start >= end) {
          throw idpErrors.validation(
            'start_time and end_time must be HH:MM with end_time later than start_time.',
            { field: 'end_time', value: row.end_time },
          );
        }

        const term = row.term_code
          ? await this.resolveTermId(row.term_code)
          : termId;

        await this.unavailabilityRepo.save(
          this.unavailabilityRepo.create({
            facultyId: faculty.facultyId,
            termId: term,
            dayOfWeek: day,
            startTime: start,
            endTime: end,
            reason: normalizeKey(row.reason),
            source: 'idp',
            externalId: normalizeKey(row.external_id),
            syncedAt,
          }),
        );
        saved += 1;
      } catch (err) {
        summary.errors.push({
          code:
            err instanceof IdpError
              ? ((err.getResponse() as any)?.error?.code ?? 'validation_error')
              : 'validation_error',
          message:
            err instanceof Error ? err.message : 'Invalid unavailability row.',
          wmsu_id: faculty.wmsuId,
          employee_id: faculty.employeeId,
          external_id: row.external_id ?? null,
        });
      }
    }

    return saved;
  }

  // ────────────────────────────────────────────────────────────
  // Webhook: faculty change event (contract 4.6 / 5.6)
  // ────────────────────────────────────────────────────────────

  async handleFacultyChange(
    event: IdpFacultyChangeEvent,
    requestId?: string,
  ): Promise<{ event_id: string; status: string; faculty_id: string | null }> {
    this.validateChangeEvent(event);

    const eventId = normalizeKey(event.event_id) as string;
    const hash = createHash('sha256')
      .update(JSON.stringify(event))
      .digest('hex');
    const previous = await this.findProcessedEvent(eventId);
    if (previous) {
      if (previous.bodyHash !== hash) throw idpErrors.duplicateKey(eventId);
      return {
        event_id: eventId,
        status: 'duplicate',
        faculty_id: previous.facultyId,
      };
    }

    const faculty = await this.applyChangeEvent(event);

    try {
      await this.processedEventRepo.save(
        this.processedEventRepo.create({
          eventId,
          bodyHash: hash,
          eventType: event.event,
          facultyId: faculty.facultyId,
          processedAt: new Date(),
        }),
      );
    } catch (err) {
      // A concurrent delivery of the same event won the insert race. If it
      // carried a different body, this request is a conflict; otherwise the
      // event is already applied and the caller can retry safely.
      if (isUniqueViolation(err)) {
        const raced = await this.findProcessedEvent(eventId);
        if (raced && raced.bodyHash !== hash) {
          throw idpErrors.duplicateKey(eventId);
        }
        return {
          event_id: eventId,
          status: 'duplicate',
          faculty_id: raced?.facultyId ?? faculty.facultyId,
        };
      }
      throw err;
    }

    this.logger.log(
      `Applied IDP webhook ${eventId} (${event.event}) to faculty ${faculty.facultyId}` +
        (requestId ? ` [request ${requestId}]` : ''),
    );

    this.notifyFacultyChanged('webhook', { updated: 1 });
    return {
      event_id: eventId,
      status: 'applied',
      faculty_id: faculty.facultyId,
    };
  }

  /**
   * Tell every open client that the shared roster changed. Failures are
   * non-fatal: the sync is already durable and the next page load will see it.
   */
  private notifyFacultyChanged(
    source: 'pull' | 'inbox' | 'webhook',
    summary: {
      created?: number;
      updated?: number;
      deleted?: number;
      deactivated?: number;
      qualificationsAdded?: number;
      unavailabilitySynced?: number;
    },
  ): void {
    const created = summary.created ?? 0;
    const updated = summary.updated ?? 0;
    const deleted = summary.deleted ?? 0;
    const deactivated = summary.deactivated ?? 0;
    const qualificationsAdded = summary.qualificationsAdded ?? 0;
    const unavailabilitySynced = summary.unavailabilitySynced ?? 0;
    if (
      created +
        updated +
        deleted +
        deactivated +
        qualificationsAdded +
        unavailabilitySynced ===
      0
    ) {
      return;
    }

    try {
      this.gateway.broadcast('faculty:changed', {
        source,
        created,
        updated,
        deleted,
        deactivated,
        qualificationsAdded,
        unavailabilitySynced,
        at: new Date().toISOString(),
      });
    } catch (err) {
      this.logger.warn(
        `Faculty change broadcast failed: ${(err as Error).message}`,
      );
    }
  }

  private async applyChangeEvent(
    event: IdpFacultyChangeEvent,
  ): Promise<Faculty> {
    const wmsuId = normalizeKey(event.faculty_wmsu_id);
    const employeeId = normalizeKey(event.faculty_employee_id);
    const summary = event.change_summary ?? {};

    const deptCode = normalizeKey(summary.department_code);
    const departmentMap = deptCode ? await this.loadDepartmentMap() : null;
    const deptId =
      deptCode && departmentMap ? departmentMap.get(deptCode) : undefined;
    if (deptCode && !deptId) throw idpErrors.unknownDepartment(deptCode);

    const [byWmsu, byEmployee] = await Promise.all([
      wmsuId
        ? this.facultyRepo.findOne({ where: { wmsuId } })
        : Promise.resolve(null),
      employeeId
        ? this.facultyRepo.findOne({ where: { employeeId } })
        : Promise.resolve(null),
    ]);

    if (byWmsu && byEmployee && byWmsu.facultyId !== byEmployee.facultyId) {
      throw idpErrors.facultyKeyConflict(wmsuId, employeeId);
    }

    const existing = byWmsu ?? byEmployee;

    if (!existing) {
      if (event.event !== 'faculty.created') {
        throw idpErrors.unknownFaculty({
          wmsu_id: wmsuId,
          employee_id: employeeId,
        });
      }
      if (!summary.first_name?.trim() || !summary.last_name?.trim()) {
        throw idpErrors.validation(
          'faculty.created requires first_name and last_name.',
        );
      }
      if (!deptId) {
        throw idpErrors.validation(
          'faculty.created requires a valid department_code.',
          { field: 'department_code' },
        );
      }

      const created = this.facultyRepo.create({
        wmsuId,
        employeeId,
        firstName: summary.first_name.trim(),
        lastName: summary.last_name.trim(),
        email: normalizeKey(summary.email),
        contact: normalizeKey(summary.contact),
        deptId,
        classification: 'regular',
        syncStatus: 'synced',
        lastSyncedAt: new Date(),
        isActive: summary.is_active ?? true,
      });
      return this.facultyRepo.save(created);
    }

    this.assertNotLocallyPending(existing);

    if (summary.first_name !== undefined && summary.first_name !== null) {
      existing.firstName = summary.first_name.trim();
    }
    if (summary.last_name !== undefined && summary.last_name !== null) {
      existing.lastName = summary.last_name.trim();
    }
    if (summary.email !== undefined) {
      existing.email = normalizeKey(summary.email);
    }
    if (summary.contact !== undefined) {
      existing.contact = normalizeKey(summary.contact);
    }
    if (deptId) existing.deptId = deptId;
    if (summary.is_active !== undefined && summary.is_active !== null) {
      existing.isActive = summary.is_active;
    }
    if (event.event === 'faculty.deactivated') {
      existing.isActive = false;
    }
    if (wmsuId) existing.wmsuId = wmsuId;
    if (employeeId) existing.employeeId = employeeId;

    existing.syncStatus = 'synced';
    existing.lastSyncedAt = new Date();
    return this.facultyRepo.save(existing);
  }

  private validateChangeEvent(event: IdpFacultyChangeEvent): void {
    if (!event || typeof event !== 'object') {
      throw idpErrors.validation('Request body must be a JSON object.');
    }
    if (!normalizeKey(event.event_id)) {
      throw idpErrors.validation('event_id is required.', {
        field: 'event_id',
      });
    }
    if (!normalizeKey(event.event)) {
      throw idpErrors.validation('event is required.', { field: 'event' });
    }
    if (
      !normalizeKey(event.faculty_wmsu_id) &&
      !normalizeKey(event.faculty_employee_id)
    ) {
      throw idpErrors.validation(
        'At least one of faculty_wmsu_id or faculty_employee_id is required.',
      );
    }
    if (!event.change_summary || typeof event.change_summary !== 'object') {
      throw idpErrors.validation('change_summary is required.', {
        field: 'change_summary',
      });
    }
    if (!normalizeKey(event.changed_at)) {
      throw idpErrors.validation('changed_at is required.', {
        field: 'changed_at',
      });
    }
  }

  // ────────────────────────────────────────────────────────────
  // Helpers
  // ────────────────────────────────────────────────────────────

  private assertEnabled(): void {
    if (!this.client.enabled) {
      throw new ServiceUnavailableException(
        'IDP integration is disabled. Set IDP_ENABLED=true to enable it.',
      );
    }
    if (!this.client.baseUrl) {
      throw new ServiceUnavailableException(
        'IDP integration is not configured. Set IDP_BASE_URL first.',
      );
    }
  }

  /**
   * Contract 3.3 — a local edit to an IDP-owned field blocks incoming IDP
   * updates with 409. Rows that have never been synced (`last_synced_at`
   * null) are allowed through so the first roster pull can adopt them.
   */
  private assertNotLocallyPending(faculty: Faculty): void {
    if (faculty.syncStatus === 'pending' && faculty.lastSyncedAt !== null) {
      throw idpErrors.localEditPending(faculty.facultyId);
    }
  }

  private async loadDepartmentMap(): Promise<Map<string, string>> {
    const rows = await this.departmentRepo.find({
      select: ['deptId', 'deptCode'],
    });
    return new Map(rows.map((row) => [row.deptCode, String(row.deptId)]));
  }

  private async loadSubjectMap(): Promise<Map<string, string>> {
    const rows = await this.subjectRepo.find({
      select: ['subjectId', 'subjectCode'],
    });
    return new Map(rows.map((row) => [row.subjectCode, String(row.subjectId)]));
  }

  private async resolveTermId(termCode: string): Promise<string> {
    const value = normalizeKey(termCode);
    if (!value) throw idpErrors.unknownTerm(termCode);

    // term_code = school_year + "-" + semester
    if (!TERM_CODE_PATTERN.test(value)) throw idpErrors.unknownTerm(value);

    const term = await this.termRepo.findOne({
      where: {
        schoolYear: value.slice(0, 9),
        semester: value.slice(10) as any,
      },
    });
    if (!term) throw idpErrors.unknownTerm(value);
    return String(term.termId);
  }

  private async latestSyncedAtIso(): Promise<string | undefined> {
    const row = await this.facultyRepo
      .createQueryBuilder('f')
      .select('MAX(f.last_synced_at)', 'lastSyncedAt')
      .getRawOne<{ lastSyncedAt: Date | string | null }>();
    if (!row?.lastSyncedAt) return undefined;
    return new Date(row.lastSyncedAt).toISOString();
  }

  private async findProcessedEvent(
    eventId: string,
  ): Promise<IdpProcessedEvent | null> {
    return this.processedEventRepo.findOne({ where: { eventId } });
  }

  /**
   * Contract 7.4: idempotency keys are kept for at least 30 days. The
   * processed-event table is append-only until this nightly sweep.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupProcessedEvents(
    now: Date = new Date(),
  ): Promise<{ deleted: number }> {
    const cutoff = new Date(now.getTime() - EVENT_KEY_TTL_MS);
    try {
      const result = await this.processedEventRepo.delete({
        processedAt: LessThan(cutoff),
      });
      const deleted = result.affected ?? 0;
      if (deleted > 0) {
        this.logger.log(
          `IDP idempotency sweep: deleted ${deleted} processed event(s) older than 30 days.`,
        );
      }
      return { deleted };
    } catch (err) {
      this.logger.error(
        `IDP idempotency sweep failed: ${(err as Error).message}`,
        (err as Error).stack,
      );
      return { deleted: 0 };
    }
  }

  private toSyncError(
    err: unknown,
    keys: { wmsu_id: string | null; employee_id: string | null },
  ): IdpSyncError {
    if (err instanceof IdpError) {
      const body = err.getResponse() as any;
      return {
        code: body?.error?.code ?? 'internal_error',
        message: body?.error?.message ?? err.message,
        ...keys,
      };
    }
    if (err instanceof IdpUpstreamError) {
      return { code: err.code, message: err.message, ...keys };
    }
    return {
      code: 'internal_error',
      message: err instanceof Error ? err.message : 'Unexpected sync error.',
      ...keys,
    };
  }

  private toUpstreamException(err: unknown): Error {
    if (err instanceof IdpUpstreamError) {
      return new ServiceUnavailableException(
        `IDP faculty pull failed (${err.status}): ${err.message}`,
      );
    }
    return err instanceof Error
      ? err
      : new ServiceUnavailableException('IDP faculty pull failed.');
  }
}

/** Accept the contract's bare array plus a `{ "faculty": [...] }` envelope. */
function normalizeInboxRecords(body: unknown): IdpFacultyRecord[] {
  if (Array.isArray(body)) return body as IdpFacultyRecord[];
  if (body && typeof body === 'object') {
    const faculty = (body as { faculty?: unknown }).faculty;
    if (Array.isArray(faculty)) return faculty as IdpFacultyRecord[];
  }
  throw idpErrors.validation(
    'Request body must be an array of faculty records or { "faculty": [...] }.',
  );
}

/** Trim strings; treat empty strings as null. */
function normalizeKey(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

/** 'HH:MM' -> 'HH:MM:00'; leaves already-normalized values intact. */
function normalizeTime(value: unknown): string | null {
  const text = normalizeKey(value);
  if (!text) return null;
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(text)) return null;
  return text.length === 5 ? `${text}:00` : text;
}
