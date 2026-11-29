import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const modalSource = readFileSync(
  new URL('./components/QualificationsModal.tsx', import.meta.url),
  'utf8',
);
const pageSource = readFileSync(
  new URL('./FacultyPage.tsx', import.meta.url),
  'utf8',
);

test('qualification modal wires the catalog-first two-pane picker', () => {
  for (const token of [
    'size="xl"',
    'useSemesterTypes',
    'fetchProspectus',
    'buildQualificationSubjectViews',
    'getQualificationFilterOptions',
    'qualificationSubjectMatches',
    'addFacultyQualificationsBulkChunked',
    'BulkAddChunkError',
    'mergeBulkAddResult',
    'Available subjects',
    'Qualified subjects',
    'Add all matching',
    'Add selected',
    'were saved before the failure',
    'Remove selected',
    'aria-label="Program filter"',
    'aria-label="Year level filter"',
    'aria-label="Term filter"',
    'aria-label="Select ',
    'grid-cols-1',
    'md:grid-cols-2',
    'Removing every qualification means rule F-5 is no longer enforced',
  ]) {
    assert.ok(modalSource.includes(token), `missing ${token}`);
  }
});

test('qualification E2E pane filters stay relative to each section', () => {
  const e2eSource = readFileSync(
    new URL(
      '../../../../../e2e/specs/faculty-qualifications.spec.ts',
      import.meta.url,
    ),
    'utf8',
  );

  assert.match(
    e2eSource,
    /has: page\.getByRole\('heading', \{\s*name: 'Available subjects'/,
    'available pane filter must be section-relative',
  );
  assert.match(
    e2eSource,
    /has: page\.getByRole\('heading', \{\s*name: 'Qualified subjects'/,
    'qualified pane filter must be section-relative',
  );
  assert.equal(
    e2eSource.includes('has: modal.getByRole('),
    false,
    'dialog-scoped has selector cannot find a heading inside a section',
  );
});

test('qualification E2E subject assertions avoid responsive duplicates', () => {
  const e2eSource = readFileSync(
    new URL(
      '../../../../../e2e/specs/faculty-qualifications.spec.ts',
      import.meta.url,
    ),
    'utf8',
  );

  assert.match(
    e2eSource,
    /availablePane\.getByRole\('checkbox', \{ name: `Select \$\{state\.secondSubjectCode\}` \}\)/,
    'available-pane subject checks must target the labeled checkbox',
  );
  assert.match(
    e2eSource,
    /qualifiedPane\.getByRole\('cell', \{ name: state\.secondSubjectCode, exact: true \}\)/,
    'qualified-pane subject checks must target the table cell',
  );
  assert.equal(
    e2eSource.includes('getByText(state.secondSubjectCode'),
    false,
    'generic text matches both the desktop cell and hidden mobile card',
  );
});

test('old single-add dropdown and browser dialogs are gone', () => {
  for (const token of [
    'Add Subject',
    'Search by code or title…',
    'window.confirm',
    'alert(',
  ]) {
    assert.equal(modalSource.includes(token), false, `still contains ${token}`);
  }
});

test('faculty page keeps its tour hooks', () => {
  for (const token of [
    'data-tour="faculty-header"',
    'data-tour="faculty-filters"',
    'data-tour="faculty-table"',
  ]) {
    assert.ok(pageSource.includes(token), `missing ${token}`);
  }
});
