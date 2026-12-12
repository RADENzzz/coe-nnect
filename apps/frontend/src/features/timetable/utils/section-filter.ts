import type { ProgramRecord } from '../../../api/programs.api';
import type { Section } from '../../../api/sections.api';

/**
 * Active sections that belong to the department selected in the timetable.
 *
 * A section row only carries `programId`; its department lives on the program.
 * Resolving that hop locally keeps the section filter populated — the API does
 * not embed a `program` relation on sections.
 */
export function sectionsForDepartment(
  sections: Section[],
  programs: ProgramRecord[],
  deptId: string,
): Section[] {
  const activeSections = sections.filter((section) => section.isActive);
  if (!deptId) return activeSections;

  const deptByProgram = new Map(
    programs.map((program) => [
      String(program.programId),
      String(program.deptId),
    ]),
  );

  return activeSections.filter((section) => {
    if (section.programId == null) return false;
    return deptByProgram.get(String(section.programId)) === deptId;
  });
}
