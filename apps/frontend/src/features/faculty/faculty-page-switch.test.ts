import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file: string) =>
  readFileSync(new URL(file, import.meta.url), 'utf8');

const page = read('./FacultyPage.tsx');
const panel = read('./components/FacultyDetailPanel.tsx');

const slice = (source: string, start: string, end: string): string => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `missing ${start}..${end}`);
  return source.slice(from, to);
};

test('faculty page derives manage access from the system settings query', () => {
  assert.match(page, /queryKey: \['system-settings'\]/);
  assert.match(page, /canManageFaculty\(profile \?\? null, systemSettings\)/);
});

test('create and edit entry points refuse access when management is off', () => {
  const openCreate = slice(page, 'const openCreate =', 'const closeForm');
  assert.match(openCreate, /if \(!canManage\) return/);
  const openEdit = slice(page, 'const openEdit =', 'const closeForm');
  assert.match(openEdit, /if \(!canManage \|\| isForeign\(f\)\) return/);
  const header = slice(
    page,
    '{/* ── Header ── */}',
    '{/* ── Banners ── */}',
  );
  assert.match(header, /canManage &&/);
});

test('row actions become read-only when management is off', () => {
  const actions = slice(page, 'const getActions =', 'const quickFilters');
  assert.match(actions, /if \(!canManage \|\| isForeign\(f\)\)/);
});

test('detail panel child-record callbacks are gated', () => {
  const childOpeners = slice(page, 'const openQuals =', '// Columns');
  assert.equal(
    childOpeners.match(/if \(!canManage\) return/g)?.length ?? 0,
    3,
  );
  const deleteProp = slice(page, 'onDelete={', 'togglePending=');
  assert.match(deleteProp, /canManage/);
});

test('detail panel exposes canManage to its footer and Records tab', () => {
  assert.match(panel, /canManage\?: boolean/);
  assert.match(panel, /canManage=\{canManage\}/);
  const footer = slice(panel, '{/* Footer actions */}', '</aside>');
  assert.match(footer, /canManage/);
  assert.match(footer, /disabled in System Settings/);
  const records = slice(panel, 'function RecordsTab', '// ── Local helpers');
  assert.match(records, /!canManage \|\| isForeign/);
});
