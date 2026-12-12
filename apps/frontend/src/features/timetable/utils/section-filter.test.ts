import test from 'node:test';
import assert from 'node:assert/strict';

import { sectionsForDepartment } from './section-filter.ts';

const section = (overrides: Record<string, unknown> = {}) => ({
  sectionId: '1',
  sectionCode: 'BS CpE-1',
  programId: '1',
  yearLevel: 1,
  studentCount: 40,
  isActive: true,
  ...overrides,
});

const program = (overrides: Record<string, unknown> = {}) => ({
  programId: '1',
  programCode: 'BS CPE',
  programName: 'BS Computer Engineering',
  deptId: '1',
  isActive: true,
  ...overrides,
});

test('lists every active section when no department is selected', () => {
  const rows = sectionsForDepartment(
    [
      section(),
      section({ sectionId: '2', sectionCode: 'BS EE-1A', programId: '3' }),
      section({ sectionId: '3', sectionCode: 'BS CpE-4', isActive: false }),
    ],
    [program(), program({ programId: '3', deptId: '2' })],
    '',
  );

  assert.deepEqual(
    rows.map((row) => row.sectionCode),
    ['BS CpE-1', 'BS EE-1A'],
  );
});

test('resolves a section department through its program', () => {
  const rows = sectionsForDepartment(
    [
      section(),
      section({ sectionId: '2', sectionCode: 'BS EE-1A', programId: '3' }),
      section({ sectionId: '3', sectionCode: 'BS CpE-2', programId: '2' }),
    ],
    [
      program(),
      program({ programId: '2', deptId: '1' }),
      program({ programId: '3', deptId: '2' }),
    ],
    '1',
  );

  assert.deepEqual(
    rows.map((row) => row.sectionCode),
    ['BS CpE-1', 'BS CpE-2'],
  );
});

test('drops sections without a program when scoped to a department', () => {
  const rows = sectionsForDepartment(
    [section(), section({ sectionId: '2', sectionCode: 'Unassigned', programId: null })],
    [program()],
    '1',
  );

  assert.deepEqual(
    rows.map((row) => row.sectionCode),
    ['BS CpE-1'],
  );
});
