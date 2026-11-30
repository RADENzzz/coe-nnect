import type { SystemSettingsResponse } from '../../api/system-config.api';
import type { UserProfile, UserRole } from '../../store/auth.store';

export const DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY =
  'dean_secretary_faculty_management_enabled';
export const DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY =
  'department_head_faculty_management_enabled';

type SettingsSnapshot =
  | Pick<SystemSettingsResponse, 'settings' | 'defaults'>
  | null
  | undefined;

/** Returns the opt-in switch that governs a role, or `null` when it is ungated. */
export function facultyManagementSwitchKey(
  role: UserRole | null | undefined,
): string | null {
  if (role === 'college_dean' || role === 'college_secretary') {
    return DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY;
  }
  if (role === 'department_head') {
    return DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY;
  }
  return null;
}

/**
 * Mirrors the backend default-off semantics: only a literal boolean `true`
 * enables a switch, whether persisted or supplied as a canonical default.
 */
export function resolveFacultyManagementSwitch(
  settings: SettingsSnapshot,
  key: string,
): boolean {
  const persisted = settings?.settings?.find(
    (setting) => setting.settingKey === key,
  );
  if (persisted) return persisted.value === true;
  return settings?.defaults?.[key] === true;
}

/**
 * Dean/Secretary and Department Head management are independently opt-in.
 * Department scoping is enforced separately; administrators keep their access.
 */
export function canManageFaculty(
  profile: UserProfile | null | undefined,
  settings: SettingsSnapshot,
): boolean {
  if (!profile) return false;
  if (profile.role === 'administrator') return true;

  const key = facultyManagementSwitchKey(profile.role);
  if (!key) return false;
  return resolveFacultyManagementSwitch(settings, key);
}
