import { expect, test } from '@playwright/test';

import { e2eState, gotoApp, loginAs } from './helpers';

/**
 * The catalog picker must add exactly the subjects selected by the
 * prospectus-derived filters, then support explicit removal without touching
 * the seeded first qualification.
 */
test('dean adds all matching prospectus subjects and removes one', async ({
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
  await details.getByRole('button', { name: /Qualifications/ }).click();

  const modal = page.getByRole('dialog', { name: 'Subject Qualifications' });
  await expect(modal).toBeVisible();

  const availablePane = modal
    .locator('section')
    .filter({
      has: page.getByRole('heading', {
        name: 'Available subjects',
        exact: true,
      }),
    })
    .first();
  const qualifiedPane = modal
    .locator('section')
    .filter({
      has: page.getByRole('heading', {
        name: 'Qualified subjects',
        exact: true,
      }),
    })
    .first();

  await availablePane.getByLabel('Year level filter').selectOption('1');
  await availablePane.getByLabel('Term filter').selectOption('1st');

  await expect(
    availablePane.getByRole('checkbox', { name: `Select ${state.secondSubjectCode}` }),
  ).toBeVisible();
  await expect(
    qualifiedPane.getByRole('cell', { name: state.secondSubjectCode, exact: true }),
  ).toHaveCount(0);

  const addResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/qualifications/bulk-add') &&
      response.request().method() === 'POST',
    { timeout: 30_000 },
  );
  await modal.getByRole('button', { name: /Add all matching/ }).click();
  const added = await addResponse;
  expect(added.ok(), await added.text()).toBeTruthy();

  await expect(
    qualifiedPane.getByRole('cell', { name: state.secondSubjectCode, exact: true }),
  ).toBeVisible();
  await expect(
    availablePane.getByRole('checkbox', { name: `Select ${state.secondSubjectCode}` }),
  ).toHaveCount(0);

  await qualifiedPane
    .getByRole('checkbox', { name: `Select ${state.secondSubjectCode}` })
    .check();
  await modal.getByRole('button', { name: /Remove selected/ }).click();

  const confirm = page.getByRole('dialog', { name: 'Remove qualifications?' });
  await expect(confirm).toBeVisible();
  const removeResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/qualifications/bulk-delete') &&
      response.request().method() === 'POST',
    { timeout: 30_000 },
  );
  await confirm.getByRole('button', { name: 'Remove 1', exact: true }).click();
  const removed = await removeResponse;
  expect(removed.ok(), await removed.text()).toBeTruthy();

  await expect(
    qualifiedPane.getByRole('cell', { name: state.secondSubjectCode, exact: true }),
  ).toHaveCount(0);
});
