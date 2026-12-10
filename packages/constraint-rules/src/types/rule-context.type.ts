/**
 * The complete set of data a rule needs to make its decision.
 * The backend scheduling service is responsible for populating this
 * before calling the engine — rules never touch the database.
 *
 * Shapes here are intentionally loose (plain objects, not ORM entities)
 * so this package stays free of TypeORM / Supabase coupling.
 */

export interface SubjectContext {
  subjectId: string;
  subjectCode: string;
  title: string;
  totalUnits: number;
  lectureUnits: number;
  labUnits: number;
  requiredRoomType: string | null;
  deptId: string;
  isElective: boolean;
}

export interface SectionContext {
  sectionCode: string | null;
  studentCount?: number;
}

export interface FacultyContext {
  facultyId: string;
  firstName: string;
  lastName: string;
  deptId: string | null;
  classification: 'regular' | 'part_time' | 'visiting_lecturer' | 'other';
  /** Designation release time in hours, if any (e.g. Dept Head = 3). */
  releaseHours?: number;
  /** Required weekly teaching hours after release. Defaults to 18. */
  requiredHours?: number;
  /** Subject IDs this faculty is qualified to teach. */
  qualifiedSubjectIds?: string[];
    /**
   * Total contact hours already assigned to this faculty in the term
   * (lecture_units × 1 + lab_units × 3, summed across all schedule rows).
   * Populated by RuleContextBuilder; optional in tests.
   */
  assignedHours?: number; 
    /**
   * Total units already assigned to this faculty in the term
   * (lecture_units + lab_units, summed across all schedule rows).
   */
  assignedUnits?: number;
  preferences?: FacultyPreferenceContext[];
    /**
   * Unavailability windows declared for this faculty member.
   * Loaded by RuleContextBuilder for the current term OR term-agnostic.
   * Consumed by rule H-14.
   */
  unavailability?: FacultyUnavailabilityContext[];
}

export interface RoomContext {
  roomId: string;
  roomNumber: string;
  building: string;
  roomType: string;
  capacity: number | null;
  deptId: string | null; // null => shared across all departments
  equipmentTags?: string[];
}

export interface ApprovedFacultyRequestContext {
  facultyId: string;
  subjectId: string;
  termId: string;
  requestId: string;
}


export interface TimeSlotContext {
  dayOfWeek: string;
  startTime: string; // 'HH:MM' or 'HH:MM:SS'
  endTime: string;
}

/**
 * A schedule row already in the DB. Used for overlap and
 * consecutive-block checks.
 */
export interface ScheduleEntryContext {
  scheduleId: string;
  termId: string;
  subjectId: string;
  isElective: boolean;
  facultyId: string | null;
  roomId: string | null;
  /**
   * External room name (2026-10-15).
   *
   * When set, this row's room is not in the internal `room` table —
   * e.g. another college's room for a minor subject, or a temporary
   * space during renovations. H-2 (Room Overlap) must not match this
   * row against a candidate; H-3 (Section Overlap) still applies.
   */
  externalRoomName?: string | null;
  section: string | null;
  loadType: 'lecture' | 'laboratory' | 'other' | null;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
}

/**
 * One minor-subject block imported from another college.
 * Treated as an unmovable obstacle.
 */
export interface MinorBlockContext {
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  subjectCode?: string;
  sourceDept?: string;
}

/**
 * An IDP commitment (non-class time) that blocks the faculty.
 */
export interface FacultyCommitmentContext {
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  title?: string;
}

/**
 * All tunable knobs, sourced from `scheduling_setting`.
 * Rules must read everything from here rather than hard-coding numbers.
 */
export interface SchedulingConfig {
  operatingHoursStart: string; // '07:00'
  operatingHoursEnd: string;   // '19:00'
  maxConsecutiveHours: number; // e.g. 3 (=> 2 blocks max)
  minBreakMinutes: number;     // e.g. 30
  lunchStart: string;          // '12:00'
  lunchEnd: string;            // '13:00'
  lunchBreakMinutes: number;   // 60
  lunchBreakOverlapMinutes: number; // 30
  visitingLecturerMaxHours: number; // 24
  defaultRequiredHours: number;     // 18
  releaseHoursGranularity: number;  // 3
  labSplitHours: number;            // 3
  lectureBlockMinutes: number;
  daytimePriorityEndHour: string;   // '17:30'
}

/**
 * A pair of subjects that should not have overlapping schedules.
 */
export interface SubjectRestrictionContext {
  subjectIdA: string;
  subjectIdB: string;
  warningMessage?: string;
}

export interface FacultyPreferenceContext {
  preferredDay: string;      // 'Monday' | 'Tuesday' | ...
  preferredStartTime: string; // 'HH:MM'
  preferredEndTime: string;   // 'HH:MM'
}

/**
 * A single declared unavailability window for a faculty member.
 * Full day name matches the DB enum ('Monday'..'Sunday').
 *
 * Time strings are 'HH:MM' or 'HH:MM:SS' — the `toMinutes` util
 * handles both.
 */
export interface FacultyUnavailabilityContext {
  unavailabilityId: string;
  facultyId: string;
  /** NULL means the block applies to all terms. */
  termId: string | null;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  reason: string | null;
}

/**
 * The full context handed to every rule.
 * `excludeScheduleId` lets edit operations ignore the row being edited.
 */
export interface RuleContext {
  termId: string;
  /** Department receiving the schedule; falls back to subject owner when absent. */
  scheduleDeptId?: string | null;
  subject: SubjectContext;
  section: SectionContext;
  faculty: FacultyContext | null;
  room: RoomContext | null;
  /**
   * External room name for the CANDIDATE being validated (2026-10-15).
   *
   * When set, the row has no internal `room` object — room rules
   * (R-1, R-3, R-4, S-5, S-6, S-8, S-10) and H-2 (Room Overlap)
   * must early-return 'pass'. H-3 (Section Overlap) still applies.
   *
   * Populated by RuleContextBuilder from the plot/validate payload.
   */
  externalRoomName?: string | null;
  timeSlot: TimeSlotContext;
  /** The session type being plotted. Gates lab-only rules. */
  loadType: 'lecture' | 'laboratory' | 'other' | null;
  existingSchedule: ScheduleEntryContext[];
  facultyCommitments: FacultyCommitmentContext[];
  minorBlocks: MinorBlockContext[];
  subjectRestrictions: SubjectRestrictionContext[];
  approvedFacultyRequests: ApprovedFacultyRequestContext[];
  config: SchedulingConfig;
  excludeScheduleId?: string;
  facultyUnavailability?: FacultyUnavailabilityContext[];
}