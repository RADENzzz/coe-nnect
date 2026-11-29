import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateProspectusForm,
  withDuplicateSubjectError,
} from './validate-prospectus-form.ts';

const valid = {
  programId: '1',
  subjectId: '2',
  yearLevel: '3',
  semester: '1st',
};

test('accepts a complete placement', () => {
  assert.deepEqual(validateProspectusForm(valid), []);
});

test('reports every missing required field at once', () => {
  const errors = validateProspectusForm({
    ...valid,
    programId: '',
    subjectId: '',
    semester: '',
  });
  assert.deepEqual(errors.map((e) => e.field).sort(), ['programId', 'semester', 'subjectId']);
});

test('keeping an existing error when a duplicate subject is added', () => {
  const problems = validateProspectusForm({ ...valid, semester: '' });
  assert.deepEqual(withDuplicateSubjectError(problems, true), [
    { field: 'semester', message: 'Choose a semester.' },
    {
      field: 'subjectId',
      message: 'This subject is already mapped to this slot',
    },
  ]);
});
