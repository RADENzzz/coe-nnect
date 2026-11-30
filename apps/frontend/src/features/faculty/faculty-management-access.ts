import type { SystemSettingsResponse } from '../../api/system-config.api';
import type { UserProfile } from '../../store/auth.store';

export const FACULTY_MANAGEMENT_SWITCH_KEY =
  'dean_secretary_faculty_management_enabled';

type SettingsSnapshot =
  | Pick<SystemSettingsResponse, 'settings' | 'defaults'>
  | null
  | undefined;

/**
 * Mirrors the backend default-off semantics: only a literal boolean `true`
 * enables the switch, whether persisted or supplied as a canonical default.
 */
export function resolveFacultyManagementSwitch(
  settings: SettingsSnapshot,
): boolean {
  const persisted = settings?.settings?.find(
    (setting) => setting.settingKey === FACULTY_MANAGEMENT_SWITCH_KEY,
  );
  if (persisted) return persisted.value === true;
  return settings?.defaults?.[FACULTY_MANAGEMENT_SWITCH_KEY] === true;
}

/**
 * Department Heads keep their existing department-scoped access. The switch
 * only narrows Dean/Secretary management; other roles are unchanged.
 */
export function canManageFaculty(
  profile: UserProfile | null | undefined,
  settings: SettingsSnapshot,
): boolean {
  if (!profile) return false;
  if (
    profile.role === 'administrator' ||
    profile.role === 'department_head'
  ) {
    return true;
  }
  if (
    profile.role === 'college_dean' ||
    profile.role === 'college_secretary'
  ) {
    return resolveFacultyManagementSwitch(settings);
  }
  return false;
}
