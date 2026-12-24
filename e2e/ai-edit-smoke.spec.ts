import { expect, test } from '@playwright/test';
import { enableTestAi, openAi } from './helpers/ai';

test('create a design with no project open, then edit it with AI', async ({
  page,
}) => {
  await page.goto('/');
  await enableTestAi(page);

  // A new design creates its own project, so it must work from the
  // empty workspace.
  await openAi(page, 'Create or edit with AI…');
  const templateDialog = page.getByRole('dialog', {
    name: 'Design with AI',
  });
  await templateDialog
    .getByRole('textbox')
    .first()
    .fill('Streamed launch card');
  await templateDialog.getByRole('button', { name: 'Generate' }).click();
  await expect(templateDialog).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Streamed launch card' }),
  ).toBeVisible();

  await openAi(page, 'Create or edit with AI…');
  const editDialog = page.getByRole('dialog', { name: 'Design with AI' });
  // With a design open, editing it comes first; a new one is a click away.
  await expect(
    editDialog.getByRole('radio', { name: 'Edit this artboard' }),
  ).toBeChecked();
  await editDialog.getByRole('radio', { name: 'New design' }).click();
  await expect(
    editDialog.getByRole('button', { name: 'Generate' }),
  ).toBeVisible();
  await editDialog.getByRole('radio', { name: 'Edit this artboard' }).click();
  await editDialog.getByRole('textbox').fill('Rename the first layer');
  await editDialog.getByRole('button', { name: 'Apply' }).click();
  await expect(editDialog.getByText('Renamed the first layer.')).toBeVisible();

  await editDialog.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('tab', { name: 'Layers' }).click();
  const layers = page.getByRole('tabpanel');
  await expect(
    layers.getByRole('button', { name: 'AI renamed layer' }),
  ).toBeVisible();

  // The whole edit is a single undo step.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(
    layers.getByRole('button', { name: 'AI renamed layer' }),
  ).toHaveCount(0);
});
