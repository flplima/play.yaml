import { expect, test } from '@playwright/test';
import { getScore, openPanel, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

test('Code is the first tab and Editor the second', async ({ page }) => {
  await openStudio(page);
  const names = await page.getByRole('tablist').first().getByRole('tab').allTextContents();
  expect(names.slice(0, 2).map((n) => n.trim())).toEqual(['Code', 'Editor']);
});

test('the Editor tab shows a row per track and its three panels', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await expect(page.getByText('melody', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('bass', { exact: true }).first()).toBeVisible();
  for (const panel of ['Mixer', 'Notes', 'Inspector'] as const) {
    await openPanel(page, panel);
    await expect(page.getByRole('tab', { name: panel, exact: true, selected: true })).toBeVisible();
  }
  expect(await getScore(page)).toBe(TWO_TRACKS);
});
