import { timeToMinutes } from './time.util.ts';

export const DEFAULT_TIMETABLE_REQUIRED_HOURS = 18;
export const TIMETABLE_FULL_BAND_HOURS = 2;

export interface WorkloadFacultyInput {
  facultyId: string;
  firstName: string;
  lastName: string;
  deptId: string | null;
  designationId?: string | null;
  requiredHours?: number | null;
}

export interface WorkloadScheduleInput {
  facultyId?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  timeSlot?: {
    startTime?: string | null;
    endTime?: string | null;
  } | null;
}

export interface WorkloadDesignationInput {
  designationId: string;
  releaseHours?: number | null;
}

export type TimetableWorkloadStatus = 'overload' | 'full' | 'under' | 'idle';

export interface TimetableWorkloadCounts {
  over: number;
  under: number;
  onTrack: number;
  noLoad: number;
  total: number;
}

export interface TimetableWorkloadRow {
  facultyId: string;
  firstName: string;
  lastName: string;
  deptId: string | null;
  assignedHours: number;
  requiredHours: number;
  status: TimetableWorkloadStatus;
}

export interface TimetableWorkloadSummary extends TimetableWorkloadCounts {
  rows: TimetableWorkloadRow[];
  needsReview: TimetableWorkloadRow[];
}

function scheduleHours(schedule: WorkloadScheduleInput): number {
  const start = schedule.startTime ?? schedule.timeSlot?.startTime ?? null;
  const end = schedule.endTime ?? schedule.timeSlot?.endTime ?? null;
  if (!start || !end) return 0;
  const startMinutes = timeToMinutes(start.slice(0, 5));
  const endMinutes = timeToMinutes(end.slice(0, 5));
  return Math.max(0, (endMinutes - startMinutes) / 60);
}

function classify(
  assigned: number,
  required: number,
): TimetableWorkloadStatus {
  if (assigned === 0) return 'idle';
  if (assigned > required + TIMETABLE_FULL_BAND_HOURS) return 'overload';
  if (Math.abs(assigned - required) <= TIMETABLE_FULL_BAND_HOURS) return 'full';
  return 'under';
}

export function summarizeTimetableWorkload(
  faculty: WorkloadFacultyInput[],
  schedules: WorkloadScheduleInput[],
  designations: WorkloadDesignationInput[],
): TimetableWorkloadSummary {
  const releaseById = new Map<string, number>();
  for (const designation of designations) {
    releaseById.set(
      String(designation.designationId),
      Number(designation.releaseHours ?? 0),
    );
  }

  const schedulesByFaculty = new Map<string, WorkloadScheduleInput[]>();
  for (const schedule of schedules) {
    const facultyId = String(schedule.facultyId ?? '');
    if (!facultyId) continue;
    const bucket = schedulesByFaculty.get(facultyId) ?? [];
    bucket.push(schedule);
    schedulesByFaculty.set(facultyId, bucket);
  }

  const counts: TimetableWorkloadCounts = {
    over: 0,
    under: 0,
    onTrack: 0,
    noLoad: 0,
    total: faculty.length,
  };

  const rows = faculty.map((member) => {
    const entries = schedulesByFaculty.get(String(member.facultyId)) ?? [];
    const assignedHours = entries.reduce(
      (sum, schedule) => sum + scheduleHours(schedule),
      0,
    );
    const release = member.designationId
      ? releaseById.get(String(member.designationId)) ?? 0
      : 0;
    const requiredHours = Math.max(
      0,
      (member.requiredHours ?? DEFAULT_TIMETABLE_REQUIRED_HOURS) - release,
    );
    const status = classify(assignedHours, requiredHours);

    if (status === 'overload') counts.over += 1;
    else if (status === 'under') counts.under += 1;
    else if (status === 'full') counts.onTrack += 1;
    else counts.noLoad += 1;

    return {
      facultyId: member.facultyId,
      firstName: member.firstName,
      lastName: member.lastName,
      deptId: member.deptId,
      assignedHours,
      requiredHours,
      status,
    };
  });

  const needsReview = rows
    .filter((row) => row.status === 'overload' || row.status === 'under')
    .sort((a, b) => {
      const distance =
        Math.abs(b.assignedHours - b.requiredHours) -
        Math.abs(a.assignedHours - a.requiredHours);
      if (distance !== 0) return distance;
      return `${a.lastName}, ${a.firstName}`.localeCompare(
        `${b.lastName}, ${b.firstName}`,
      );
    });

  return { ...counts, rows, needsReview };
}
