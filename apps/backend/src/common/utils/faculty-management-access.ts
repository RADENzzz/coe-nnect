import { ForbiddenException } from '@nestjs/common';
import type { SystemConfigService } from '../../modules/system-config/system-config.service';

export const DEAN_SECRETARY_FACULTY_MANAGEMENT_SWITCH_KEY =
  'dean_secretary_faculty_management_enabled';
export const DEPARTMENT_HEAD_FACULTY_MANAGEMENT_SWITCH_KEY =
  'department_head_faculty_management_enabled';

type FacultyManagementConfig = Pick<SystemConfigService, 'getSettingValue'>;

/** Returns the opt-in switch that governs a role, or `null` when it is ungated. */
export function facultyManagementSwitchKey(
  role: string | null | undefined,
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
 * Faculty management is opt-in. Administrators keep their maintenance bypass;
 * Department Heads remain department-scoped once their switch is enabled.
 */
export async function assertFacultyManagementEnabled(
  profile: { role?: string | null } | undefined,
  config: FacultyManagementConfig,
): Promise<void> {
  const key = facultyManagementSwitchKey(profile?.role);
  if (!key) return;

  const enabled = await config.getSettingValue(key);
  if (enabled !== true) {
    throw new ForbiddenException(
      'Faculty management is disabled by system configuration.',
    );
  }
}
