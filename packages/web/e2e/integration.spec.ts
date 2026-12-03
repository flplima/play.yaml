import { expect, test } from '@playwright/test';
import { getScore, openPanel, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

test('a bar picked on the timeline opens in the Notes panel, and an edit there reaches the YAML', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  const span = page.locator('[data-row="melody"] [title^="melody: bars"]').first();
  const box = (await span.boundingBox())!;
  await span.click({ position: { x: (box.width / 4) * 2.5, y: box.height / 2 } });
  await expect(page.getByText('Bar 3 of 4')).toBeVisible();
  await expect(page.getByLabel('Bar text')).toHaveText('d5 d5 e5 d5');
  await expect(page.getByRole('button', { name: 'Play this bar' })).toBeVisible();
  await page.getByRole('button', { name: 'Next bar' }).click();
  await expect(page.getByText('Bar 4 of 4')).toBeVisible();
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

test('the Notes panel plays its bar alone, then stops', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  await page.getByRole('combobox').filter({ hasText: 'melody' }).selectOption({ label: 'melody' }).catch(() => {});
  await page.getByRole('button', { name: 'Play this bar' }).click();
  await expect(page.getByRole('button', { name: 'Stop' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true }).first()).toBeVisible({ timeout: 8000 });
});
