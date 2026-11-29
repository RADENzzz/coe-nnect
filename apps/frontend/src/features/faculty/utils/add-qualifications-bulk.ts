import type {
  BulkAddQualificationsResult,
  FacultyQualification,
} from '../../../api/faculty-qualifications.api';

export type { BulkAddQualificationsResult };

export const QUALIFICATION_BULK_CHUNK_SIZE = 200;

type AddChunk = (
  facultyId: string,
  subjectIds: string[],
) => Promise<BulkAddQualificationsResult>;

export function chunkQualificationSubjectIds(subjectIds: string[]): string[][] {
  const chunks: string[][] = [];
  for (
    let index = 0;
    index < subjectIds.length;
    index += QUALIFICATION_BULK_CHUNK_SIZE
  ) {
    chunks.push(
      subjectIds.slice(index, index + QUALIFICATION_BULK_CHUNK_SIZE),
    );
  }
  return chunks;
}

async function defaultAddChunk(
  facultyId: string,
  subjectIds: string[],
): Promise<BulkAddQualificationsResult> {
  const { addFacultyQualificationsBulk } = await import(
    '../../../api/faculty-qualifications.api'
  );
  return addFacultyQualificationsBulk(facultyId, subjectIds);
}

export async function addFacultyQualificationsBulkChunked(
  facultyId: string,
  subjectIds: string[],
  addChunk: AddChunk = defaultAddChunk,
): Promise<BulkAddQualificationsResult> {
  let added = 0;
  const qualifications: FacultyQualification[] = [];

  for (const chunk of chunkQualificationSubjectIds(subjectIds)) {
    const result = await addChunk(facultyId, chunk);
    added += result.added;
    qualifications.push(...result.qualifications);
  }

  return { added, qualifications };
}

export function mergeBulkAddResult(
  previous: FacultyQualification[],
  tempIds: ReadonlySet<string>,
  added: FacultyQualification[],
): FacultyQualification[] {
  return [
    ...previous.filter((row) => !tempIds.has(String(row.qualId))),
    ...added,
  ];
}
