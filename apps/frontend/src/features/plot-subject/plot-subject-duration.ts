import { minutesToTime, timeToMinutes } from '../timetable/utils/time.util.ts';
import type { SubjectOption } from './plot-subject-options.ts';

/** Mirrors the prospectus DTO constraints and backend duration resolver. */
const MINUTE_STEP = 30;
const LECTURE_MIN_MINUTES = 30;
const LECTURE_MAX_MINUTES = 240;
const LAB_MIN_MINUTES = 60;
const LAB_MAX_MINUTES = 300;
export const DEFAULT_LECTURE_MINUTES = 60;
export const DEFAULT_LAB_MINUTES = 180;

export interface PlotDurationFallback {
  lectureMinutes: number;
  labMinutes: number;
}

export const DEFAULT_PLOT_DURATION_FALLBACK: PlotDurationFallback = {
  lectureMinutes: DEFAULT_LECTURE_MINUTES,
  labMinutes: DEFAULT_LAB_MINUTES,
};

export type PlotDurationLoadType = 'lecture' | 'laboratory' | 'other';

type DurationSubject = Pick<
  SubjectOption,
  'lectureMinutesPerSession' | 'labMinutesPerSession'
>;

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

/**
 * Resolves the meeting length a newly plotted block should use. Invalid legacy
 * values fall back to configured scheduling defaults (same acceptance rule as
 * the backend), so the seeded end time is a duration the rule engine accepts.
 */
export function resolveProspectusMinutes(
  subject: DurationSubject | null | undefined,
  loadType: PlotDurationLoadType | string | null | undefined,
  fallback: PlotDurationFallback = DEFAULT_PLOT_DURATION_FALLBACK,
): number | undefined {
  if (!subject) return undefined;

  const lectureFallback = safeFallback(
    fallback.lectureMinutes,
    DEFAULT_LECTURE_MINUTES,
    LECTURE_MIN_MINUTES,
    LECTURE_MAX_MINUTES,
  );
  const labFallback = safeFallback(
    fallback.labMinutes,
    DEFAULT_LAB_MINUTES,
    LAB_MIN_MINUTES,
    LAB_MAX_MINUTES,
  );

  const normalized = String(loadType ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'lecture') {
    const minutes = subject.lectureMinutesPerSession;
    return isAcceptedMinutes(minutes, LECTURE_MIN_MINUTES, LECTURE_MAX_MINUTES)
      ? minutes
      : lectureFallback;
  }
  if (normalized === 'lab' || normalized === 'laboratory') {
    const minutes = subject.labMinutesPerSession;
    return isAcceptedMinutes(minutes, LAB_MIN_MINUTES, LAB_MAX_MINUTES)
      ? minutes
      : labFallback;
  }
  return undefined;
}

/** Minutes between two grid times, or undefined when the pair is unusable. */
export function meetingMinutes(
  startTime: string,
  endTime: string,
): number | undefined {
  const minutes = timeToMinutes(endTime) - timeToMinutes(startTime);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : undefined;
}

/** True only when a start/end pair exactly matches the resolved duration. */
export function isDurationMatch(
  startTime: string,
  endTime: string,
  minutes: number | null | undefined,
): boolean {
  return minutes != null && meetingMinutes(startTime, endTime) === minutes;
}

/** Compact label for helper text, e.g. 90 → "1h 30m". */
export function formatMeetingMinutes(
  minutes: number | null | undefined,
): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** Seeds an end time on the grid, or keeps the caller's fallback when off-grid. */
export function resolvePlotEndTime(
  startTime: string,
  minutes: number | null | undefined,
  fallbackEndTime: string,
  timeOptions: readonly string[],
): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return fallbackEndTime;
  }
  const endTime = minutesToTime(timeToMinutes(startTime) + minutes);
  return timeOptions.includes(endTime) ? endTime : fallbackEndTime;
}
