import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';

import { SupabaseService } from '../../../database/supabase.service';
import { SCHEDULING_SETTING_DEFAULTS } from '@coe-nnect/constraint-rules';
import { ConstraintsService } from '../../constraints/constraints.service';
import { NotificationDispatcherService } from '../../notifications/notification-dispatcher.service';
import { RecipientsService } from '../../notifications/recipients.service';
import {
  loadDeptLabel,
  loadTermName,
} from '../../notifications/notification-context';
import { Schedule } from '../entities/schedule.entity';
import {
  createRuleContextCache,
  RuleContextBuilder,
  type RuleContextCache,
} from './rule-context.builder';
import { ConfirmCandidatePayload } from '../dto/confirm-auto-generate.dto';
import { SchedulingCoverageService } from './scheduling-coverage.service';
import { SolverClient } from './solver.client';
import { DepartmentsService } from '../../departments/departments.service';
import {
  buildAutoGenerateToken,
  candidateFingerprint,
  ownAutoDraftRowToCandidateBlock,
  verifyAutoGenerateToken,
} from './auto-generate-candidate.util';
import {
  buildExpectedDurationMap,
  expectedDurationKey,
  resolveLabMinutes,
  resolveLectureMinutes,
} from './prospectus-duration.util';
import {
  CANDIDATE_SOLVER_TIMEOUT_MS,
  CONFIRM_LOCK_TTL_SECONDS,
  candidateValidationBudgetMs,
} from './auto-generate-budget.util';

@Injectable()
export class AutoGenerateService {
  private readonly logger = new Logger(AutoGenerateService.name);

  /**
   * Fast-path in-memory guard. Keyed by `term:dept` so two departments
   * generating in parallel for the same term never collide here.
   * Cleared on success/failure in the finally-adjacent paths.
   */
  private readonly autoGenerateInFlight = new Set<string>();

  /**
   * Lock RPCs exist in two deployed shapes: `(term, dept, ...)` and the
   * older migration's `(term, ...)`. Remember whichever shape worked so a
   * service instance does not repeat the PostgREST function lookup on every
   * subsequent lock operation.
   */
  private readonly lockRpcSignature = new Map<string, 'dept' | 'term'>();

  private isMissingFunctionSignatureError(error: any, fn: string): boolean {
    if (!error) return false;
    if (error.code === 'PGRST202') return true;
    return String(error.message ?? '').includes(
      `Could not find the function public.${fn}(`,
    );
  }

  /** Try the dept-scoped RPC payload first, then the term-scoped migration shape. */
  private async callLockRpc<T = any>(
    fn: string,
    deptScopedArgs: Record<string, unknown>,
    termScopedArgs: Record<string, unknown>,
  ): Promise<{ data: T | null; error: any }> {
    const cached = this.lockRpcSignature.get(fn);
    const signatures: Array<'dept' | 'term'> =
      cached === 'term' ? ['term', 'dept'] : ['dept', 'term'];

    for (const signature of signatures) {
      const result = await this.supabase
        .getAdminClient()
        .rpc(fn, signature === 'dept' ? deptScopedArgs : termScopedArgs);

      if (!result.error) {
        this.lockRpcSignature.set(fn, signature);
        return result;
      }

      // Only a missing function justifies trying the other signature.
      // Any other database error must surface to the caller unchanged.
      if (!this.isMissingFunctionSignatureError(result.error, fn)) {
        return result;
      }
    }

    throw new Error(`No compatible ${fn} RPC signature is available`);
  }

  private flightKey(termId: string, deptId: string): string {
    return `${termId}:${deptId}`;
  }

  /**
   * Phase 3.5 — term-wide serialization of the solve+persist critical
   * section. Two departments can each hold an independent dept-lock
   * simultaneously, but only one solver runs at a time within a term.
   * The queued run rebuilds its problem *inside* the queue, so it sees
   * the first run's freshly-persisted rows and correctly avoids their
   * rooms, faculty, and sections.
   *
   * The slot holds a non-rejecting "tail" promise. It is only cleared
   * when it still points at the task that just finished (a successor
   * may have already replaced the slot).
   */
  private readonly solveQueueByTerm = new Map<string, Promise<unknown>>();

  private async runSerially<T>(
    termId: string,
    task: () => Promise<T>,
  ): Promise<T> {
    const prev = this.solveQueueByTerm.get(termId) ?? Promise.resolve();

    // Whatever the previous task's outcome, this task runs next.
    // .then(_, _) swallows a prior rejection so the chain never breaks.
    const next = prev.then(
      () => task(),
      () => task(),
    );

    // Non-rejecting successor for the "tail" slot. If `task` fails,
    // `next` rejects (the caller sees it) but `tail` resolves so the
    // chain keeps moving for the next queued department.
    const tail: Promise<unknown> = next.catch(() => undefined);

    this.solveQueueByTerm.set(termId, tail);

    this.logger.log(
      `Phase 3.5: task queued for term=${termId} (queue depth tracked)`,
    );

    try {
      return await next;
    } finally {
      // Only clear the slot if no newer task has queued behind us.
      if (this.solveQueueByTerm.get(termId) === tail) {
        this.solveQueueByTerm.delete(termId);
        this.logger.log(
          `Phase 3.5: queue drained for term=${termId}`,
        );
      } else {
        this.logger.log(
          `Phase 3.5: task finished for term=${termId}; a successor is queued`,
        );
      }
    }
  }

  constructor(
    private readonly supabase: SupabaseService,
    private readonly solverClient: SolverClient,
    private readonly constraints: ConstraintsService,
    private readonly ruleContextBuilder: RuleContextBuilder,
    private readonly coverage: SchedulingCoverageService,
    private readonly dispatcher: NotificationDispatcherService,
    private readonly recipients: RecipientsService,
    private readonly departments: DepartmentsService,
  ) {}

  async autoGenerate(
    termId: string,
    deptId: string,
    userId: string,
    options: { acknowledgeUnplottedMinors?: boolean; candidateCount?: number } = {},
  ) {
    this.logger.log(
      `Auto-generate requested: term=${termId} dept=${deptId} by=${userId}`,
    );

    // ── Refuse auto-generate for a deactivated department ──
    await this.departments.assertDepartmentActive(deptId);

    const key = this.flightKey(termId, deptId);

    if (this.autoGenerateInFlight.has(key)) {
      this.logger.warn(
        `Auto-generate rejected (in-memory): already running for term=${termId} dept=${deptId}`,
      );
      return {
        success: false,
        message:
          'An auto-generate is already running for this department in this term. ' +
          'Please wait for it to finish, then try again.',
      };
    }

    if ((options.candidateCount ?? 0) >= 2) {
      return this.generateCandidates(termId, deptId, userId, options);
    }

    const locked = await this.tryAcquireAutoGenerateLock(
      termId,
      deptId,
      userId,
    );
    if (!locked) {
      this.logger.warn(
        `Auto-generate rejected (db lock): another run in progress for term=${termId} dept=${deptId}`,
      );
      return {
        success: false,
        message:
          'An auto-generate is already running for this department in this term. ' +
          'Please wait for it to finish, then try again.',
      };
    }

    if (!options.acknowledgeUnplottedMinors) {
      try {
        const unplottedMinors = await this.coverage.findUnplottedMinors(
          termId,
          deptId,
        );
        if (unplottedMinors.length > 0) {
          this.logger.warn(
            `Auto-generate blocked: ${unplottedMinors.length} unplotted minor(s) for term=${termId} dept=${deptId}`,
          );

          await this.releaseAutoGenerateLock(termId, deptId, userId);

          return {
            success: false,
            blockedByUnplottedMinors: true,
            message:
              `${unplottedMinors.length} minor subject${
                unplottedMinors.length === 1 ? '' : 's'
              } in the prospectus have not been plotted yet. ` +
              `Plot them first, or confirm to generate without them.`,
            unplottedMinors: unplottedMinors.map((m) => ({
              subjectId: m.subjectId,
              subjectCode: m.subjectCode,
              title: m.title,
              yearLevel: m.yearLevel,
              semester: m.semester,
              programCode: m.programCode,
            })),
          };
        }
      } catch (err) {
        this.logger.warn(
          `Unplotted-minors pre-flight check failed (continuing): ${(err as Error).message}`,
        );
      }
    }

    this.autoGenerateInFlight.add(key);

    let starterDHs: string[] = [];
    let dept: { deptCode: string | null; deptName: string | null } = {
      deptCode: null,
      deptName: null,
    };
    let termName: string | null = null;
    let deptLabel = `Department ${deptId}`;
    try {
      starterDHs = await this.recipients.departmentHeadsOf(deptId);
      const contextDb = this.supabase.getAdminClient();
      [dept, termName] = await Promise.all([
        loadDeptLabel(contextDb, deptId),
        loadTermName(contextDb, termId),
      ]);
      deptLabel = dept.deptCode ?? dept.deptName ?? `Department ${deptId}`;

      await this.dispatcher.dispatch('auto_generate.started', {
        recipientUserIds: starterDHs,
        title: `Auto-generate started: ${deptLabel}`,
        body:
          `Schedule generation started for ${deptLabel}` +
          (termName ? ` · ${termName}` : '') +
          '.',
        entityType: 'term',
        entityId: termId,
        payload: {
          deptId,
          deptCode: dept.deptCode,
          deptName: dept.deptName,
          termId,
          termName,
          triggeredBy: userId,
        },
      });
    } catch (err) {
      this.autoGenerateInFlight.delete(key);
      try {
        await this.releaseAutoGenerateLock(termId, deptId, userId);
      } catch (releaseErr) {
        this.logger.warn(
          `Failed to release auto-generate lock after pre-section error for term=${termId} dept=${deptId}: ${(releaseErr as Error).message}`,
        );
      }
      throw err;
    }

    try {
      // ═══════════════════════════════════════════════════════════════
      // Phase 3.5 — serialize build+solve+persist per term.
      //
      // Two departments can be inside autoGenerate at the same time, but
      // only one runs the critical section at a time. The queued run
      // rebuilds its problem *inside* the queue, so it sees the first
      // run's freshly-persisted rows and correctly avoids their rooms,
      // faculty, and sections.
      //
      // Why the whole block is inside the queue:
      //   - buildSolverProblem reads existingSchedule. If we built the
      //     problem *before* queuing, the queued run would solve against
      //     stale data and could collide with the first run.
      //   - persistDraftSchedule writes the rows the next run must see.
      //     Both halves of the data dependency must be inside the mutex.
      // ═══════════════════════════════════════════════════════════════
      type SerializedOutcome =
        | {
            kind: 'ok';
            result: any;
            saved: Schedule[];
            validation: any;
            electiveWarnings?: string[];
          }
        | { kind: 'room-deficit'; sufficiency: any }
        | { kind: 'solver-error'; error: Error }
        | { kind: 'no-solution'; message: string | undefined }
        | { kind: 'validation-error'; validation: any };

      const outcome: SerializedOutcome = await this.runSerially(
        termId,
        async (): Promise<SerializedOutcome> => {
          // ── Regen semantics: discard this department's previous
          // auto-generated draft BEFORE building the problem. Without
          // this, regenerating on top of a complete draft treats the
          // dept's own rows as immovable existing load — the same 44
          // subject-section pairs are asked to be placed a *second*
          // time around a calendar the previous draft already filled,
          // and the solver drops the expensive lab blocks (~26-29
          // "couldn't be placed"). That partial result replaces fewer
          // rows than a full success, so consecutive regens alternate
          // success/failure deterministically (2026-11-01 incident).
          // Manual plots (different remarks), confirmed rows (different
          // status), and foreign departments' drafts are preserved by
          // the scoping inside clearPriorAutoGeneratedDrafts.
          await this.clearPriorAutoGeneratedDrafts(termId, deptId);

          const problem = await this.buildSolverProblem(termId, deptId);
          const expectedDurations = this.expectedDurationsForProblem(problem);
          const sufficiency = this.analyzeRoomSufficiency(problem);

          if (!sufficiency.sufficient) {
            return { kind: 'room-deficit', sufficiency };
          }

          let solveResult: any;
          try {
            solveResult = await this.solverClient.solve(problem);
          } catch (err) {
            return { kind: 'solver-error', error: err as Error };
          }

          if (solveResult.status !== 'success') {
            return { kind: 'no-solution', message: solveResult.message };
          }

          const validation = await this.validateGeneratedSchedule(
            termId,
            deptId,
            solveResult.schedule,
            new Set<string>(),
            expectedDurations,
          );
          if (validation.hardFailures.length > 0) {
            return { kind: 'validation-error', validation };
          }

          const saved = await this.persistDraftSchedule(
            termId,
            deptId,
            solveResult.schedule,
            userId,
          );
          await this.persistUnscheduled(
            termId,
            deptId,
            solveResult.unscheduled ?? [],
          );

          return {
            kind: 'ok',
            result: solveResult,
            saved,
            validation,
            electiveWarnings: problem.electiveWarnings,
          };
        },
      );

      // ── Failure branches (identical to pre-3.5 behavior) ──

      if (outcome.kind === 'room-deficit') {
        const { sufficiency } = outcome;
        this.logger.warn(`Auto-generate blocked: ${sufficiency.hint}`);

        const admins = await this.recipients.administrators();
        const dean = await this.recipients.collegeDean();
        await this.dispatcher.dispatch('room_sufficiency.below_threshold', {
          recipientUserIds: this.recipients.uniq([...admins, ...dean]),
          title: `Room shortage: ${deptLabel}`,
          body: sufficiency.hint,
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            deficits: sufficiency.deficits,
          },
        });

        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: starterDHs,
          title: `Auto-generate failed: ${deptLabel}`,
          body: sufficiency.hint,
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: 'insufficient_rooms',
            deficits: sufficiency.deficits,
          },
        });

        this.autoGenerateInFlight.delete(key);
        await this.releaseAutoGenerateLock(termId, deptId, userId);
        return {
          success: false,
          message: sufficiency.hint,
          roomDeficits: sufficiency.deficits,
        };
      }

      if (outcome.kind === 'solver-error') {
        this.logger.error(
          'Solver service call failed',
          outcome.error,
        );
        this.autoGenerateInFlight.delete(key);
        await this.releaseAutoGenerateLock(termId, deptId, userId);

        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: starterDHs,
          title: `Auto-generate failed: ${deptLabel}`,
          body: 'Solver service is unavailable. Please try again later.',
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: 'solver_unavailable',
            error: outcome.error.message,
          },
        });

        return { success: false, message: 'Solver service unavailable' };
      }

      if (outcome.kind === 'no-solution') {
        this.autoGenerateInFlight.delete(key);
        await this.releaseAutoGenerateLock(termId, deptId, userId);

        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: starterDHs,
          title: `Auto-generate failed: ${deptLabel}`,
          body: outcome.message ?? 'Solver returned no solution.',
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: 'no_solution',
          },
        });

        return {
          success: false,
          message: outcome.message ?? 'Solver returned no solution',
        };
      }

      if (outcome.kind === 'validation-error') {
        const { validation } = outcome;
        this.logger.error(
          `Solver produced ${validation.hardFailures.length} hard failures`,
          validation.hardFailures,
        );
        this.autoGenerateInFlight.delete(key);
        await this.releaseAutoGenerateLock(termId, deptId, userId);

        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: starterDHs,
          title: `Auto-generate failed: ${deptLabel}`,
          body: `Generated schedule has ${validation.hardFailures.length} constraint failure(s).`,
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: 'constraint_validation',
            failures: validation.hardFailures.slice(0, 10),
          },
        });

        return {
          success: false,
          message: 'Generated schedule failed constraint validation',
          failures: validation.hardFailures,
        };
      }

      // ── Success branch ──
      const { result, saved, validation } = outcome;
      await this.markAutoGeneratePending(termId, deptId, userId);
      this.autoGenerateInFlight.delete(key);

      await this.dispatcher.dispatch('auto_generate.finished', {
        recipientUserIds: starterDHs,
        title: `Auto-generate finished: ${deptLabel}`,
        body:
          `Generated ${saved.length} schedule entr${saved.length === 1 ? 'y' : 'ies'} ` +
          `for ${deptLabel}` +
          (termName ? ` · ${termName}` : '') +
          '. Review the preview to accept or discard.',
        entityType: 'term',
        entityId: termId,
        payload: {
          deptId,
          deptCode: dept.deptCode,
          deptName: dept.deptName,
          termId,
          termName,
          scheduleCount: saved.length,
        },
      });

      return {
        success: true,
        scheduleCount: saved.length,
        solveTimeSeconds: result.solveTimeSeconds ?? null,
        warnings: [
          ...(outcome.electiveWarnings ?? []),
          ...validation.softWarnings,
        ],
        unscheduled: result.unscheduled ?? [],
      };
    } catch (err) {
      this.autoGenerateInFlight.delete(key);
      await this.releaseAutoGenerateLock(termId, deptId, userId);
      throw err;
    }
  }

  private async getOwnAutoDraftScheduleRows(termId: string, deptId: string) {
    const { data, error } = await this.supabase
      .getAdminClient()
      .from('schedule')
      .select(
        'schedule_id, section_id, subject_id, load_type, day_of_week, start_time, end_time, room_id, faculty_id, section',
      )
      .eq('term_id', termId)
      .eq('dept_id', deptId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%');

    if (error) {
      this.logger.warn(
        `Failed to snapshot own auto-draft rows for term=${termId} dept=${deptId}: ${error.message}`,
      );
      return [];
    }

    return data ?? [];
  }

  private async getOwnAutoDraftUnscheduledRows(termId: string, deptId: string) {
    const { data, error } = await this.supabase
      .getAdminClient()
      .from('schedule_unscheduled')
      .select('section_id, subject_id, kind, session_index')
      .eq('term_id', termId)
      .eq('dept_id', deptId);

    if (error) {
      this.logger.warn(
        `Failed to snapshot own unscheduled rows for term=${termId} dept=${deptId}: ${error.message}`,
      );
      return [];
    }

    return data ?? [];
  }

  private async generateCandidates(
    termId: string,
    deptId: string,
    userId: string,
    options: { acknowledgeUnplottedMinors?: boolean; candidateCount?: number },
  ): Promise<any> {
    const key = this.flightKey(termId, deptId);
    const candidateCount = options.candidateCount ?? 2;

    if (!options.acknowledgeUnplottedMinors) {
      try {
        const unplottedMinors = await this.coverage.findUnplottedMinors(
          termId,
          deptId,
        );
        if (unplottedMinors.length > 0) {
          this.logger.warn(
            `Auto-generate blocked: ${unplottedMinors.length} unplotted minor(s) for term=${termId} dept=${deptId}`,
          );

          return {
            success: false,
            blockedByUnplottedMinors: true,
            message:
              `${unplottedMinors.length} minor subject${
                unplottedMinors.length === 1 ? '' : 's'
              } in the prospectus have not been plotted yet. ` +
              `Plot them first, or confirm to generate without them.`,
            unplottedMinors: unplottedMinors.map((m) => ({
              subjectId: m.subjectId,
              subjectCode: m.subjectCode,
              title: m.title,
              yearLevel: m.yearLevel,
              semester: m.semester,
              programCode: m.programCode,
            })),
          };
        }
      } catch (err) {
        this.logger.warn(
          `Unplotted-minors pre-flight check failed (continuing): ${(err as Error).message}`,
        );
      }
    }

    this.autoGenerateInFlight.add(key);

    let dept: { deptCode: string | null; deptName: string | null } = {
      deptCode: null,
      deptName: null,
    };
    let termName: string | null = null;
    let deptLabel = `Department ${deptId}`;
    try {
      const contextDb = this.supabase.getAdminClient();
      [dept, termName] = await Promise.all([
        loadDeptLabel(contextDb, deptId),
        loadTermName(contextDb, termId),
      ]);
      deptLabel = dept.deptCode ?? dept.deptName ?? `Department ${deptId}`;

      // Candidate sessions live only in the initiating user's tab; other
      // department heads cannot review them (design §7.5).
      await this.dispatcher.dispatch('auto_generate.started', {
        recipientUserIds: [userId],
        title: `Auto-generate started: ${deptLabel}`,
        body:
          `Schedule generation started for ${deptLabel}` +
          (termName ? ` · ${termName}` : '') +
          '.',
        entityType: 'term',
        entityId: termId,
        payload: {
          deptId,
          deptCode: dept.deptCode,
          deptName: dept.deptName,
          termId,
          termName,
          triggeredBy: userId,
        },
      });
    } catch (err) {
      this.autoGenerateInFlight.delete(key);
      throw err;
    }

    let lockHeldByUs = false;
    try {
      const outcome = await this.runSerially(termId, async () => {
        const existingLock = await this.getAutoGenerateLock(termId, deptId, userId);
        if (existingLock?.state === 'pending_confirm') {
          return {
            kind: 'pending-lock' as const,
            message:
              'A previous auto-generate preview is still pending. ' +
              'Finish or discard that preview before generating candidates.',
          };
        }

        const locked = await this.tryAcquireAutoGenerateLock(
          termId,
          deptId,
          userId,
        );
        if (!locked) {
          return {
            kind: 'busy' as const,
            message:
              'An auto-generate is already running for this department in this term. ' +
              'Please wait for it to finish, then try again.',
          };
        }
        lockHeldByUs = true;

        try {
          const ownRows = await this.getOwnAutoDraftScheduleRows(termId, deptId);
          const ownUnscheduledRows = await this.getOwnAutoDraftUnscheduledRows(
            termId,
            deptId,
          );
          const ownAutoDraftIds = new Set(
            ownRows
              .map((r: any) => String(r.schedule_id ?? ''))
              .filter((id: string) => id.length > 0),
          );

          const problem = await this.buildSolverProblem(
            termId,
            deptId,
            ownAutoDraftIds,
          );
          const expectedDurations = this.expectedDurationsForProblem(problem);
          const sufficiency = this.analyzeRoomSufficiency(problem);
          if (!sufficiency.sufficient) {
            return { kind: 'room-deficit' as const, sufficiency };
          }

          const maxTimeSeconds = Math.max(
            15,
            Math.floor(180 / Math.max(2, candidateCount)),
          );
          let solveResult: any;
          try {
            solveResult = await this.solverClient.solve(
              {
                ...problem,
                candidateCount,
                maxTimeSeconds,
              },
              { timeoutMs: CANDIDATE_SOLVER_TIMEOUT_MS, attempts: 1 },
            );
          } catch (err) {
            return { kind: 'solver-error' as const, error: err as Error };
          }

          if (solveResult?.status === 'no-candidates') {
            return {
              kind: 'no-candidates' as const,
              message:
                solveResult.message ??
                'No distinct schedule candidates could be generated with the current constraints.',
            };
          }

          if (solveResult?.status !== 'success') {
            return {
              kind: 'no-solution' as const,
              message: solveResult?.message,
            };
          }

          const rawCandidates: any[] = Array.isArray(solveResult?.candidates)
            ? solveResult.candidates
            : [
                {
                  schedule: solveResult?.schedule ?? [],
                  unscheduled: solveResult?.unscheduled ?? [],
                  objectiveValue: solveResult?.objectiveValue ?? null,
                  solveTimeSeconds: solveResult?.solveTimeSeconds ?? null,
                },
              ];

          const validationBudgetMs = candidateValidationBudgetMs(candidateCount);
          const validationStarted = Date.now();
          const validatedCandidates: any[] = [];
          const validationTimeoutMessage =
            'Candidate validation took too long. No candidates were returned.';
          const validationCache = createRuleContextCache();
          for (const candidate of rawCandidates) {
            const remainingMs =
              validationBudgetMs - (Date.now() - validationStarted);
            if (remainingMs <= 0) {
              return {
                kind: 'validation-timeout' as const,
                message: validationTimeoutMessage,
              };
            }
            const candidateSchedule = Array.isArray(candidate?.schedule)
              ? candidate.schedule
              : [];
            const candidateUnscheduled = Array.isArray(candidate?.unscheduled)
              ? candidate.unscheduled
              : [];
            let timeoutHandle: NodeJS.Timeout | undefined;
            try {
              const validation = await Promise.race([
                this.validateGeneratedSchedule(
                  termId,
                  deptId,
                  candidateSchedule,
                  ownAutoDraftIds,
                  expectedDurations,
                  validationCache,
                ),
                new Promise<never>((_, reject) => {
                  timeoutHandle = setTimeout(
                    () => reject(new Error('VALIDATION_TIMEOUT')),
                    remainingMs,
                  );
                }),
              ]);
              if (validation.hardFailures.length > 0) {
                this.logger.warn(
                  `Dropping candidate with ${validation.hardFailures.length} hard validation failure(s) for term=${termId} dept=${deptId}`,
                );
                continue;
              }
              validatedCandidates.push({
                ...candidate,
                candidateId: `candidate-${validatedCandidates.length + 1}`,
                schedule: candidateSchedule,
                unscheduled: candidateUnscheduled,
                placedCount: candidateSchedule.length,
                unscheduledCount: candidateUnscheduled.length,
                warnings: [
                  ...(Array.isArray(candidate?.warnings) ? candidate.warnings : []),
                  ...validation.softWarnings,
                ],
              });
            } catch (err) {
              if ((err as Error)?.message === 'VALIDATION_TIMEOUT') {
                return {
                  kind: 'validation-timeout' as const,
                  message: validationTimeoutMessage,
                };
              }
              throw err;
            } finally {
              if (timeoutHandle) clearTimeout(timeoutHandle);
            }
          }

          if (validatedCandidates.length === 0) {
            return {
              kind: 'no-candidates' as const,
              message:
                'No distinct schedule candidates could be generated with the current constraints.',
            };
          }

          const ownDraftBlocks = ownRows.map((row: any) =>
            ownAutoDraftRowToCandidateBlock(row),
          );
          const ownUnscheduled = ownUnscheduledRows.map((row: any) => ({
            sectionId: String(row.section_id ?? ''),
            subjectId: String(row.subject_id ?? ''),
            kind: String(row.kind ?? ''),
            sessionIndex: Number(row.session_index ?? 0),
            sectionCode: row.section_code ?? null,
            subjectCode: row.subject_code ?? null,
          }));
          const fingerprint = candidateFingerprint(ownDraftBlocks, ownUnscheduled);
          const generatedAt = new Date().toISOString();
          const generationTokenHash = buildAutoGenerateToken({
            termId,
            deptId,
            userId,
            generatedAt,
            fingerprint,
          });
          const generationToken = `${Buffer.from(generatedAt, 'utf8').toString('base64url')}.${generationTokenHash}`;

          return {
            kind: 'ok' as const,
            candidates: validatedCandidates,
            currentAutoDraftCount: ownRows.length,
            generationToken,
          };
        } finally {
          if (lockHeldByUs) {
            await this.releaseAutoGenerateLock(termId, deptId, userId);
            lockHeldByUs = false;
          }
        }
      });

      if (outcome.kind === 'pending-lock' || outcome.kind === 'busy') {
        return { success: false, message: outcome.message };
      }

      if (outcome.kind === 'room-deficit') {
        const { sufficiency } = outcome;
        this.logger.warn(`Auto-generate blocked: ${sufficiency.hint}`);

        const admins = await this.recipients.administrators();
        const dean = await this.recipients.collegeDean();
        await this.dispatcher.dispatch('room_sufficiency.below_threshold', {
          recipientUserIds: this.recipients.uniq([...admins, ...dean]),
          title: `Room shortage: ${deptLabel}`,
          body: sufficiency.hint,
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            deficits: sufficiency.deficits,
          },
        });

        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: [userId],
          title: `Auto-generate failed: ${deptLabel}`,
          body: sufficiency.hint,
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: 'insufficient_rooms',
            deficits: sufficiency.deficits,
            candidateCount,
          },
        });

        return {
          success: false,
          message: sufficiency.hint,
          roomDeficits: sufficiency.deficits,
        };
      }

      if (outcome.kind === 'solver-error') {
        this.logger.error('Solver service call failed', outcome.error);
        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: [userId],
          title: `Auto-generate failed: ${deptLabel}`,
          body: 'Solver service is unavailable. Please try again later.',
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: 'solver_unavailable',
            error: outcome.error.message,
            candidateCount,
          },
        });
        return { success: false, message: 'Solver service unavailable' };
      }

      if (
        outcome.kind === 'no-solution' ||
        outcome.kind === 'no-candidates' ||
        outcome.kind === 'validation-timeout'
      ) {
        await this.dispatcher.dispatch('auto_generate.failed', {
          recipientUserIds: [userId],
          title: `Auto-generate failed: ${deptLabel}`,
          body: outcome.message ?? 'No candidates could be generated.',
          entityType: 'term',
          entityId: termId,
          payload: {
            deptId,
            deptCode: dept.deptCode,
            deptName: dept.deptName,
            termId,
            termName,
            reason: outcome.kind,
            candidateCount,
          },
        });
        return {
          success: false,
          message: outcome.message ?? 'No candidates could be generated.',
        };
      }

      await this.dispatcher.dispatch('auto_generate.finished', {
        recipientUserIds: [userId],
        title: `Auto-generate finished: ${deptLabel}`,
        body:
          `Generated ${outcome.candidates.length} candidate option${
            outcome.candidates.length === 1 ? '' : 's'
          } for ${deptLabel}` +
          (termName ? ` · ${termName}` : '') +
          '. Review them in the tab that started generation.',
        entityType: 'term',
        entityId: termId,
        payload: {
          deptId,
          deptCode: dept.deptCode,
          deptName: dept.deptName,
          termId,
          termName,
          candidateCount: outcome.candidates.length,
        },
      });

      return {
        success: true,
        mode: 'candidates',
        candidates: outcome.candidates,
        currentAutoDraftCount: outcome.currentAutoDraftCount,
        generationToken: outcome.generationToken,
      };
    } catch (err) {
      if (lockHeldByUs) {
        await this.releaseAutoGenerateLock(termId, deptId, userId);
        lockHeldByUs = false;
      }
      throw err;
    } finally {
      this.autoGenerateInFlight.delete(key);
    }
  }

  private async buildSolverProblem(
    termId: string,
    deptId: string,
    excludeScheduleIds: Set<string> = new Set(),
  ) {
    const db = this.supabase.getAdminClient();

    const { data: programs, error: progErr } = await db
      .from('program')
      .select('program_id, program_code, program_name, dept_id')
      .eq('dept_id', deptId)
      .eq('is_active', true);

    if (progErr)
      throw new Error(`Failed to load programs: ${progErr.message}`);
    const programIds = (programs ?? []).map((p) => String(p.program_id));
    if (programIds.length === 0) {
      throw new BadRequestException(
        `Department ${deptId} has no active programs`,
      );
    }

    const { data: sections, error: secErr } = await db
      .from('section')
      .select('section_id, section_code, program_id, year_level')
      .in('program_id', programIds)
      .eq('is_active', true);

    if (secErr)
      throw new Error(`Failed to load sections: ${secErr.message}`);
    if (!sections || sections.length === 0) {
      throw new BadRequestException(
        'No active sections found for this department',
      );
    }

    const { data: termRow, error: termErr } = await db
      .from('term')
      .select('semester, term_name')
      .eq('term_id', termId)
      .maybeSingle();

    if (termErr || !termRow) {
      throw new BadRequestException(
        `Term ${termId} not found. Cannot determine semester.`,
      );
    }

    if (!termRow.semester) {
      throw new BadRequestException(
        `Term "${termRow.term_name}" (id ${termId}) has no semester set. ` +
          `Set it in System Settings → Terms before generating a schedule.`,
      );
    }

    const termSemester = termRow.semester;
    this.logger.log(
      `Filtering prospectus by semester='${termSemester}' for term ${termId}`,
    );

    const { data: prospectus, error: prosErr } = await db
      .from('prospectus')
      .select(
        'prospectus_id, program_id, subject_id, year_level, semester, ' +
          'lecture_sessions_per_week, lecture_minutes_per_session, ' +
          'lab_sessions_per_week, lab_minutes_per_session',
      )
      .in('program_id', programIds)
      .eq('is_active', true)
      .eq('semester', termSemester);

    if (prosErr)
      throw new Error(`Failed to load prospectus: ${prosErr.message}`);

    const subjectIds = Array.from(
      new Set((prospectus ?? []).map((p: any) => String(p.subject_id))),
    );
    if (subjectIds.length === 0) {
      throw new BadRequestException('Prospectus has no subjects');
    }

    const { data: subjects, error: subErr } = await db
      .from('subject')
      .select(
        'subject_id, subject_code, title, total_units, lecture_units, lab_units, required_room_type, dept_id, source_dept, is_elective, is_placeholder',
      )
      .in('subject_id', subjectIds)
      .eq('is_active', true);

    if (subErr)
      throw new Error(`Failed to load subjects: ${subErr.message}`);

    // Unresolved electives carry a deterministic temporary code and must not
    // be handed to the solver. Excluding them here also removes their
    // prospectus rows, so they cannot consume sections or faculty.
    const unresolvedElectives = (subjects ?? []).filter(
      (s: any) =>
        s.is_elective === true &&
        (s.is_placeholder === true ||
          /^(ELEC|SLOT)-/i.test(String(s.subject_code ?? ''))),
    );
    const unresolvedIds = new Set(
      unresolvedElectives.map((s: any) => String(s.subject_id)),
    );
    const electiveWarnings = unresolvedElectives.map(
      (s: any) =>
        `Elective ${s.subject_code} (${s.title}) has a temporary code and was excluded from auto-generate. Resolve it on the Subjects page and run again.`,
    );

    const cpeSubjects = (subjects ?? []).filter(
      (s: any) => !s.source_dept && !unresolvedIds.has(String(s.subject_id)),
    );
    const cpeSubjectIds = new Set(
      cpeSubjects.map((s: any) => String(s.subject_id)),
    );
    const cpeProspectus = (prospectus ?? []).filter((p: any) =>
      cpeSubjectIds.has(String(p.subject_id)),
    );

    const cpeSubjectIdList = Array.from(cpeSubjectIds);

    const { data: faculty, error: facErr } = await db
      .from('faculty')
      .select(
        'faculty_id, first_name, last_name, dept_id, classification, required_hours, designation_id',
      )
      .eq('dept_id', deptId)
      .eq('is_active', true);

    if (facErr)
      throw new Error(`Failed to load faculty: ${facErr.message}`);
    if (!faculty || faculty.length === 0) {
      throw new BadRequestException(
        'No active faculty found for this department',
      );
    }

    const facultyIds = faculty.map((f) => String(f.faculty_id));

    const { data: qualifications } = await db
      .from('faculty_qualification')
      .select('faculty_id, subject_id')
      .in('faculty_id', facultyIds)
      .in('subject_id', cpeSubjectIdList);

    // ── H-14: unavailability for the dept's faculty ──
    const { data: unavailabilityRows, error: unavailErr } = await db
      .from('faculty_unavailability')
      .select('faculty_id, day_of_week, start_time, end_time, reason, term_id')
      .in('faculty_id', facultyIds)
      .or(`term_id.eq.${termId},term_id.is.null`);

    if (unavailErr) {
      this.logger.warn(
        `Failed to load unavailability for solver: ${unavailErr.message}`,
      );
    }

    const { data: preferences } = await db
      .from('faculty_preference')
      .select(
        'faculty_id, preferred_day, preferred_start_time, preferred_end_time',
      )
      .in('faculty_id', facultyIds);

    const { data: rooms, error: roomErr } = await db
      .from('room')
      .select('room_id, room_number, building, room_type, capacity, dept_id')
      .eq('is_active', true)
      .or(`dept_id.eq.${deptId},dept_id.is.null`);

    if (roomErr) throw new Error(`Failed to load rooms: ${roomErr.message}`);
    if (!rooms || rooms.length === 0) {
      throw new BadRequestException('No active rooms available');
    }

    // ── F3: room preferences ──
    const { data: roomPreferences, error: prefErr } = await db
      .from('room_preference')
      .select('room_id, dept_id, priority')
      .eq('dept_id', deptId);

    if (prefErr) {
      this.logger.warn(
        `Failed to load room preferences for dept ${deptId}: ${prefErr.message}`,
      );
    }

    // ── Existing schedule (ALL departments in the term) ──
    // This is intentionally NOT dept-scoped. The solver must see other
    // departments' plotted rows so it avoids their rooms, faculty, and
    // sections. As of Phase 2 the lock is dept-scoped, so those rows
    // persist across concurrent generations.
    const { data: existingScheduleRows, error: existErr } = await db
      .from('schedule')
      .select(
        'schedule_id, subject_id, load_type, faculty_id, room_id, section_id, day_of_week, start_time, end_time',
      )
      .eq('term_id', termId);

    if (existErr) {
      this.logger.warn(
        `Failed to load existing schedule: ${existErr.message}`,
      );
    }

    const { data: settings } = await db
      .from('scheduling_setting')
      .select('setting_key, value');

    const configMap = new Map<string, unknown>(
      (settings ?? []).map((r) => [r.setting_key, r.value]),
    );
    const num = (k: string, fb: number) => {
      const v = configMap.get(k);
      if (typeof v === 'number') return v;
      if (typeof v === 'string' && v.trim() !== '') return Number(v);
      return fb;
    };
    const str = (k: string, fb: string) => {
      const v = configMap.get(k);
      return typeof v === 'string' && v.trim() !== '' ? v : fb;
    };

    const timeSlots = this.generateTimeSlotGrid(
      str(
        'operating_hours_start',
        SCHEDULING_SETTING_DEFAULTS.operating_hours_start,
      ),
      str(
        'operating_hours_end',
        SCHEDULING_SETTING_DEFAULTS.operating_hours_end,
      ),
    );

    // Prospectus meeting minutes are authoritative for newly generated
    // blocks. Global scheduling settings are only a fallback when the
    // prospectus row is missing or carries an invalid value.
    const solverLectureBlockMinutes = num(
      'lecture_block_minutes',
      SCHEDULING_SETTING_DEFAULTS.lecture_block_minutes,
    );
    const solverLabSplitMinutes =
      num(
        'lab_split_hours',
        SCHEDULING_SETTING_DEFAULTS.lab_split_hours,
      ) * 60;
    const durationFallback = {
      lectureMinutes: solverLectureBlockMinutes,
      labMinutes: solverLabSplitMinutes,
    };

    return {
      termId,
      deptId,
      sections: (sections ?? []).map((s) => ({
        sectionId: String(s.section_id),
        sectionCode: s.section_code,
        programId: s.program_id ? String(s.program_id) : null,
        yearLevel: s.year_level ?? null,
      })),
      subjects: cpeSubjects.map((s: any) => ({
        subjectId: String(s.subject_id),
        subjectCode: s.subject_code,
        title: s.title,
        totalUnits: Number(s.total_units ?? 0),
        lectureUnits: Number(s.lecture_units ?? 0),
        labUnits: Number(s.lab_units ?? 0),
        requiredRoomType: s.required_room_type ?? null,
        deptId: String(s.dept_id),
      })),
      prospectus: cpeProspectus.map((p: any) => ({
        prospectusId: String(p.prospectus_id),
        programId: String(p.program_id),
        subjectId: String(p.subject_id),
        yearLevel: p.year_level,
        semester: p.semester,
        lecture_sessions_per_week: Number(p.lecture_sessions_per_week ?? 1),
        lecture_minutes_per_session: resolveLectureMinutes(p, durationFallback),
        lab_sessions_per_week: Number(p.lab_sessions_per_week ?? 1),
        lab_minutes_per_session: resolveLabMinutes(p, durationFallback),
      })),
      faculty: (faculty ?? []).map((f) => ({
        facultyId: String(f.faculty_id),
        firstName: f.first_name,
        lastName: f.last_name,
        deptId: f.dept_id ? String(f.dept_id) : null,
        classification: f.classification ?? 'regular',
        requiredHours: Number(f.required_hours ?? 18),
        designationId: f.designation_id ? String(f.designation_id) : null,
      })),
      qualifications: (qualifications ?? []).map((q) => ({
        facultyId: String(q.faculty_id),
        subjectId: String(q.subject_id),
      })),
      electiveWarnings,
      preferences: (preferences ?? []).map((p) => ({
        facultyId: String(p.faculty_id),
        preferredDay: p.preferred_day,
        preferredStartTime: p.preferred_start_time,
        preferredEndTime: p.preferred_end_time,
      })),
      rooms: (rooms ?? []).map((r) => ({
        roomId: String(r.room_id),
        roomNumber: r.room_number,
        building: r.building,
        roomType: r.room_type,
        capacity: r.capacity ?? null,
        deptId: r.dept_id ? String(r.dept_id) : null,
      })),
      roomPreferences: (roomPreferences ?? []).map((p) => ({
        deptId: String(p.dept_id),
        roomId: String(p.room_id),
        priority: Number(p.priority ?? 1),
      })),
      timeSlots,
      config: {
        operatingHoursStart: str(
          'operating_hours_start',
          SCHEDULING_SETTING_DEFAULTS.operating_hours_start,
        ),
        operatingHoursEnd: str(
          'operating_hours_end',
          SCHEDULING_SETTING_DEFAULTS.operating_hours_end,
        ),
        maxConsecutiveHours: num(
          'max_consecutive_hours',
          SCHEDULING_SETTING_DEFAULTS.max_consecutive_hours,
        ),
        lunchStart: str(
          'lunch_start',
          SCHEDULING_SETTING_DEFAULTS.lunch_start,
        ),
        lunchEnd: str('lunch_end', SCHEDULING_SETTING_DEFAULTS.lunch_end),
        lectureBlockMinutes: solverLectureBlockMinutes,
        labSplitHours: num(
          'lab_split_hours',
          SCHEDULING_SETTING_DEFAULTS.lab_split_hours,
        ),
        visitingLecturerMaxHours: num(
          'visiting_lecturer_max_hours',
          SCHEDULING_SETTING_DEFAULTS.visiting_lecturer_max_hours,
        ),
        defaultRequiredHours: num(
          'default_required_hours',
          SCHEDULING_SETTING_DEFAULTS.default_required_hours,
        ),
        lectureMinutesPerUnit: num('lecture_minutes_per_unit', 30),
        lectureMinimumMinutes: num('lecture_minimum_minutes', 60),
        labMinutesPerUnit: num('lab_minutes_per_unit', 180),
        labMaxConsecutiveMinutes: num('lab_max_consecutive_minutes', 180),
        specialCategoryMinutesPerUnit: num(
          'special_category_minutes_per_unit',
          60,
        ),
        specialCategoryPrefixes: str(
          'special_category_prefixes',
          'PATHFit,NSTP,ROTC,CWTS,EPIC',
        ),
        // Soft: blocks prefer ending on the hour (12:30→12:00-style nudge).
        // 0 = off. Head/dean can set it in scheduling_setting
        // ('end_hour_alignment_weight', suggested 3-5).
        endHourAlignmentWeight: num(
          'end_hour_alignment_weight',
          SCHEDULING_SETTING_DEFAULTS.end_hour_alignment_weight,
        ),
      },
      existingSchedule: (existingScheduleRows ?? [])
        .filter((row) => !excludeScheduleIds.has(String(row.schedule_id)))
        .map((row) => ({
          scheduleId: String(row.schedule_id),
          facultyId: row.faculty_id ? String(row.faculty_id) : null,
          roomId: row.room_id ? String(row.room_id) : null,
          sectionId: row.section_id ? String(row.section_id) : null,
          day: row.day_of_week ?? 'Monday',
          startTime: row.start_time ?? '00:00',
          endTime: row.end_time ?? '00:00',
        })),
      existingSubjectLoadCounts: (() => {
        const counts = new Map<
          string,
          {
            sectionId: string;
            subjectId: string;
            loadType: 'lecture' | 'laboratory';
            count: number;
          }
        >();
        for (const row of existingScheduleRows ?? []) {
          if (excludeScheduleIds.has(String(row.schedule_id))) {
            continue;
          }
          if (
            !row.section_id ||
            !row.subject_id ||
            (row.load_type !== 'lecture' && row.load_type !== 'laboratory')
          ) {
            continue;
          }
          const sectionId = String(row.section_id);
          const subjectId = String(row.subject_id);
          const loadType = row.load_type;
          const key = `${sectionId}:${subjectId}:${loadType}`;
          const current = counts.get(key);
          counts.set(key, {
            sectionId,
            subjectId,
            loadType,
            count: (current?.count ?? 0) + 1,
          });
        }
        return Array.from(counts.values());
      })(),

      // ── H-14: faculty unavailability (solver hard constraint) ──
      unavailability: (unavailabilityRows ?? []).map((u) => ({
        facultyId: String(u.faculty_id),
        dayOfWeek: u.day_of_week,
        startTime: u.start_time,
        endTime: u.end_time,
        reason: u.reason ?? undefined,
      })),
    };
  }

  private generateTimeSlotGrid(
    startHHMM: string,
    endHHMM: string,
  ): Array<{ day: string; startTime: string; endTime: string }> {
    const days = [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ];
    const slots: Array<{ day: string; startTime: string; endTime: string }> =
      [];

    const toMin = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    };
    const toHHMM = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

    const startMin = toMin(startHHMM);
    const endMin = toMin(endHHMM);

    for (const day of days) {
      for (let t = startMin; t + 30 <= endMin; t += 30) {
        slots.push({
          day,
          startTime: toHHMM(t),
          endTime: toHHMM(t + 30),
        });
      }
    }
    return slots;
  }

  /**
   * Expected minutes for newly generated blocks, keyed by subject and load
   * type. Derived from the same prospectus rows that were handed to the
   * solver so validation cannot disagree with generation.
   */
  private expectedDurationsForProblem(problem: any): Map<string, number> {
    return buildExpectedDurationMap(problem?.prospectus, {
      lectureMinutes:
        problem?.config?.lectureBlockMinutes ??
        SCHEDULING_SETTING_DEFAULTS.lecture_block_minutes,
      labMinutes:
        (problem?.config?.labSplitHours ??
          SCHEDULING_SETTING_DEFAULTS.lab_split_hours) * 60,
    });
  }

  private async validateGeneratedSchedule(
    termId: string,
    deptId: string,
    schedule: Array<{
      sectionId: string;
      sectionCode: string;
      subjectId: string;
      facultyId: string;
      roomId: string;
      day: string;
      startTime: string;
      endTime: string;
      loadType?: string;
    }>,
    excludeAutoDraftIds: Set<string>,
    expectedDurations?: Map<string, number>,
    cache?: RuleContextCache,
  ): Promise<{
    hardFailures: Array<{ ruleId: string; ruleName: string; reason: string }>;
    softWarnings: Array<{ ruleId: string; ruleName: string; reason: string }>;
  }> {
    const hardFailures: Array<{
      ruleId: string;
      ruleName: string;
      reason: string;
    }> = [];
    const softWarnings: Array<{
      ruleId: string;
      ruleName: string;
      reason: string;
    }> = [];

    const softForAuto = await this.getAutoGenerateSoftRules();
    this.logger.log(
      `Auto-generate soft rules: [${Array.from(softForAuto).join(', ')}]`,
    );

    const excludeScheduleIds = [...excludeAutoDraftIds];
    for (const block of schedule) {
      try {
        const context = await this.ruleContextBuilder.build({
          termId,
          scheduleDeptId: deptId,
          subjectId: block.subjectId,
          facultyId: block.facultyId,
          roomId: block.roomId,
          section: block.sectionCode,
          dayOfWeek: block.day,
          startTime: block.startTime,
          endTime: block.endTime,
          loadType: (block.loadType as any) ?? undefined,
          expectedDurationMinutes: expectedDurations?.get(
            expectedDurationKey(block.subjectId, block.loadType),
          ),
          excludeScheduleIds,
          cache,
        });
        const result = this.constraints.evaluate(context);

        if (!result.valid) {
          for (const c of result.hardConflicts) {
            const reason = `[${block.subjectId} ${block.sectionCode} ${block.day} ${block.startTime}] ${c.reason}`;
            if (softForAuto.has(c.ruleId)) {
              softWarnings.push({
                ruleId: c.ruleId,
                ruleName: c.ruleName,
                reason,
              });
            } else {
              hardFailures.push({
                ruleId: c.ruleId,
                ruleName: c.ruleName,
                reason,
              });
            }
          }
        }

        for (const w of result.softWarnings) {
          softWarnings.push({
            ruleId: w.ruleId,
            ruleName: w.ruleName,
            reason: `[${block.subjectId} ${block.sectionCode} ${block.day} ${block.startTime}] ${w.reason}`,
          });
        }
      } catch (err) {
        hardFailures.push({
          ruleId: 'CTX-BUILD',
          ruleName: 'Context Build',
          reason: `Failed to build context for block: ${(err as Error).message}`,
        });
      }
    }

    return { hardFailures, softWarnings };
  }

  /**
   * Dept-scoped delete of THIS department's previous auto-generated
   * drafts (status=draft, remarks='Auto-generated by solver%').
   *
   * Called at the START of the per-term solve queue, so a regenerate
   * doesn't fight its own previous draft — the pre-2026-11-01 behavior
   * only deleted at persist time, meaning every regen saw its own
   * complete draft as immovable existing load and alternated between
   * full placement and ~27 dropped lab blocks.
   *
   * Why the delete is correctly safe:
   *   - .eq('dept_id', deptId) scopes to this department only
   *   - .eq('status', 'draft') skips confirmed/manual rows
   *   - .like('remarks', 'Auto-generated by solver%') skips plots made
   *     by hand, which carry different remarks
   *
   * Post-delete integrity counts are logged (non-blocking) so a silent
   * mis-delete surfaces in logs; we never refuse to proceed, because in
   * multi-dept terms foreign drafts always exist.
   */
  private async clearPriorAutoGeneratedDrafts(
    termId: string,
    deptId: string,
  ): Promise<void> {
    const db = this.supabase.getAdminClient();

    const { error: clearErr } = await db
      .from('schedule')
      .delete()
      .eq('term_id', termId)
      .eq('dept_id', deptId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%');

    if (clearErr) {
      this.logger.warn(
        `Failed to clear prior auto-generated drafts: ${clearErr.message}`,
      );
    } else {
      this.logger.log(
        `Cleared prior auto-generated drafts for term=${termId} dept=${deptId}`,
      );
    }

    const { count: foreignDraftsLeft } = await db
      .from('schedule')
      .select('schedule_id', { count: 'exact', head: true })
      .eq('term_id', termId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%')
      .neq('dept_id', deptId);

    const { count: ownDraftsLeft } = await db
      .from('schedule')
      .select('schedule_id', { count: 'exact', head: true })
      .eq('term_id', termId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%')
      .eq('dept_id', deptId);

    this.logger.log(
      `Post-delete draft counts for term=${termId} dept=${deptId}: ` +
        `own=${ownDraftsLeft ?? 0}, foreign=${foreignDraftsLeft ?? 0}`,
    );
  }

  private async persistDraftSchedule(
    termId: string,
    deptId: string,
    schedule: Array<{
      sectionId: string;
      sectionCode: string;
      subjectId: string;
      facultyId: string;
      roomId: string;
      day: string;
      startTime: string;
      endTime: string;
      loadType: 'lecture' | 'laboratory';
    }>,
    userId: string,
  ): Promise<Schedule[]> {
    const db = this.supabase.getAdminClient();

    // Belt-and-braces: drafts were already cleared before the solve
    // (see clearPriorAutoGeneratedDrafts in autoGenerate) — re-running
    // the delete here is idempotent and keeps foreign-row monitoring.
    await this.clearPriorAutoGeneratedDrafts(termId, deptId);

    // ── Post-delete integrity check (non-blocking) ──
    // Count foreign drafts remaining in the term. If any were lost
    // (should be impossible with the scoped delete), log loudly.
    const { count: foreignDraftsLeft } = await db
      .from('schedule')
      .select('schedule_id', { count: 'exact', head: true })
      .eq('term_id', termId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%')
      .neq('dept_id', deptId);

    const { count: ownDraftsLeft } = await db
      .from('schedule')
      .select('schedule_id', { count: 'exact', head: true })
      .eq('term_id', termId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%')
      .eq('dept_id', deptId);

    this.logger.log(
      `Post-delete draft counts for term=${termId} dept=${deptId}: ` +
        `own=${ownDraftsLeft ?? 0}, foreign=${foreignDraftsLeft ?? 0}`,
    );

    const sectionIds = Array.from(new Set(schedule.map((b) => b.sectionId)));
    const { data: sectionRows } = await this.supabase
      .getAdminClient()
      .from('section')
      .select('section_id, section_code')
      .in('section_id', sectionIds);

    const codeById = new Map<string, string>(
      (sectionRows ?? []).map((r) => [
        String(r.section_id),
        r.section_code,
      ]),
    );

    const subjectIds = Array.from(new Set(schedule.map((b) => b.subjectId)));
    const { data: subjectRows } = await this.supabase
      .getAdminClient()
      .from('subject')
      .select('subject_id, dept_id')
      .in('subject_id', subjectIds);

    const deptBySubject = new Map<string, string | null>(
      (subjectRows ?? []).map((r) => [
        String(r.subject_id),
        r.dept_id ? String(r.dept_id) : null,
      ]),
    );

    const toInsert = schedule
      .filter((b) => codeById.has(b.sectionId))
      .map((b) => ({
        term_id: termId,
        subject_id: b.subjectId,
        faculty_id: b.facultyId,
        room_id: b.roomId,
        timeslot_id: null,
        section: codeById.get(b.sectionId) ?? null,
        section_id: b.sectionId,
        // ── Prefer the subject's owner dept; fall back to the requesting
        //    dept so a row is never written with a NULL dept_id from
        //    auto-generate (that would be invisible to the dept-scoped
        //    delete on the next run). ──
        dept_id: deptBySubject.get(b.subjectId) ?? deptId,
        load_type: b.loadType,
        day_of_week: b.day,
        start_time:
          b.startTime.length === 5 ? `${b.startTime}:00` : b.startTime,
        end_time: b.endTime.length === 5 ? `${b.endTime}:00` : b.endTime,
        status: 'draft',
        remarks: `Auto-generated by solver (user ${userId})`,
      }));

    if (toInsert.length === 0) {
      this.logger.warn('persistDraftSchedule: nothing to insert');
      return [];
    }

    const { data, error } = await this.supabase
      .getAdminClient()
      .from('schedule')
      .insert(toInsert)
      .select('*');

    if (error) {
      this.logger.error(
        `persistDraftSchedule insert failed: ${error.message}`,
      );
      throw new Error(`Failed to persist schedule: ${error.message}`);
    }

    this.logger.log(
      `persistDraftSchedule: wrote ${data?.length ?? 0} draft rows for term=${termId} dept=${deptId}`,
    );

    return (data ?? []).map((row) => {
      const s = new Schedule();
      s.scheduleId = String(row.schedule_id);
      s.termId = String(row.term_id);
      s.subjectId = String(row.subject_id);
      s.facultyId = row.faculty_id ? String(row.faculty_id) : null;
      s.roomId = row.room_id ? String(row.room_id) : null;
      s.timeslotId = null;
      s.section = row.section ?? null;
      s.sectionId = row.section_id ? String(row.section_id) : null;
      s.loadType = row.load_type ?? null;
      s.dayOfWeek = row.day_of_week ?? null;
      s.startTime = row.start_time ?? null;
      s.endTime = row.end_time ?? null;
      s.status = row.status ?? 'draft';
      s.remarks = row.remarks ?? null;
      return s;
    });
  }

  private async persistUnscheduled(
    termId: string,
    deptId: string,
    unscheduled: Array<{
      sectionId: string;
      subjectId: string;
      kind: 'lecture' | 'lab';
      sessionIndex: number;
    }>,
  ): Promise<void> {
    const db = this.supabase.getAdminClient();

    // ── Dept-scoped delete ──
    // Only clear THIS department's unscheduled rows for the term.
    // Other departments keep their "couldn't place" lists intact.
    const { error: clearErr } = await db
      .from('schedule_unscheduled')
      .delete()
      .eq('term_id', termId)
      .eq('dept_id', deptId);

    if (clearErr) {
      this.logger.warn(
        `Failed to clear old unscheduled rows: ${clearErr.message}`,
      );
    }

    if (unscheduled.length === 0) return;

    const rows = unscheduled.map((u) => ({
      term_id: termId,
      dept_id: deptId,
      section_id: u.sectionId,
      subject_id: u.subjectId,
      kind: u.kind,
      session_index: u.sessionIndex ?? 0,
      reason: 'Could not find a non-conflicting time slot',
    }));

    const { error } = await db.from('schedule_unscheduled').insert(rows);

    if (error) {
      this.logger.error(
        `Failed to persist unscheduled rows: ${error.message}`,
      );
      return;
    }

    this.logger.log(
      `Persisted ${rows.length} unscheduled block(s) for term=${termId} dept=${deptId}`,
    );
  }

  async getUnscheduled(
    termId: string,
    deptId?: string,
  ): Promise<
    Array<{
      unscheduledId: string;
      sectionId: string | null;
      sectionCode: string;
      subjectId: string;
      subjectCode: string;
      subjectTitle: string;
      kind: 'lecture' | 'lab';
      sessionIndex: number;
      reason: string | null;
      isMinor: boolean;
      isElective: boolean;
    }>
  > {
    // Compute the backlog live when a department is known: the persisted
    // table is a solver artifact and goes stale (or stays empty) whenever the
    // prospectus/schedule changes without a fresh auto-generate run.
    if (deptId) {
      const live = await this.coverage.findUnscheduledSessions(termId, deptId);
      if (live) return live;
    }

    const qb = this.supabase
      .getAdminClient()
      .from('schedule_unscheduled')
      .select(
        `
        unscheduled_id,
        section_id,
        subject_id,
        kind,
        session_index,
        reason,
        section:section_id ( section_code ),
        subject:subject_id ( subject_code, title, is_minor, is_elective )
        `,
      )
      .eq('term_id', termId);

    if (deptId) {
      qb.eq('dept_id', deptId);
    }

    const { data, error } = await qb;

    if (error) {
      this.logger.error(`getUnscheduled failed: ${error.message}`);
      return [];
    }

    return (data ?? []).map((r) => ({
      unscheduledId: String(r.unscheduled_id),
      sectionId: r.section_id ? String(r.section_id) : null,
      sectionCode: (r as any).section?.section_code ?? '?',
      subjectId: String(r.subject_id),
      subjectCode: (r as any).subject?.subject_code ?? '?',
      subjectTitle: (r as any).subject?.title ?? '',
      kind: r.kind as 'lecture' | 'lab',
      sessionIndex: r.session_index ?? 0,
      reason: r.reason ?? null,
      isMinor: (r as any).subject?.is_minor === true,
      isElective: (r as any).subject?.is_elective === true,
    }));
  }

  /**
   * Phase 2: department-scoped. Deletes only drafts generated by solver
   * that belong to the given department. Cross-dept rows (CPE running
   * while EE discards, etc.) are left alone.
   *
   * The delete predicate combines term_id + status + remarks marker +
   * dept_id. `dept_id` is what makes this safe; the others keep us
   * within the "auto-generated draft" namespace.
   */
  async clearAutoDrafts(
    termId: string,
    deptId: string,
  ): Promise<{ deleted: number }> {
    const { data, error } = await this.supabase
      .getAdminClient()
      .from('schedule')
      .delete()
      .eq('term_id', termId)
      .eq('dept_id', deptId)
      .eq('status', 'draft')
      .like('remarks', 'Auto-generated by solver%')
      .select('schedule_id');

    if (error) {
      this.logger.error(`clearAutoDrafts failed: ${error.message}`);
      throw new BadRequestException(
        `Failed to clear auto-generated drafts: ${error.message}`,
      );
    }

    const deleted = data?.length ?? 0;
    this.logger.log(
      `Cleared ${deleted} auto-generated draft(s) for term=${termId} dept=${deptId}`,
    );
    return { deleted };
  }

  private analyzeRoomSufficiency(problem: any): {
    sufficient: boolean;
    deficits: Array<{
      roomType: string;
      neededHours: number;
      availableHours: number;
      shortByHours: number;
      suggestedExtraRooms: number;
    }>;
    hint: string;
  } {
    const demandByType = new Map<string, number>();

    const addDemand = (roomType: string, hours: number) => {
      demandByType.set(roomType, (demandByType.get(roomType) ?? 0) + hours);
    };

    for (const subj of problem.subjects) {
      const blocks = this.computeBlocksForSufficiency(subj, problem.config);

      const sectionsTaking = problem.sections.filter((sec: any) =>
        problem.prospectus.some(
          (p: any) =>
            p.subjectId === subj.subjectId &&
            p.programId === sec.programId &&
            p.yearLevel === sec.yearLevel,
        ),
      ).length;

      if (sectionsTaking === 0) continue;

      const required = (subj.requiredRoomType ?? '').trim().toLowerCase();

      for (const block of blocks) {
        const hours = (block.durationMinutes / 60) * sectionsTaking;

        if (required === '' || required === 'any') {
          if (block.kind === 'lab') {
            addDemand('laboratory', hours);
          } else {
            addDemand('lecture_room', hours);
          }
          continue;
        }

        addDemand(subj.requiredRoomType as string, hours);
      }
    }

    const startMin = this.timeToMinutes(problem.config.operatingHoursStart);
    const endMin = this.timeToMinutes(problem.config.operatingHoursEnd);
    const hoursPerDay = (endMin - startMin) / 60;
    const operatingDays = 6;
    const hoursPerWeekPerRoom = hoursPerDay * operatingDays;

    const lectureCapable = new Set([
      'lecture_room',
      'drafting_room',
      'computer_lab',
      'laboratory',
    ]);
    const labCapable = new Set(['laboratory', 'computer_lab']);

    const countRooms = (capable: Set<string>) =>
      problem.rooms.filter((r: any) =>
        capable.has(String(r.roomType)),
      ).length;

    const supplyByType = new Map<string, number>();

    const pools: Array<{ key: string; capable: Set<string> }> = [
      { key: 'lecture_room', capable: lectureCapable },
      { key: 'laboratory', capable: labCapable },
      { key: 'computer_lab', capable: new Set(['computer_lab']) },
      { key: 'drafting_room', capable: new Set(['drafting_room']) },
      { key: 'other', capable: new Set(['other']) },
    ];

    for (const { key, capable } of pools) {
      const rooms = countRooms(capable);
      supplyByType.set(key, rooms * hoursPerWeekPerRoom);
    }

    const deficits: Array<{
      roomType: string;
      neededHours: number;
      availableHours: number;
      shortByHours: number;
      suggestedExtraRooms: number;
    }> = [];

    for (const [roomType, demandHours] of demandByType.entries()) {
      let availableHours = supplyByType.get(roomType);
      if (availableHours === undefined) {
        const rooms = problem.rooms.filter(
          (r: any) => String(r.roomType) === roomType,
        ).length;
        availableHours = rooms * hoursPerWeekPerRoom;
      }

      if (demandHours > availableHours) {
        const shortByHours = demandHours - availableHours;
        const suggestedExtraRooms = Math.ceil(
          shortByHours / hoursPerWeekPerRoom,
        );
        deficits.push({
          roomType,
          neededHours: Math.round(demandHours * 10) / 10,
          availableHours: Math.round(availableHours * 10) / 10,
          shortByHours: Math.round(shortByHours * 10) / 10,
          suggestedExtraRooms,
        });
      }
    }

    const sufficient = deficits.length === 0;

    let hint = '';
    if (!sufficient) {
      const parts = deficits.map(
        (d) =>
          `${d.suggestedExtraRooms} more ${d.roomType.replace('_', ' ')} room(s) ` +
          `(need ${d.neededHours}h, have ${d.availableHours}h)`,
      );
      hint = `Not enough rooms: ${parts.join('; ')}.`;
    }

    return { sufficient, deficits, hint };
  }

  private computeBlocksForSufficiency(
    subject: any,
    config: any,
  ): Array<{ kind: 'lecture' | 'lab'; durationMinutes: number }> {
    const blocks: Array<{
      kind: 'lecture' | 'lab';
      durationMinutes: number;
    }> = [];

    if (subject.lectureUnits > 0) {
      blocks.push({
        kind: 'lecture',
        durationMinutes: config.lectureBlockMinutes ?? 90,
      });
    }

    if (subject.labUnits > 0) {
      const totalLab =
        subject.labUnits * (config.labMinutesPerUnit ?? 180);
      const maxSession = config.labMaxConsecutiveMinutes ?? 180;
      let remaining = totalLab;
      while (remaining > 0) {
        const sess = Math.min(remaining, maxSession);
        blocks.push({ kind: 'lab', durationMinutes: sess });
        remaining -= sess;
      }
    }

    return blocks;
  }

  async getRoomSufficiency(
    deptId?: string,
    termId?: string,
  ): Promise<
    Array<{
      deptId: string;
      deptCode: string;
      deptName: string;
      termId: string;
      termLabel: string | null;
      sufficient: boolean;
      hint: string;
      deficits: Array<{
        roomType: string;
        neededHours: number;
        availableHours: number;
        shortByHours: number;
        suggestedExtraRooms: number;
      }>;
      totals: {
        subjects: number;
        sections: number;
        blocks: number;
        rooms: number;
      };
    }>
  > {
    const db = this.supabase.getAdminClient();

    let resolvedTermId = termId;
    let resolvedTermLabel: string | null = null;

    if (resolvedTermId) {
      const { data } = await db
        .from('term')
        .select('term_id, term_name, school_year')
        .eq('term_id', resolvedTermId)
        .maybeSingle();
      if (data) {
        resolvedTermLabel = `${data.term_name} AY ${data.school_year}`;
      }
    } else {
      const { data } = await db
        .from('term')
        .select('term_id, term_name, school_year')
        .eq('is_active', true)
        .maybeSingle();
      if (data) {
        resolvedTermId = String(data.term_id);
        resolvedTermLabel = `${data.term_name} AY ${data.school_year}`;
      }
    }

    if (!resolvedTermId) {
      throw new BadRequestException('No active term available');
    }

    let depts: Array<{
      dept_id: bigint | number;
      dept_code: string;
      dept_name: string;
    }> = [];

    if (deptId) {
      const { data, error } = await db
        .from('department')
        .select('dept_id, dept_code, dept_name')
        .eq('dept_id', deptId)
        .eq('is_active', true)
        .maybeSingle();
      if (error || !data) {
        throw new BadRequestException(`Department ${deptId} not found`);
      }
      depts = [data];
    } else {
      const { data, error } = await db
        .from('department')
        .select('dept_id, dept_code, dept_name')
        .eq('is_active', true)
        .order('dept_code');
      if (error) {
        throw new BadRequestException(
          `Failed to load departments: ${error.message}`,
        );
      }
      depts = data ?? [];
    }

    const results = [];
    for (const d of depts) {
      try {
        const problem = await this.buildSolverProblem(
          resolvedTermId,
          String(d.dept_id),
        );
        const analysis = this.analyzeRoomSufficiency(problem);

        results.push({
          deptId: String(d.dept_id),
          deptCode: d.dept_code,
          deptName: d.dept_name,
          termId: resolvedTermId,
          termLabel: resolvedTermLabel,
          sufficient: analysis.sufficient,
          hint: analysis.hint,
          deficits: analysis.deficits,
          totals: {
            subjects: problem.subjects.length,
            sections: problem.sections.length,
            blocks: problem.subjects.reduce(
              (sum: number, s: any) =>
                sum +
                this.computeBlocksForSufficiency(s, problem.config).length,
              0,
            ),
            rooms: problem.rooms.length,
          },
        });
      } catch (err) {
        this.logger.warn(
          `Room sufficiency for dept ${d.dept_id} failed: ${(err as Error).message}`,
        );
        results.push({
          deptId: String(d.dept_id),
          deptCode: d.dept_code,
          deptName: d.dept_name,
          termId: resolvedTermId,
          termLabel: resolvedTermLabel,
          sufficient: true,
          hint: '',
          deficits: [],
          totals: { subjects: 0, sections: 0, blocks: 0, rooms: 0 },
        });
      }
    }

    return results;
  }

  private async getAutoGenerateSoftRules(): Promise<Set<string>> {
    const { data } = await this.supabase
      .getAdminClient()
      .from('scheduling_setting')
      .select('value')
      .eq('setting_key', 'auto_generate_soft_rules')
      .maybeSingle();

    const raw = data?.value;

    if (Array.isArray(raw)) return new Set(raw.map(String));
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed.map(String));
      } catch {
        // Fall through
      }
    }

    return new Set(['H-4', 'H-6', 'S-7', 'S-2']);
  }

  // ════════════════════════════════════════════
  // AUTO-GENERATE LOCK (row-based, PostgREST-safe)
  // Phase 2: dept-scoped. Each (term, dept) is independent.
  // ════════════════════════════════════════════

  private async tryAcquireAutoGenerateLock(
    termId: string,
    deptId: string,
    userId: string,
    ttlSeconds = 300,
  ): Promise<boolean> {
    const { data, error } = await this.callLockRpc<boolean>(
      'try_acquire_auto_generate_lock',
      {
        p_term_id: Number(termId),
        p_dept_id: Number(deptId),
        p_user_id: userId,
        p_ttl_seconds: ttlSeconds,
      },
      {
        p_term_id: Number(termId),
        p_user_id: userId,
        p_ttl_seconds: ttlSeconds,
      },
    );

    if (error) {
      const message =
        `Failed to acquire auto-generate lock for term=${termId} dept=${deptId}: ` +
        `${error.message}`;
      this.logger.error(message);
      throw new Error(message);
    }

    return data === true;
  }

  private async releaseAutoGenerateLock(
    termId: string,
    deptId: string,
    userId: string,
  ): Promise<void> {
    const { error } = await this.callLockRpc(
      'release_auto_generate_lock',
      {
        p_term_id: Number(termId),
        p_dept_id: Number(deptId),
        p_user_id: userId,
      },
      {
        p_term_id: Number(termId),
        p_user_id: userId,
      },
    );

    if (error) {
      this.logger.warn(
        `Failed to release auto-generate lock for term=${termId} dept=${deptId}: ${error.message}`,
      );
    }
  }

  private async markAutoGeneratePending(
    termId: string,
    deptId: string,
    userId: string,
  ): Promise<void> {
    const { error } = await this.callLockRpc(
      'mark_auto_generate_pending',
      {
        p_term_id: Number(termId),
        p_dept_id: Number(deptId),
        p_user_id: userId,
        p_ttl_seconds: 600,
      },
      {
        p_term_id: Number(termId),
        p_user_id: userId,
        p_ttl_seconds: 600,
      },
    );
    if (error) {
      this.logger.warn(
        `Failed to mark pending lock for term=${termId} dept=${deptId}: ${error.message}`,
      );
    }
  }

  /**
   * Mirror solver.py `compute_blocks` and its existing-load filter. Expected
   * counts come from buildSolverProblem(termId, deptId, ownAutoDraftIds), the
   * same exclusion view generation used, so a crafted or truncated candidate
   * cannot replace real drafts with a partial schedule.
   */
  private expectedCandidateBlockCounts(problem: any): Map<string, number> {
    const counts = new Map<string, number>();
    const countKey = (sectionId: string, subjectId: string, loadType: string) =>
      `${sectionId}:${subjectId}:${loadType}`;
    // solver.py registers one group per (section, subject, kind, sessionIndex).
    // Duplicate prospectus rows for the same subject collapse into that same
    // group, so deduplicate here instead of counting every prospectus row.
    const groupKey = (
      sectionId: string,
      subjectId: string,
      loadType: string,
      sessionIndex: number,
    ) => JSON.stringify([sectionId, subjectId, loadType, sessionIndex]);
    const groupKeys = new Set<string>();

    const subjectById = new Map<string, any>(
      (problem?.subjects ?? []).map((subject: any) => [
        String(subject.subjectId),
        subject,
      ]),
    );
    // solver.py uses prospectus_by_subject.setdefault: first row wins.
    const prospectusForSubject = new Map<string, any>();
    for (const entry of problem?.prospectus ?? []) {
      const subjectId = String(entry.subjectId);
      if (!prospectusForSubject.has(subjectId)) {
        prospectusForSubject.set(subjectId, entry);
      }
    }
    const existingByKey = new Map<string, number>();
    for (const row of problem?.existingSubjectLoadCounts ?? []) {
      existingByKey.set(
        countKey(
          String(row.sectionId),
          String(row.subjectId),
          String(row.loadType),
        ),
        Number(row.count ?? 0),
      );
    }

    const addSessions = (
      sectionId: string,
      subjectId: string,
      loadType: 'lecture' | 'laboratory',
      units: number,
      sessions: number,
    ) => {
      if (!(Number(units) > 0)) return;
      const alreadyLoaded = Math.max(
        0,
        Math.trunc(
          Number(
            existingByKey.get(countKey(sectionId, subjectId, loadType)) ?? 0,
          ),
        ),
      );
      const total = Math.max(0, Math.trunc(Number(sessions ?? 0)));
      for (
        let sessionIndex = alreadyLoaded;
        sessionIndex < total;
        sessionIndex++
      ) {
        groupKeys.add(groupKey(sectionId, subjectId, loadType, sessionIndex));
      }
    };

    for (const section of problem?.sections ?? []) {
      if (!section?.programId || section?.yearLevel == null) continue;
      const sectionId = String(section.sectionId);
      for (const entry of problem?.prospectus ?? []) {
        if (
          entry.programId !== section.programId ||
          entry.yearLevel !== section.yearLevel
        ) {
          continue;
        }
        const subjectId = String(entry.subjectId);
        const subject = subjectById.get(subjectId);
        if (!subject) continue;
        // First prospectus row per subject, as in the solver.
        const prospectus = prospectusForSubject.get(subjectId)!;
        addSessions(
          sectionId,
          subjectId,
          'lecture',
          subject.lectureUnits,
          prospectus.lecture_sessions_per_week ?? 1,
        );
        addSessions(
          sectionId,
          subjectId,
          'laboratory',
          subject.labUnits,
          prospectus.lab_sessions_per_week ?? 1,
        );
      }
    }

    for (const serialized of groupKeys) {
      const [sectionId, subjectId, loadType] = JSON.parse(serialized);
      const key = countKey(sectionId, subjectId, loadType);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return counts;
  }

  private actualCandidateBlockCounts(
    schedule: any[],
    unscheduled: any[],
  ): Map<string, number> {
    const counts = new Map<string, number>();
    const add = (sectionId: any, subjectId: any, loadType: string) => {
      const key = `${String(sectionId)}:${String(subjectId)}:${loadType}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };

    for (const block of schedule) {
      add(block?.sectionId, block?.subjectId, String(block?.loadType ?? ''));
    }
    for (const block of unscheduled) {
      const kind = String(block?.kind ?? '');
      add(
        block?.sectionId,
        block?.subjectId,
        kind === 'lab' ? 'laboratory' : kind,
      );
    }
    return counts;
  }

  private assertCandidateBlockCountsMatch(
    problem: any,
    schedule: any[],
    unscheduled: any[],
  ): void {
    const expected = this.expectedCandidateBlockCounts(problem);
    const actual = this.actualCandidateBlockCounts(schedule, unscheduled);
    for (const key of new Set([...expected.keys(), ...actual.keys()])) {
      if ((actual.get(key) ?? 0) !== (expected.get(key) ?? 0)) {
        throw new BadRequestException(
          'Candidate session counts do not match the prospectus.',
        );
      }
    }
  }

  async confirmAutoGenerateCandidate(
    termId: string,
    deptId: string,
    userId: string,
    payload: ConfirmCandidatePayload,
  ): Promise<{ success: boolean }> {
    const candidateId = String(payload?.candidate?.candidateId ?? '');
    this.logger.log(
      `Candidate confirm requested: term=${termId} dept=${deptId} by=${userId} candidate=${candidateId}`,
    );

    // Serialize the whole Accept with generation and other departments'
    // Accepts in this term. The lock is acquired inside the queued task, so
    // queue wait time does not consume the 300s lock TTL.
    return this.runSerially(termId, async () =>
      this.confirmCandidateCriticalSection(
        termId,
        deptId,
        userId,
        payload,
        candidateId,
      ),
    );
  }

  private async confirmCandidateCriticalSection(
    termId: string,
    deptId: string,
    userId: string,
    payload: ConfirmCandidatePayload,
    candidateId: string,
  ): Promise<{ success: boolean }> {
    const locked = await this.tryAcquireAutoGenerateLock(
      termId,
      deptId,
      userId,
      CONFIRM_LOCK_TTL_SECONDS,
    );
    if (!locked) {
      throw new ConflictException(
        'Another generation or confirmation is in progress.',
      );
    }

    let lockHeld = true;
    try {
      const db = this.supabase.getAdminClient();

      // Step 2: snapshot + fingerprint and stale-token check.
      const ownRows = await this.getOwnAutoDraftScheduleRows(termId, deptId);
      const ownUnscheduledRows = await this.getOwnAutoDraftUnscheduledRows(
        termId,
        deptId,
      );
      const ownAutoDraftIds = new Set(
        ownRows
          .map((r: any) => String(r.schedule_id ?? ''))
          .filter((id: string) => id.length > 0),
      );
      const ownDraftBlocks = ownRows.map((row: any) =>
        ownAutoDraftRowToCandidateBlock(row),
      );
      const ownUnscheduled = ownUnscheduledRows.map((row: any) => ({
        sectionId: String(row.section_id ?? ''),
        subjectId: String(row.subject_id ?? ''),
        kind: String(row.kind ?? ''),
        sessionIndex: Number(row.session_index ?? 0),
        sectionCode: row.section_code ?? null,
        subjectCode: row.subject_code ?? null,
      }));
      const fingerprint = candidateFingerprint(ownDraftBlocks, ownUnscheduled);

      const token = String(payload?.generationToken ?? '');
      const tokenParts = token.split('.');
      if (tokenParts.length !== 2) {
        throw new ConflictException(
          'The schedule changed since these options were generated. Regenerate before accepting.',
        );
      }
      let generatedAt: string;
      try {
        generatedAt = Buffer.from(tokenParts[0], 'base64url').toString('utf8');
      } catch {
        throw new ConflictException(
          'The schedule changed since these options were generated. Regenerate before accepting.',
        );
      }
      const hash = tokenParts[1];
      const tokenValid = verifyAutoGenerateToken(hash, {
        termId,
        deptId,
        userId,
        generatedAt,
        fingerprint,
      });
      if (!tokenValid) {
        throw new ConflictException(
          'The schedule changed since these options were generated. Regenerate before accepting.',
        );
      }

      const candidate = payload?.candidate as any;
      const schedule = Array.isArray(candidate?.schedule)
        ? candidate.schedule
        : [];
      const unscheduled = Array.isArray(candidate?.unscheduled)
        ? candidate.unscheduled
        : [];

      // Step 3: payload structure validation.
      for (const block of schedule) {
        const missing =
          !block?.sectionId ||
          !block?.subjectId ||
          !block?.facultyId ||
          !block?.roomId ||
          !block?.day ||
          !block?.startTime ||
          !block?.endTime ||
          (block?.loadType !== 'lecture' && block?.loadType !== 'laboratory');
        if (missing) {
          throw new BadRequestException('Invalid candidate block payload.');
        }
      }
      for (const u of unscheduled) {
        if (
          !u?.sectionId ||
          !u?.subjectId ||
          !u?.kind ||
          !Number.isInteger(u?.sessionIndex)
        ) {
          throw new BadRequestException('Invalid unscheduled payload.');
        }
      }

      // Step 4: reject any subject whose source_dept is non-empty.
      const subjectIds: string[] = Array.from(
        new Set([
          ...schedule.map((b: any) => String(b.subjectId)),
          ...unscheduled.map((u: any) => String(u.subjectId)),
        ]),
      );
      if (subjectIds.length > 0) {
        const { data: subjects, error: subErr } = await db
          .from('subject')
          .select('subject_id, source_dept')
          .in('subject_id', subjectIds);
        if (subErr) {
          throw new BadRequestException(
            `Failed to validate candidate subjects: ${subErr.message}`,
          );
        }
        const byId = new Map<string, any>(
          (subjects ?? []).map((s: any) => [String(s.subject_id), s]),
        );
        for (const sid of subjectIds) {
          const row = byId.get(sid);
          if (!row) {
            throw new BadRequestException(
              `Unknown subject in candidate: ${sid}`,
            );
          }
          const sourceDept = row.source_dept;
          if (sourceDept !== null && sourceDept !== undefined && String(sourceDept).trim() !== '') {
            throw new BadRequestException(
              `Subject ${sid} belongs to a source department and cannot be accepted.`,
            );
          }
        }
      }

      // Step 5: duplicates and overlaps within candidate.
      const seen = new Set<string>();
      const toMinutes = (t: string) => {
        const [h, m] = String(t).split(':').map(Number);
        return h * 60 + (m ?? 0);
      };
      const intervalsByScope = new Map<
        string,
        Array<{ start: number; end: number }>
      >();
      for (const b of schedule) {
        const sessionIndex = (b as any).sessionIndex;
        const hasSessionIndex =
          sessionIndex !== undefined &&
          sessionIndex !== null &&
          String(sessionIndex) !== '';
        const dupKey = hasSessionIndex
          ? `${b.sectionId}|${b.subjectId}|${b.loadType}|${Number(sessionIndex)}`
          : `${b.sectionId}|${b.subjectId}|${b.loadType}|${b.day}|${b.startTime}`;
        if (seen.has(dupKey)) {
          throw new BadRequestException('Duplicate candidate block detected.');
        }
        seen.add(dupKey);

        const start = toMinutes(b.startTime);
        const end = toMinutes(b.endTime);
        if (!(end > start)) {
          throw new BadRequestException('Invalid candidate block time range.');
        }
        const scopeKeys = [
          `section:${b.sectionId}:${b.day}`,
          `faculty:${b.facultyId}:${b.day}`,
          `room:${b.roomId}:${b.day}`,
        ];
        for (const scope of scopeKeys) {
          const list = intervalsByScope.get(scope) ?? [];
          for (const iv of list) {
            if (start < iv.end && end > iv.start) {
              throw new BadRequestException(
                'Overlapping candidate block detected.',
              );
            }
          }
          list.push({ start, end });
          intervalsByScope.set(scope, list);
        }
      }

      // Step 6: verify every (section, subject, loadType) session count
      // against the active-term prospectus/problem with own auto-drafts
      // excluded, before any snapshot/delete/insert.
      const problem = await this.buildSolverProblem(
        termId,
        deptId,
        ownAutoDraftIds,
      );
      const expectedDurations = this.expectedDurationsForProblem(problem);
      this.assertCandidateBlockCountsMatch(problem, schedule, unscheduled);

      // Step 7: recompute counts and warnings; ignore client values.
      const placedCount = schedule.length;
      const unscheduledCount = unscheduled.length;

      // Step 8: revalidate against live data.
      const validationCache = createRuleContextCache();
      const validation = await this.validateGeneratedSchedule(
        termId,
        deptId,
        schedule.map((b: any) => ({
          sectionId: String(b.sectionId),
          sectionCode: String(b.sectionCode ?? b.section ?? ''),
          subjectId: String(b.subjectId),
          facultyId: String(b.facultyId),
          roomId: String(b.roomId),
          day: String(b.day),
          startTime: String(b.startTime),
          endTime: String(b.endTime),
          loadType: b.loadType,
        })),
        ownAutoDraftIds,
        expectedDurations,
        validationCache,
      );
      const recomputedWarnings = [...validation.softWarnings];
      this.logger.log(
        `Candidate ${candidateId} recomputed: placed=${placedCount} unscheduled=${unscheduledCount} warnings=${recomputedWarnings.length}`,
      );
      if (validation.hardFailures.length > 0) {
        throw new ConflictException({
          message: 'Candidate failed validation against current schedule state.',
          failures: validation.hardFailures,
        });
      }

      // Step 9: compensating write protocol.
      const { data: snapshotRows, error: snapErr } = await db
        .from('schedule')
        .select('*')
        .eq('term_id', termId)
        .eq('dept_id', deptId)
        .eq('status', 'draft')
        .like('remarks', 'Auto-generated by solver%');
      if (snapErr) {
        throw new BadRequestException(
          `Failed to snapshot own auto-drafts: ${snapErr.message}`,
        );
      }
      const snapshot = (snapshotRows ?? []).map((r: any) => {
        const { schedule_id, ...rest } = r;
        return rest;
      });

      const candidateMarker = `Auto-generated by solver (candidate ${candidateId || 'unknown'})`;

      const { error: clearErr } = await db
        .from('schedule')
        .delete()
        .eq('term_id', termId)
        .eq('dept_id', deptId)
        .eq('status', 'draft')
        .like('remarks', 'Auto-generated by solver%');
      if (clearErr) {
        throw new BadRequestException(
          `Failed to clear own auto-drafts: ${clearErr.message}`,
        );
      }

      if (schedule.length > 0) {
        const insertRows = schedule.map((b: any) => ({
          term_id: termId,
          subject_id: b.subjectId,
          faculty_id: b.facultyId,
          room_id: b.roomId,
          timeslot_id: null,
          section: b.sectionCode ?? b.section ?? null,
          section_id: b.sectionId,
          dept_id: deptId,
          load_type: b.loadType,
          day_of_week: b.day,
          start_time:
            String(b.startTime).length === 5 ? `${b.startTime}:00` : b.startTime,
          end_time:
            String(b.endTime).length === 5 ? `${b.endTime}:00` : b.endTime,
          status: 'draft',
          remarks: candidateMarker,
        }));

        const { error: insertErr } = await db.from('schedule').insert(insertRows);
        if (insertErr) {
          this.logger.error(
            `Candidate insert failed for term=${termId} dept=${deptId} candidate=${candidateId}: ${insertErr.message}`,
          );
          // Delete partial rows with marker, then restore snapshot.
          const { error: cleanupErr } = await db
            .from('schedule')
            .delete()
            .eq('term_id', termId)
            .eq('dept_id', deptId)
            .eq('status', 'draft')
            .eq('remarks', candidateMarker);
          if (cleanupErr) {
            this.logger.error(
              `CRITICAL: Failed to clean partial candidate rows for term=${termId} dept=${deptId} candidate=${candidateId}: ${cleanupErr.message}`,
            );
            throw new ConflictException(
              'Candidate insert failed and partial-row cleanup failed. Manual recovery may be required.',
            );
          }

          if (snapshot.length > 0) {
            const { error: restoreErr } = await db
              .from('schedule')
              .insert(snapshot);
            if (restoreErr) {
              this.logger.error(
                `CRITICAL: Failed to restore own auto-draft snapshot for term=${termId} dept=${deptId} candidate=${candidateId}: ${restoreErr.message}`,
              );
              throw new ConflictException(
                'Candidate insert failed and snapshot restore failed. Manual recovery may be required.',
              );
            }
          }

          throw new ConflictException(
            `Failed to insert selected candidate: ${insertErr.message}`,
          );
        }
      }

      this.logger.log(
        `Candidate confirmed: term=${termId} dept=${deptId} candidate=${candidateId} placed=${placedCount} unscheduled=${unscheduledCount}`,
      );

      return { success: true };
    } finally {
      if (lockHeld) {
        try {
          await this.releaseAutoGenerateLock(termId, deptId, userId);
        } catch (releaseErr) {
          this.logger.warn(
            `Failed to release confirm lock for term=${termId} dept=${deptId} candidate=${candidateId}: ${(releaseErr as Error).message}`,
          );
        } finally {
          lockHeld = false;
        }
      }
    }
  }

  async confirmAutoGenerate(
    termId: string,
    deptId: string,
    userId: string,
  ): Promise<void> {
    await this.releaseAutoGenerateLock(termId, deptId, userId);
    this.logger.log(
      `Auto-generate confirmed for term=${termId} dept=${deptId}`,
    );
  }

  async discardAutoGenerate(
    termId: string,
    deptId: string,
    userId: string,
  ): Promise<{ deleted: number }> {
    const result = await this.clearAutoDrafts(termId, deptId);
    await this.releaseAutoGenerateLock(termId, deptId, userId);
    this.logger.log(
      `Auto-generate discarded for term=${termId} dept=${deptId} (${result.deleted} rows deleted)`,
    );
    return result;
  }

  async abandonAutoGenerate(
    termId: string,
    deptId: string,
    userId: string,
  ): Promise<void> {
    await this.releaseAutoGenerateLock(termId, deptId, userId);
    this.logger.log(
      `Auto-generate abandoned for term=${termId} dept=${deptId} by=${userId}`,
    );
  }

  async getAutoGenerateLock(
    termId: string,
    deptId: string,
    userId: string,
  ): Promise<{
    heldByUser: boolean;
    state: 'running' | 'pending_confirm';
    expiresAt: string;
  } | null> {
    const { data, error } = await this.callLockRpc<any[]>(
      'get_auto_generate_lock',
      {
        p_term_id: Number(termId),
        p_dept_id: Number(deptId),
      },
      {
        p_term_id: Number(termId),
      },
    );

    if (error) {
      this.logger.warn(
        `Failed to get auto-generate lock for term=${termId} dept=${deptId}: ${error.message}`,
      );
      return null;
    }

    if (!data || data.length === 0) return null;

    const row = data[0];
    return {
      heldByUser: String(row.held_by) === String(userId),
      state: row.state as 'running' | 'pending_confirm',
      expiresAt: row.expires_at,
    };
  }

  private timeToMinutes(t: string): number {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  }
}