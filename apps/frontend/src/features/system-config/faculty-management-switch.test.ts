import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(
  new URL('./SystemConfigPage.tsx', import.meta.url),
  'utf8',
);

test('System Settings declares separate faculty management boolean fields', () => {
  assert.match(page, /type FieldType = 'time' \| 'number' \| 'boolean'/);
  assert.match(page, /title: 'Faculty Management'/);
  assert.match(page, /key: 'dean_secretary_faculty_management_enabled'/);
  assert.match(page, /key: 'department_head_faculty_management_enabled'/);
  assert.match(page, /label: 'Dean \/ Secretary faculty management'/);
  assert.match(page, /label: 'Department Head faculty management'/);
  assert.match(page, /type: 'boolean'/);
  assert.match(
    page,
    /Department Heads are scoped to their own department when enabled/,
  );
});

test('boolean settings render an accessible switch', () => {
  assert.match(page, /field\.type === 'boolean'/);
  assert.match(page, /role="switch"/);
  assert.match(page, /aria-checked/);
  assert.match(page, /aria-label=\{field\.label\}/);
});

test('boolean settings save a real boolean payload', () => {
  assert.match(page, /out\[field\.key\] = incoming === 'true'/);
});

test('boolean defaults read as Enabled or Disabled', () => {
  assert.match(page, /return value \? 'Enabled' : 'Disabled'/);
});

test('Secretary may write system settings', () => {
  const start = page.indexOf('const isAdmin =');
  const end = page.indexOf('// Term management');
  assert.ok(start >= 0 && end > start, 'isAdmin declaration not found');
  assert.match(page.slice(start, end), /college_secretary/);
});
