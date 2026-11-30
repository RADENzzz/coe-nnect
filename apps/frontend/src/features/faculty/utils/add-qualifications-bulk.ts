import type {
  BulkAddQualificationsResult,
  FacultyQualification,
} from '../../../api/faculty-qualifications.api';

export type { BulkAddQualificationsResult };

export const QUALIFICATION_BULK_CHUNK_SIZE = 200;

/**
 * A later chunk failed after earlier chunks may already have committed rows.
 * Carries those confirmed rows so the caller can reconcile instead of
 * rolling back to a cache state that no longer matches the server.
 */
export class BulkAddChunkError extends Error {
  readonly partial: BulkAddQualificationsResult;
  readonly failedChunkIndex: number;

  constructor(
    partial: BulkAddQualificationsResult,
    failedChunkIndex: number,
    cause: unknown,
  ) {
    super('Bulk qualification add failed after one or more chunks succeeded');
    this.name = 'BulkAddChunkError';
    this.partial = partial;
    this.failedChunkIndex = failedChunkIndex;
    this.cause = cause;
  }
}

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

  const chunks = chunkQualificationSubjectIds(subjectIds);
  for (let index = 0; index < chunks.length; index += 1) {
    try {
      const result = await addChunk(facultyId, chunks[index]);
      added += result.added;
      qualifications.push(...result.qualifications);
    } catch (err) {
      throw new BulkAddChunkError(
        { added, qualifications: [...qualifications] },
        index,
        err,
      );
    }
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
