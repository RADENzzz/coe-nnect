/**
 * Pure helpers for resolving prospectus meeting minutes.
 *
 * Values are accepted only when they match the prospectus DTO constraints:
 * lecture 30–240 minutes, lab 60–300 minutes, both in 30-minute steps.
 */

const MINUTE_STEP = 30;
const LECTURE_MIN_MINUTES = 30;
const LECTURE_MAX_MINUTES = 240;
const LAB_MIN_MINUTES = 60;
const LAB_MAX_MINUTES = 300;
const DEFAULT_LECTURE_MINUTES = 60;
const DEFAULT_LAB_MINUTES = 180;

export interface DurationFallback {
  lectureMinutes: number;
  labMinutes: number;
}

export interface DurationRow {
  prospectusId?: string | number | null;
  subjectId?: string | number | null;
  programId?: string | number | null;
  yearLevel?: number | string | null;
  semester?: string | null;
  lectureMinutesPerSession?: number | null;
  labMinutesPerSession?: number | null;
  /** Solver/Supabase rows use snake_case minute columns. */
  lecture_minutes_per_session?: number | null;
  lab_minutes_per_session?: number | null;
  [key: string]: unknown;
}

export interface DurationContext {
  subjectId?: string | number | null;
  programId?: string | number | null;
  yearLevel?: number | string | null;
  semester?: string | null;
}

function isAcceptedMinutes(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value % MINUTE_STEP === 0 &&
    value >= min &&
    value <= max
  );
}

function safeFallback(
  value: unknown,
  defaultMinutes: number,
  min: number,
  max: number,
): number {
  return isAcceptedMinutes(value, min, max) ? value : defaultMinutes;
}

function rowMinutes(
  row: DurationRow | null | undefined,
  camelKey: 'lectureMinutesPerSession' | 'labMinutesPerSession',
  snakeKey: 'lecture_minutes_per_session' | 'lab_minutes_per_session',
): unknown {
  if (!row) return undefined;
  return row[camelKey] ?? row[snakeKey];
}

export function resolveLectureMinutes(
  row: DurationRow | null | undefined,
  fallback: DurationFallback,
): number {
  const minutes = rowMinutes(
    row,
    'lectureMinutesPerSession',
    'lecture_minutes_per_session',
  );
  if (isAcceptedMinutes(minutes, LECTURE_MIN_MINUTES, LECTURE_MAX_MINUTES)) {
    return minutes;
  }
  return safeFallback(
    fallback?.lectureMinutes,
    DEFAULT_LECTURE_MINUTES,
    LECTURE_MIN_MINUTES,
    LECTURE_MAX_MINUTES,
  );
}

export function resolveLabMinutes(
  row: DurationRow | null | undefined,
  fallback: DurationFallback,
): number {
  const minutes = rowMinutes(
    row,
    'labMinutesPerSession',
    'lab_minutes_per_session',
  );
  if (isAcceptedMinutes(minutes, LAB_MIN_MINUTES, LAB_MAX_MINUTES)) {
    return minutes;
  }
  return safeFallback(
    fallback?.labMinutes,
    DEFAULT_LAB_MINUTES,
    LAB_MIN_MINUTES,
    LAB_MAX_MINUTES,
  );
}

function hasValue(value: unknown): boolean {
  return value != null && String(value).trim() !== '';
}

function sameValue(left: unknown, right: unknown): boolean {
  if (!hasValue(left) || !hasValue(right)) return false;
  return String(left).trim() === String(right).trim();
}

function compareText(left: unknown, right: unknown): number {
  const a = String(left ?? '');
  const b = String(right ?? '');
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareYearLevel(left: unknown, right: unknown): number {
  if (hasValue(left) && hasValue(right)) {
    const a = Number(left);
    const b = Number(right);
    if (Number.isFinite(a) && Number.isFinite(b)) return a - b;
  }
  return compareText(left, right);
}

function compareDurationRows(a: DurationRow, b: DurationRow): number {
  return (
    compareText(a.programId, b.programId) ||
    compareYearLevel(a.yearLevel, b.yearLevel) ||
    compareText(a.semester, b.semester) ||
    compareText(a.prospectusId, b.prospectusId)
  );
}

export function selectDurationRow(
  rows: readonly DurationRow[] | null | undefined,
  context: DurationContext,
): DurationRow | undefined {
  if (!context || !hasValue(context.subjectId)) return undefined;

  const candidates = (rows ?? []).filter((row) =>
    sameValue(row?.subjectId, context.subjectId),
  );
  if (candidates.length === 0) return undefined;

  const exact = candidates.find(
    (row) =>
      (!hasValue(context.programId) ||
        sameValue(row.programId, context.programId)) &&
      (!hasValue(context.yearLevel) ||
        sameValue(row.yearLevel, context.yearLevel)) &&
      (!hasValue(context.semester) ||
        sameValue(row.semester, context.semester)),
  );
  if (exact) return exact;

  return [...candidates].sort(compareDurationRows)[0];
}

function normalizeLoadType(
  loadType: string | number | null | undefined,
): string {
  const normalized = String(loadType ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'lab' || normalized === 'laboratory') return 'laboratory';
  return 'lecture';
}

export function expectedDurationKey(
  subjectId: string | number | null | undefined,
  loadType: string | number | null | undefined,
): string {
  return `${String(subjectId ?? '').trim()}:${normalizeLoadType(loadType)}`;
}

export function buildExpectedDurationMap(
  rows: readonly DurationRow[] | null | undefined,
  fallback: DurationFallback,
): Map<string, number> {
  const map = new Map<string, number>();
  const rowsBySubject = new Map<string, DurationRow[]>();

  for (const row of rows ?? []) {
    const subjectId = String(row?.subjectId ?? '').trim();
    if (!subjectId) continue;
    const existing = rowsBySubject.get(subjectId);
    if (existing) existing.push(row);
    else rowsBySubject.set(subjectId, [row]);
  }

  for (const [subjectId, candidates] of rowsBySubject) {
    const selected =
      candidates.length === 1
        ? candidates[0]
        : [...candidates].sort(compareDurationRows)[0];

    map.set(
      expectedDurationKey(subjectId, 'lecture'),
      resolveLectureMinutes(selected, fallback),
    );
    map.set(
      expectedDurationKey(subjectId, 'laboratory'),
      resolveLabMinutes(selected, fallback),
    );
  }

  return map;
}
