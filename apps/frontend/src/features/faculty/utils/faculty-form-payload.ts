export type FacultyFormMode = 'create' | 'edit';

export interface FacultyAssignmentFields {
  designationId: string;
  requiredHours: string;
}

export interface FacultyAssignmentPayload {
  designationId?: string | null;
  requiredHours?: number | null;
}

/**
 * Assignment fields are optional and clearable. On create an empty value is
 * omitted; on edit it is sent as null so the API clears the stored value
 * instead of treating an omitted key as "unchanged".
 */
export function buildFacultyAssignmentFields(
  form: FacultyAssignmentFields,
  mode: FacultyFormMode,
): FacultyAssignmentPayload {
  const requiredHours = form.requiredHours ? Number(form.requiredHours) : null;

  if (mode === 'create') {
    return {
      designationId: form.designationId || undefined,
      requiredHours: requiredHours ?? undefined,
    };
  }

  return {
    designationId: form.designationId || null,
    requiredHours,
  };
}
