import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFacultyAssignmentFields,
  type FacultyAssignmentFields,
} from './faculty-form-payload.ts';

const form = (
  overrides: Partial<FacultyAssignmentFields> = {},
): FacultyAssignmentFields => ({
  designationId: '',
  requiredHours: '',
  ...overrides,
});

test('edit sends null when the designation and hours are cleared', () => {
  assert.deepEqual(buildFacultyAssignmentFields(form(), 'edit'), {
    designationId: null,
    requiredHours: null,
  });
});

test('edit sends the selected designation and parsed hours', () => {
  assert.deepEqual(
    buildFacultyAssignmentFields(
      form({ designationId: '2', requiredHours: '12' }),
      'edit',
    ),
    { designationId: '2', requiredHours: 12 },
  );
});

test('create omits empty assignment fields', () => {
  assert.deepEqual(buildFacultyAssignmentFields(form(), 'create'), {
    designationId: undefined,
    requiredHours: undefined,
  });
});

test('create sends the selected designation and parsed hours', () => {
  assert.deepEqual(
    buildFacultyAssignmentFields(
      form({ designationId: '1', requiredHours: '15' }),
      'create',
    ),
    { designationId: '1', requiredHours: 15 },
  );
});
