import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');

const expectMatch = (source: string, pattern: RegExp, message: string) =>
  assert.ok(pattern.test(source), message);

test('requires a total population when creating a section', () => {
  const sectionsPage = read(
    'apps/frontend/src/features/sections/SectionsPage.tsx',
  );

  expectMatch(
    sectionsPage,
    /Student population is required/,
    'empty population has a validation error',
  );
  expectMatch(
    sectionsPage,
    /required=\{!editing\}/,
    'population input is required when creating',
  );
  expectMatch(
    sectionsPage,
    /studentCount:\s*form\.studentCount === '' \? undefined : Number\(form\.studentCount\)/,
    'zero is serialized instead of being treated as empty',
  );
  expectMatch(
    read('apps/frontend/src/api/sections.api.ts'),
    /studentCount: number;/,
    'create-section API input requires the population',
  );
});

test('schedule detail edits the linked section population', () => {
  const timetable = read(
    'apps/frontend/src/features/timetable/TimetablePage.tsx',
  );
  const drawer = read(
    'apps/frontend/src/features/timetable/components/ScheduleDetailDrawer.tsx',
  );

  expectMatch(
    timetable,
    /section=\{\s*sections\.find\(\s*\(section\) => section\.sectionId === selectedEntry\?\.sectionId,\s*\)\s*\?\?\s*null\s*\}/,
    'timetable passes the selected entry section',
  );
  expectMatch(
    drawer,
    /updateSection\(section\.sectionId,\s*\{\s*studentCount\s*\}\)/,
    'drawer updates the canonical section record',
  );
  expectMatch(
    drawer,
    /invalidateQueries\(\{ queryKey: \['sections'\] \}\)/,
    'successful save refreshes cached sections',
  );
});
