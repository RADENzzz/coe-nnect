import { SESSION_LIMITS } from './sessions-per-week.ts';

/** The four prospectus meeting-pattern fields, editable in the focused window. */
export interface MeetingPatternDraft {
  lectureSessionsPerWeek: number | null | undefined;
  lectureMinutesPerSession: number | null | undefined;
  labSessionsPerWeek: number | null | undefined;
  labMinutesPerSession: number | null | undefined;
}

/** Exactly the fields sent to `PATCH /v1/prospectus/:id`. */
export interface MeetingPatternPatch {
  lectureSessionsPerWeek?: number;
  lectureMinutesPerSession?: number;
  labSessionsPerWeek?: number;
  labMinutesPerSession?: number;
}

/** Duration chips offered for both lecture and laboratory sessions. */
export const DURATION_PRESETS_MINUTES = [60, 90, 120, 150, 180] as const;

export const MEETING_PATTERN_LIMITS = {
  lecture: {
    sessions: SESSION_LIMITS.lecture,
    minutes: { min: 30, max: 240 },
  },
  lab: {
    sessions: SESSION_LIMITS.lab,
    minutes: { min: 60, max: 300 },
  },
} as const;

const DEFAULT_LECTURE_SESSIONS = 1;
const DEFAULT_LECTURE_MINUTES = 60;
const DEFAULT_LAB_SESSIONS = 1;
const DEFAULT_LAB_MINUTES = 180;

export interface MeetingPatternVisibility {
  lecture: boolean;
  lab: boolean;
}

/**
 * Reset counterpart fields whose controls are not rendered. Stored zeros are
 * meaningful elsewhere, but here they would fail hidden validation and make
 * Save permanently unavailable with no visible explanation.
 */
export function normalizeMeetingPatternDraft(
  draft: MeetingPatternDraft,
  visible: MeetingPatternVisibility,
): MeetingPatternDraft {
  return {
    lectureSessionsPerWeek: visible.lecture
      ? draft.lectureSessionsPerWeek ?? DEFAULT_LECTURE_SESSIONS
      : DEFAULT_LECTURE_SESSIONS,
    lectureMinutesPerSession: visible.lecture
      ? draft.lectureMinutesPerSession ?? DEFAULT_LECTURE_MINUTES
      : DEFAULT_LECTURE_MINUTES,
    labSessionsPerWeek: visible.lab
      ? draft.labSessionsPerWeek ?? DEFAULT_LAB_SESSIONS
      : DEFAULT_LAB_SESSIONS,
    labMinutesPerSession: visible.lab
      ? draft.labMinutesPerSession ?? DEFAULT_LAB_MINUTES
      : DEFAULT_LAB_MINUTES,
  };
}

function toNumber(value: number | null | undefined): number {
  return Number(value);
}

function inRange(
  value: number | null | undefined,
  min: number,
  max: number,
): boolean {
  const number = toNumber(value);
  return Number.isFinite(number) && number >= min && number <= max;
}

function isIntegerValue(value: number | null | undefined): boolean {
  const number = toNumber(value);
  return Number.isFinite(number) && Number.isInteger(number);
}

function isThirtyMinuteIncrement(value: number | null | undefined): boolean {
  const number = toNumber(value);
  return Number.isFinite(number) && number % 30 === 0;
}

export function minuteOptions(min: number, max: number): number[] {
  const options: number[] = [];
  for (let minutes = min; minutes <= max; minutes += 30) options.push(minutes);
  return options;
}

/** Render a duration in hours and minutes while keeping the exact total. */
export function formatDurationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const parts = [
    hours > 0 ? `${hours}h` : '',
    remainder > 0 ? `${remainder}m` : '',
  ].filter(Boolean);
  return `${parts.join(' ')} (${minutes} min)`;
}

/** Report every invalid meeting-pattern value at once, in form order. */
export function validateMeetingPattern(draft: MeetingPatternDraft): string[] {
  const errors: string[] = [];

  if (
    !inRange(
      draft.lectureSessionsPerWeek,
      MEETING_PATTERN_LIMITS.lecture.sessions.min,
      MEETING_PATTERN_LIMITS.lecture.sessions.max,
    ) ||
    !isIntegerValue(draft.lectureSessionsPerWeek)
  ) {
    errors.push('Lecture sessions must be between 1 and 5.');
  }
  if (
    !inRange(
      draft.lectureMinutesPerSession,
      MEETING_PATTERN_LIMITS.lecture.minutes.min,
      MEETING_PATTERN_LIMITS.lecture.minutes.max,
    )
  ) {
    errors.push('Lecture minutes must be between 30 and 240.');
  } else if (!isThirtyMinuteIncrement(draft.lectureMinutesPerSession)) {
    errors.push('Lecture minutes must be in 30-minute increments.');
  }

  if (
    !inRange(
      draft.labSessionsPerWeek,
      MEETING_PATTERN_LIMITS.lab.sessions.min,
      MEETING_PATTERN_LIMITS.lab.sessions.max,
    ) ||
    !isIntegerValue(draft.labSessionsPerWeek)
  ) {
    errors.push('Lab sessions must be between 1 and 3.');
  }
  if (
    !inRange(
      draft.labMinutesPerSession,
      MEETING_PATTERN_LIMITS.lab.minutes.min,
      MEETING_PATTERN_LIMITS.lab.minutes.max,
    )
  ) {
    errors.push('Lab minutes must be between 60 and 300.');
  } else if (!isThirtyMinuteIncrement(draft.labMinutesPerSession)) {
    errors.push('Lab minutes must be in 30-minute increments.');
  }

  return errors;
}

function resolvedPatchValue(
  value: number | null | undefined,
  fallback: number,
): number {
  return value ?? fallback;
}

/** Narrow the draft to changed meeting-pattern fields, filling unset defaults. */
export function buildMeetingPatternPatch(
  draft: MeetingPatternDraft,
  original: Partial<MeetingPatternDraft> = {},
): MeetingPatternPatch {
  const patch: MeetingPatternPatch = {};

  const nextLectureSessions = resolvedPatchValue(
    draft.lectureSessionsPerWeek,
    DEFAULT_LECTURE_SESSIONS,
  );
  if (nextLectureSessions !== original.lectureSessionsPerWeek) {
    patch.lectureSessionsPerWeek = nextLectureSessions;
  }

  const nextLectureMinutes = resolvedPatchValue(
    draft.lectureMinutesPerSession,
    DEFAULT_LECTURE_MINUTES,
  );
  if (nextLectureMinutes !== original.lectureMinutesPerSession) {
    patch.lectureMinutesPerSession = nextLectureMinutes;
  }

  const nextLabSessions = resolvedPatchValue(
    draft.labSessionsPerWeek,
    DEFAULT_LAB_SESSIONS,
  );
  if (nextLabSessions !== original.labSessionsPerWeek) {
    patch.labSessionsPerWeek = nextLabSessions;
  }

  const nextLabMinutes = resolvedPatchValue(
    draft.labMinutesPerSession,
    DEFAULT_LAB_MINUTES,
  );
  if (nextLabMinutes !== original.labMinutesPerSession) {
    patch.labMinutesPerSession = nextLabMinutes;
  }

  return patch;
}
