/** The four prospectus meeting-pattern fields, editable in the focused window. */
export interface MeetingPatternDraft {
  lectureSessionsPerWeek: number | null | undefined;
  lectureMinutesPerSession: number | null | undefined;
  labSessionsPerWeek: number | null | undefined;
  labMinutesPerSession: number | null | undefined;
}

/** Exactly the fields sent to `PATCH /v1/prospectus/:id`. */
export interface MeetingPatternPatch {
  lectureSessionsPerWeek: number;
  lectureMinutesPerSession: number;
  labSessionsPerWeek: number;
  labMinutesPerSession: number;
}

/** Duration chips offered for both lecture and laboratory sessions. */
export const DURATION_PRESETS_MINUTES = [60, 90, 120, 150, 180] as const;

export const MEETING_PATTERN_LIMITS = {
  lecture: { sessions: { min: 1, max: 5 }, minutes: { min: 30, max: 240 } },
  lab: { sessions: { min: 1, max: 3 }, minutes: { min: 60, max: 300 } },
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

function inRange(value: number | null | undefined, min: number, max: number): boolean {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max;
}

function isThirtyMinuteIncrement(value: number | null | undefined): boolean {
  const number = Number(value);
  return Number.isFinite(number) && number % 30 === 0;
}

/** Report every invalid meeting-pattern value at once, in form order. */
export function validateMeetingPattern(draft: MeetingPatternDraft): string[] {
  const errors: string[] = [];

  if (!inRange(draft.lectureSessionsPerWeek, MEETING_PATTERN_LIMITS.lecture.sessions.min, MEETING_PATTERN_LIMITS.lecture.sessions.max)) {
    errors.push('Lecture sessions must be between 1 and 5.');
  }
  if (!inRange(draft.lectureMinutesPerSession, MEETING_PATTERN_LIMITS.lecture.minutes.min, MEETING_PATTERN_LIMITS.lecture.minutes.max)) {
    errors.push('Lecture minutes must be between 30 and 240.');
  } else if (!isThirtyMinuteIncrement(draft.lectureMinutesPerSession)) {
    errors.push('Lecture minutes must be in 30-minute increments.');
  }

  if (!inRange(draft.labSessionsPerWeek, MEETING_PATTERN_LIMITS.lab.sessions.min, MEETING_PATTERN_LIMITS.lab.sessions.max)) {
    errors.push('Lab sessions must be between 1 and 3.');
  }
  if (!inRange(draft.labMinutesPerSession, MEETING_PATTERN_LIMITS.lab.minutes.min, MEETING_PATTERN_LIMITS.lab.minutes.max)) {
    errors.push('Lab minutes must be between 60 and 300.');
  } else if (!isThirtyMinuteIncrement(draft.labMinutesPerSession)) {
    errors.push('Lab minutes must be in 30-minute increments.');
  }

  return errors;
}

/** Narrow the draft to the four persisted fields, filling unset defaults. */
export function buildMeetingPatternPatch(
  draft: MeetingPatternDraft,
): MeetingPatternPatch {
  return {
    lectureSessionsPerWeek: draft.lectureSessionsPerWeek ?? DEFAULT_LECTURE_SESSIONS,
    lectureMinutesPerSession: draft.lectureMinutesPerSession ?? DEFAULT_LECTURE_MINUTES,
    labSessionsPerWeek: draft.labSessionsPerWeek ?? DEFAULT_LAB_SESSIONS,
    labMinutesPerSession: draft.labMinutesPerSession ?? DEFAULT_LAB_MINUTES,
  };
}
