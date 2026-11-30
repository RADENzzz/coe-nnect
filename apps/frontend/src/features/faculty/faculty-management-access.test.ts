import assert from 'node:assert/strict';
import test from 'node:test';
import type { SystemSettingsResponse } from '../../api/system-config.api';
import type { UserProfile, UserRole } from '../../store/auth.store';
import {
  FACULTY_MANAGEMENT_SWITCH_KEY,
  canManageFaculty,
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

test('switch key matches the persisted system setting', () => {
  assert.equal(
    FACULTY_MANAGEMENT_SWITCH_KEY,
    'dean_secretary_faculty_management_enabled',
  );
});

test('switch resolution prefers a persisted boolean over the default', () => {
  assert.equal(
    resolveFacultyManagementSwitch(
      response({ [FACULTY_MANAGEMENT_SWITCH_KEY]: true }, {
        [FACULTY_MANAGEMENT_SWITCH_KEY]: false,
      }),
    ),
    true,
  );
  assert.equal(
    resolveFacultyManagementSwitch(
      response({ [FACULTY_MANAGEMENT_SWITCH_KEY]: false }, {
        [FACULTY_MANAGEMENT_SWITCH_KEY]: true,
      }),
    ),
    false,
  );
});

test('switch resolution defaults to off when nothing is persisted', () => {
  assert.equal(resolveFacultyManagementSwitch(undefined), false);
  assert.equal(resolveFacultyManagementSwitch(response()), false);
  assert.equal(
    resolveFacultyManagementSwitch(
      response({}, { [FACULTY_MANAGEMENT_SWITCH_KEY]: true }),
    ),
    true,
  );
});

test('Dean and Secretary cannot manage faculty while the switch is off', () => {
  for (const role of ['college_dean', 'college_secretary'] as const) {
    assert.equal(canManageFaculty(profile(role), undefined), false);
    assert.equal(canManageFaculty(profile(role), response()), false);
    assert.equal(
      canManageFaculty(
        profile(role),
        response({ [FACULTY_MANAGEMENT_SWITCH_KEY]: false }),
      ),
      false,
    );
  }
});

test('Dean and Secretary can manage faculty while the switch is on', () => {
  const enabled = response({ [FACULTY_MANAGEMENT_SWITCH_KEY]: true });
  assert.equal(canManageFaculty(profile('college_dean'), enabled), true);
  assert.equal(canManageFaculty(profile('college_secretary'), enabled), true);
});

test('Department Heads keep access regardless of the switch', () => {
  for (const settings of [
    undefined,
    response(),
    response({ [FACULTY_MANAGEMENT_SWITCH_KEY]: false }),
    response({ [FACULTY_MANAGEMENT_SWITCH_KEY]: true }),
  ]) {
    assert.equal(
      canManageFaculty(profile('department_head'), settings),
      true,
    );
  }
});

test('administrator and viewer behavior is unchanged', () => {
  assert.equal(canManageFaculty(profile('administrator'), undefined), true);
  assert.equal(canManageFaculty(profile('viewer'), response()), false);
  assert.equal(canManageFaculty(null, response()), false);
});
