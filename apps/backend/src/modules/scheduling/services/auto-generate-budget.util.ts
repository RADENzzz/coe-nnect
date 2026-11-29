/** Per-request solver HTTP timeout for candidate generation. */
export const CANDIDATE_SOLVER_TIMEOUT_MS = 200_000;

/** Confirm locks must outlive a long revalidation and apply sequence. */
export const CONFIRM_LOCK_TTL_SECONDS = 300;

/** Validation budget grows with candidate count, capped at 90 seconds. */
export function candidateValidationBudgetMs(candidateCount: number): number {
  return Math.min(90_000, 36_000 + 12_000 * candidateCount);
}
