import type { SubjectRecord } from '../../../api/subjects.api';
import type { ProspectusRecord } from '../../../api/prospectus.api';

export interface QualificationMapping {
  programId: string | null;
  programLabel: string | null;
  yearLevel: number | null;
  semester: string | null;
}

export interface QualificationSubjectView {
  subject: SubjectRecord;
  mappings: QualificationMapping[];
}

export interface QualificationFilters {
  programId: string;
  yearLevel: string;
  semester: string;
}

export interface QualificationFilterOptions {
  programs: Array<{ id: string; label: string }>;
  years: number[];
  semesters: string[];
}

function compareMappings(a: QualificationMapping, b: QualificationMapping) {
  const program = (a.programLabel ?? '').localeCompare(b.programLabel ?? '');
  if (program !== 0) return program;
  const year = (a.yearLevel ?? Number.MAX_SAFE_INTEGER) -
    (b.yearLevel ?? Number.MAX_SAFE_INTEGER);
  if (year !== 0) return year;
  return (a.semester ?? '').localeCompare(b.semester ?? '');
}

export function buildQualificationSubjectViews(
  subjects: SubjectRecord[],
  prospectus: ProspectusRecord[],
): QualificationSubjectView[] {
  const activeRowsBySubject = new Map<string, ProspectusRecord[]>();
  for (const row of prospectus) {
    if (!row.isActive) continue;
    const key = String(row.subjectId);
    const rows = activeRowsBySubject.get(key) ?? [];
    rows.push(row);
    activeRowsBySubject.set(key, rows);
  }

  return subjects
    .filter((subject) => subject.isActive && !subject.isPlaceholder)
    .map((subject) => {
      const mappings: QualificationMapping[] = (
        activeRowsBySubject.get(String(subject.subjectId)) ?? []
      ).map((row) => ({
        programId: row.programId != null ? String(row.programId) : null,
        programLabel:
          row.program?.programCode ??
          row.program?.programName ??
          (row.programId != null ? String(row.programId) : null),
        yearLevel: row.yearLevel ?? null,
        semester: row.semester ?? null,
      }));

      if (
        subject.isElective &&
        (subject.electiveYearLevel != null || subject.electiveSemester != null)
      ) {
        mappings.push({
          programId: null,
          programLabel: null,
          yearLevel: subject.electiveYearLevel ?? null,
          semester: subject.electiveSemester ?? null,
        });
      }

      mappings.sort(compareMappings);
      return { subject, mappings };
    });
}

export function getQualificationFilterOptions(
  views: QualificationSubjectView[],
): QualificationFilterOptions {
  const programs = new Map<string, { id: string; label: string }>();
  const years = new Set<number>();
  const semesters = new Set<string>();

  for (const view of views) {
    for (const mapping of view.mappings) {
      if (mapping.programId != null && mapping.programLabel != null) {
        programs.set(mapping.programId, {
          id: mapping.programId,
          label: mapping.programLabel,
        });
      }
      if (mapping.yearLevel != null) years.add(mapping.yearLevel);
      if (mapping.semester != null) semesters.add(mapping.semester);
    }
  }

  return {
    programs: [...programs.values()].sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
    years: [...years].sort((a, b) => a - b),
    semesters: [...semesters].sort((a, b) => a.localeCompare(b)),
  };
}

export function qualificationSubjectMatches(
  view: QualificationSubjectView,
  filters: QualificationFilters,
  qualifiedSubjectIds: ReadonlySet<string>,
): boolean {
  if (qualifiedSubjectIds.has(String(view.subject.subjectId))) return false;

  // A subject with no prospectus or elective placement is "Not mapped".
  // Once the user picks a specific Program, Year, or Term, "Add all matching"
  // must mean exactly what that filter points to — including electives.
  const anyFilterSpecific = Boolean(
    filters.programId || filters.yearLevel || filters.semester,
  );
  if (anyFilterSpecific && view.mappings.length === 0) return false;

  if (filters.programId) {
    const inProgram = view.mappings.some(
      (mapping) => mapping.programId === filters.programId,
    );
    if (!inProgram && !view.subject.isElective) return false;
  }

  if (filters.yearLevel) {
    const year = Number(filters.yearLevel);
    if (!view.mappings.some((mapping) => mapping.yearLevel === year)) {
      return false;
    }
  }

  if (filters.semester) {
    if (
      !view.mappings.some((mapping) => mapping.semester === filters.semester)
    ) {
      return false;
    }
  }

  return true;
}
