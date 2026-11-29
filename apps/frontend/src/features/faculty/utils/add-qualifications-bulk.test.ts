import test from 'node:test';
import assert from 'node:assert/strict';
import type { FacultyQualification } from '../../../api/faculty-qualifications.api';
import {
  BulkAddChunkError,
  chunkQualificationSubjectIds,
  addFacultyQualificationsBulkChunked,
  mergeBulkAddResult,
} from './add-qualifications-bulk.ts';

const qual = (qualId: string, subjectId: string): FacultyQualification => ({
  qualId,
  facultyId: 'f1',
  subjectId,
  sourceSystem: null,
});

test('splits more than 200 subject ids into 200-id chunks', () => {
  const ids = Array.from({ length: 450 }, (_, i) => String(i));
  const chunks = chunkQualificationSubjectIds(ids);

  assert.deepEqual(
    chunks.map((chunk) => chunk.length),
    [200, 200, 50],
  );
  assert.deepEqual(chunks[2], ids.slice(400));
});

test('adds chunks sequentially and aggregates the real results', async () => {
  const ids = Array.from({ length: 450 }, (_, i) => String(i));
  const calls: string[][] = [];
  const result = await addFacultyQualificationsBulkChunked(
    'f1',
    ids,
    async (_facultyId, chunkIds) => {
      calls.push([...chunkIds]);
      return {
        added: chunkIds.length,
        qualifications: chunkIds.map((id, index) => qual(`q-${index}`, id)),
      };
    },
  );

  assert.deepEqual(
    calls.map((chunk) => chunk.length),
    [200, 200, 50],
  );
  assert.equal(result.added, 450);
  assert.equal(result.qualifications.length, 450);
  assert.deepEqual(
    result.qualifications.slice(-1).map((q) => q.subjectId),
    ['449'],
  );
});

test('preserves confirmed chunks when a later chunk fails', async () => {
  const ids = Array.from({ length: 450 }, (_, i) => String(i));
  const calls: string[][] = [];

  await assert.rejects(
    addFacultyQualificationsBulkChunked(
      'f1',
      ids,
      async (_facultyId, chunkIds) => {
        calls.push([...chunkIds]);
        if (calls.length === 2) throw new Error('chunk failed');
        return {
          added: chunkIds.length,
          qualifications: chunkIds.map((id, index) =>
            qual(`q-${index}`, id),
          ),
        };
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof BulkAddChunkError);
      assert.equal(error.failedChunkIndex, 1);
      assert.equal(error.partial.added, 200);
      assert.equal(error.partial.qualifications.length, 200);
      return true;
    },
  );

  assert.deepEqual(
    calls.map((chunk) => chunk.length),
    [200, 200],
  );
});

test('removes temporary rows and keeps only server-confirmed rows', () => {
  const kept = qual('keep', '1');
  const temp1 = qual('temp1', '2');
  const temp2 = qual('temp2', '3');
  const unrelated = qual('unrelated', '4');
  const real = qual('real', '2');

  assert.deepEqual(
    mergeBulkAddResult(
      [kept, temp1, temp2, unrelated],
      new Set(['temp1', 'temp2']),
      [real],
    ),
    [kept, unrelated, real],
  );
});
