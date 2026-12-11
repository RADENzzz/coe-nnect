import { expect, test } from '@playwright/test';

import { e2eState, gotoApp, loginAs } from './helpers';

/**
 * Qualifications are supplied by the IDP and must not surface on the Faculty
 * page. Opening a faculty member's details should offer preferences and
 * unavailability records only — no qualifications entry point or wording.
 */
test('dean sees no qualification controls in faculty details', async ({
  page,
}) => {
  const state = e2eState();
  const fullName = `${state.facultyLastName}, ${state.facultyFirstName}`;

  await loginAs(page, 'dean');
  await gotoApp(page, '/dean/faculty');

  const facultyRow = page.getByRole('row').filter({ hasText: fullName }).first();
  await expect(facultyRow).toBeVisible();
  await facultyRow.click();

  const details = page.getByRole('dialog', {
    name: `Faculty details: ${fullName}`,
  });
  await expect(details).toBeVisible();
  await details.getByRole('button', { name: /Records/ }).click();

  await expect(
    details.getByRole('button', { name: /Qualifications/ }),
  ).toHaveCount(0);
  await expect(details).not.toContainText(/qualifications/i);
});
