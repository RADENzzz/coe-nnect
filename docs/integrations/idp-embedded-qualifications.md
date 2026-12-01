# Embedded IDP qualifications in roster pull

## Context

The IDP lead confirmed that `GET /faculty` can return each faculty record with an embedded `qualifications` array:

```json
{
  "wmsu_id": "CPE-010",
  "first_name": "Gajilsantos",
  "last_name": "Member",
  "department_code": "CPE",
  "is_active": true,
  "qualifications": [
    { "subject_code": "CPE 101", "subject_name": "Programming I" },
    { "subject_code": "TEST", "subject_name": "tsetsts" }
  ]
}
```

CoE-NNECT currently ignores that array. The roster pull calls `GET /faculty`, then calls `GET /faculty/{key}/qualifications` once for every eligible faculty.

## Decision

Consume embedded qualifications in the **Pattern A roster pull only**. The Pattern C inbox push remains identity-only.

When a pulled faculty record has an actual `qualifications` array, use that array and skip the separate qualification call for that faculty. An empty array means the faculty has no embedded qualifications to add. When the field is missing, null, or not an array, keep the existing separate-call fallback.

Qualification handling stays additive. Existing qualification rows are never removed, and a faculty/subject pair that already exists is left untouched, including locally created rows. Unknown `subject_code` values still add an `unknown_subject` entry to the sync summary. `subject_name` is ignored; matching is by `subject_code` only.

## Changes

- Extend `IdpFacultyRecord` with optional embedded `qualifications`, and allow `subject_name` on the qualification wire type.
- Keep an association between each applied faculty entity and its source IDP record in `applyRoster` so the sync loop can read the embedded array.
- Split qualification fetching from qualification row application. The row application logic stays unchanged: normalize `subject_code`, resolve it through `subject.subjectCode`, skip existing pairs, and count newly added IDP-owned rows.
- Change the Pattern A qualification loop to use embedded rows when present, otherwise call `listQualifications` as before.
- Update `docs/integrations/idp.md` so the qualification sync description and open items reflect the embedded array and separate-endpoint fallback.

## Tests

In `apps/backend/test/idp.service.spec.ts`:

- Embedded qualifications are applied, `subject_name` is ignored, unknown codes are reported, and `listQualifications` is not called.
- An empty embedded array adds no qualifications and does not call `listQualifications`.
- Missing `qualifications` still falls back to `listQualifications`, preserving the existing test behavior.

## Non-goals

- No Pattern C inbox or faculty-change webhook handling for qualifications.
- No removal or replacement of existing qualification rows.
- No local subject creation from `subject_name`.
- No changes to the frontend or database schema.
