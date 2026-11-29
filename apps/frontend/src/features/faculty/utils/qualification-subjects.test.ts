import test from 'node:test';
import assert from 'node:assert/strict';
import type { SubjectRecord } from '../../../api/subjects.api';
import type { ProspectusRecord } from '../../../api/prospectus.api';
import {
  buildQualificationSubjectViews,
  getQualificationFilterOptions,
  qualificationSubjectMatches,
  type QualificationFilters,
} from './qualification-subjects.ts';

const subjects = [
  {
    subjectId: '1',
    subjectCode: 'IT-101',
    title: 'Intro to Computing',
    isActive: true,
    isPlaceholder: false,
    isElective: false,
    electiveYearLevel: null,
    electiveSemester: null,
  },
  {
    subjectId: '2',
    subjectCode: 'ELEC-1',
    title: 'Graphics Elective',
    isActive: true,
    isPlaceholder: false,
    isElective: true,
    electiveYearLevel: 2,
    electiveSemester: '1st',
  },
  {
    subjectId: '3',
    subjectCode: 'GEN-1',
    title: 'General Studies',
    isActive: true,
    isPlaceholder: false,
    isElective: false,
    electiveYearLevel: null,
    electiveSemester: null,
  },
  {
    subjectId: '4',
    subjectCode: 'ELEC-2',
    title: 'Unplaced Elective',
    isActive: true,
    isPlaceholder: false,
    isElective: true,
    electiveYearLevel: null,
    electiveSemester: null,
  },
] as SubjectRecord[];

const prospectus = [
  {
    prospectusId: 'p1',
    programId: 'BSIT',
    subjectId: '1',
    yearLevel: 1,
    semester: '1st',
    isActive: true,
    program: {
      programId: 'BSIT',
      programCode: 'BSIT',
      programName: 'Bachelor of Science in Information Technology',
    },
  },
] as ProspectusRecord[];

const anyFilters: QualificationFilters = {
  programId: '',
  yearLevel: '',
  semester: '',
};

const views = buildQualificationSubjectViews(subjects, prospectus);

test('builds mapping views from active prospectus rows and elective metadata', () => {
  assert.equal(views.length, 4);
  assert.deepEqual(views[0].mappings, [
    {
      programId: 'BSIT',
      programLabel: 'BSIT',
      yearLevel: 1,
      semester: '1st',
    },
  ]);
  assert.deepEqual(views[1].mappings, [
    {
      programId: null,
      programLabel: null,
      yearLevel: 2,
      semester: '1st',
    },
  ]);
  assert.deepEqual(views[2].mappings, []);
});

test('derives sorted program, year, and term filter options', () => {
  assert.deepEqual(getQualificationFilterOptions(views), {
    programs: [{ id: 'BSIT', label: 'BSIT' }],
    years: [1, 2],
    semesters: ['1st'],
  });
});

test('includes unmapped subjects when every filter is Any', () => {
  assert.equal(
    qualificationSubjectMatches(views[2], anyFilters, new Set<string>()),
    true,
  );
});

test('excludes unmapped subjects when a specific year is chosen', () => {
  const filters = { ...anyFilters, yearLevel: '1' };
  assert.equal(
    qualificationSubjectMatches(views[0], filters, new Set<string>()),
    true,
  );
  assert.equal(
    qualificationSubjectMatches(views[2], filters, new Set<string>()),
    false,
  );
});

test('matches electives across programs but excludes unmapped subjects', () => {
  const filters = { ...anyFilters, programId: 'BSIT' };
  assert.equal(
    qualificationSubjectMatches(views[0], filters, new Set<string>()),
    true,
  );
  assert.equal(
    qualificationSubjectMatches(views[1], filters, new Set<string>()),
    true,
  );
  assert.equal(
    qualificationSubjectMatches(views[2], filters, new Set<string>()),
    false,
  );
});

test('excludes unmapped electives whenever any filter is specific', () => {
  const specificFilters = [
    { ...anyFilters, programId: 'BSIT' },
    { ...anyFilters, yearLevel: '2' },
    { ...anyFilters, semester: '1st' },
  ];

  assert.equal(
    qualificationSubjectMatches(views[3], anyFilters, new Set<string>()),
    true,
  );
  for (const filters of specificFilters) {
    assert.equal(
      qualificationSubjectMatches(views[3], filters, new Set<string>()),
      false,
    );
  }
});

test('matches elective year and term metadata', () => {
  const filters = { ...anyFilters, yearLevel: '2', semester: '1st' };
  assert.equal(
    qualificationSubjectMatches(views[1], filters, new Set<string>()),
    true,
  );
});

test('excludes already qualified subjects from matching', () => {
  assert.equal(
    qualificationSubjectMatches(views[0], anyFilters, new Set(['1'])),
    false,
  );
});
