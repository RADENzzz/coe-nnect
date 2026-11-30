import {
  mergeFieldError,
  type FieldError,
} from '../../../components/ui/form-errors.ts';

export interface ProspectusFormValues {
  programId: string;
  subjectId: string;
  yearLevel: string | number;
  semester: string;
}

function numberValue(value: string | number): number {
  if (typeof value === 'string' && !value.trim()) return NaN;
  return Number(value);
}

function inRange(value: string | number, min: number, max: number): boolean {
  const number = numberValue(value);
  return Number.isFinite(number) && number >= min && number <= max;
}

/** Report every invalid prospectus field at once, in form order. */
export function validateProspectusForm(
  input: ProspectusFormValues,
): FieldError[] {
  const errors: FieldError[] = [];

  if (!String(input.programId).trim()) {
    errors.push({ field: 'programId', message: 'Choose a program.' });
  }
  if (!String(input.subjectId).trim()) {
    errors.push({ field: 'subjectId', message: 'Choose a subject.' });
  }
  if (!inRange(input.yearLevel, 1, 6)) {
    errors.push({ field: 'yearLevel', message: 'Choose a year level between 1 and 6.' });
  }
  if (!String(input.semester).trim()) {
    errors.push({ field: 'semester', message: 'Choose a semester.' });
  }

  return errors;
}

/** Add the duplicate-slot error without dropping other validation problems. */
export function withDuplicateSubjectError(
  problems: FieldError[],
  isDuplicate: boolean,
): FieldError[] {
  if (!isDuplicate) return problems;
  return mergeFieldError(
    problems,
    'subjectId',
    'This subject is already mapped to this slot',
  );
}
