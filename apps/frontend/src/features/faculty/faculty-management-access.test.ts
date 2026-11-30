import assert from 'node:assert/strict';
import test from 'node:test';
import type { SystemSettingsResponse } from '../../api/system-config.api';
import type { UserProfile, UserRole } from '../../store/auth.store';
import {
  DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY,
  DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY,
  canManageFaculty,
  facultyManagementSwitchKey,
  resolveFacultyManagementSwitch,
} from './faculty-management-access.ts';

const profile = (role: UserRole): UserProfile =>
  ({ role, dept_id: null }) as UserProfile;

const response = (
  values: Record<string, unknown> = {},
  defaults: Record<string, unknown> = {},
): SystemSettingsResponse => ({
  settings: Object.entries(values).map(([settingKey, value]) => ({
    settingKey,
    value,
    description: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
  })),
  defaults: defaults as SystemSettingsResponse['defaults'],
});

test('switch keys match the persisted system settings', () => {
  assert.equal(
    DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY,
    'dean_secretary_faculty_management_enabled',
  );
  assert.equal(
    DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY,
    'department_head_faculty_management_enabled',
  );
});

test('each gated role maps to its own switch key', () => {
  assert.equal(
    facultyManagementSwitchKey('college_dean'),
    'dean_secretary_faculty_management_enabled',
  );
  assert.equal(
    facultyManagementSwitchKey('college_secretary'),
    'dean_secretary_faculty_management_enabled',
  );
  assert.equal(
    facultyManagementSwitchKey('department_head'),
    'department_head_faculty_management_enabled',
  );
  assert.equal(facultyManagementSwitchKey('administrator'), null);
  assert.equal(facultyManagementSwitchKey('viewer'), null);
});

test('switch resolution reads the requested key', () => {
  const settings = response(
    {
      dean_secretary_faculty_management_enabled: true,
      department_head_faculty_management_enabled: false,
    },
    {
      dean_secretary_faculty_management_enabled: false,
      department_head_faculty_management_enabled: true,
    },
  );

  assert.equal(
    resolveFacultyManagementSwitch(
      settings,
      DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY,
    ),
    true,
  );
  assert.equal(
    resolveFacultyManagementSwitch(
      settings,
      DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY,
    ),
    false,
  );
});

test('switch resolution defaults to off when nothing is persisted', () => {
  for (const key of [
    DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY,
    DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY,
  ]) {
    assert.equal(resolveFacultyManagementSwitch(undefined, key), false);
    assert.equal(resolveFacultyManagementSwitch(response(), key), false);
    assert.equal(
      resolveFacultyManagementSwitch(response({}, { [key]: true }), key),
      true,
    );
  }
});

test('Dean and Secretary use only the Dean/Secretary switch', () => {
  for (const role of ['college_dean', 'college_secretary'] as const) {
    assert.equal(canManageFaculty(profile(role), undefined), false);
    assert.equal(canManageFaculty(profile(role), response()), false);
    assert.equal(
      canManageFaculty(
        profile(role),
        response({ [DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY]: true }),
      ),
      false,
    );
    assert.equal(
      canManageFaculty(
        profile(role),
        response({ [DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY]: true }),
      ),
      true,
    );
  }
});

test('Department Heads use only the Department Head switch', () => {
  assert.equal(canManageFaculty(profile('department_head'), undefined), false);
  assert.equal(
    canManageFaculty(profile('department_head'), response()),
    false,
  );
  assert.equal(
    canManageFaculty(
      profile('department_head'),
      response({ [DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY]: true }),
    ),
    false,
  );
  assert.equal(
    canManageFaculty(
      profile('department_head'),
      response({ [DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY]: true }),
    ),
    true,
  );
});

test('administrator and viewer behavior is unchanged', () => {
  assert.equal(canManageFaculty(profile('administrator'), undefined), true);
  assert.equal(canManageFaculty(profile('viewer'), response()), false);
  assert.equal(canManageFaculty(null, response()), false);
});
