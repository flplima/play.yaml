import { expect, test, type Page } from '@playwright/test';
import { getScore, openStudio, setScore, TWO_TRACKS } from './helpers';

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const search = (page: Page) => palette(page).getByRole('combobox');
const option = (page: Page, name: string | RegExp) => palette(page).getByRole('option', { name });
const selected = (page: Page) => palette(page).getByRole('option', { selected: true });
const shot = async (page: Page, n: number) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/palette-${n}.png` });
};

async function openFromEditor(page: Page) {
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+k');
  await expect(search(page)).toBeFocused();
}

test('Ctrl+K from the Code editor filters, and Enter runs the command', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openFromEditor(page);
  await expect(palette(page)).toHaveAttribute('aria-modal', 'true');
  const listId = await search(page).getAttribute('aria-controls');
  await expect(page.locator(`[id="${listId}"]`)).toHaveAttribute('role', 'listbox');
  await expect(option(page, /Play from the cursor/)).toContainText('Ctrl+Enter');
  await shot(page, 1);
  await search(page).fill('piano');
  await expect(selected(page)).toHaveText('Show Piano roll tab');
  await shot(page, 2);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Piano roll', selected: true })).toBeVisible();
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

test('an example score opens by name, and is then listed as recently used', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openFromEditor(page);
  await search(page).fill('fur elise');
  await expect(selected(page)).toContainText('Open example:');
  await page.keyboard.press('Enter');
  await expect.poll(() => getScore(page)).not.toBe(TWO_TRACKS);
  expect(await getScore(page)).toMatch(/title:.*Elise/);
  await page.keyboard.press('Control+k');
  await expect(palette(page).getByText('Recently used')).toBeVisible();
  await expect(palette(page).getByRole('option').first()).toContainText('Elise');
  await expect(selected(page)).toContainText('Elise');
});

test('Escape and Ctrl+K close it, focus returns to the editor and the text is untouched', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  for (const key of ['Escape', 'Control+k']) {
    await openFromEditor(page);
    // Focus is trapped.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true);
    }
    await search(page).focus();
    await page.keyboard.press(key);
    await expect(palette(page)).toBeHidden();
    await expect(page.locator('.cm-content')).toBeFocused();
  }
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

test('arrows move, the mouse runs, and transport commands follow the playback', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await page.getByRole('button', { name: 'Command palette' }).click();
  await expect(selected(page)).toContainText('Play');
  const first = await selected(page).textContent();
  await page.keyboard.press('ArrowDown');
  await expect(selected(page)).not.toHaveText(first!);
  await page.keyboard.press('ArrowUp');
  await expect(selected(page)).toHaveText(first!);
  await option(page, /^Play\s*Space$/).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

  await page.keyboard.press('Control+k');
  await search(page).fill('pause');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();

  await page.keyboard.press('Control+k');
  await search(page).fill('stop');
  await expect(selected(page)).toContainText('Ctrl+.');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeHidden();

  await page.keyboard.press('Control+k');
  await search(page).fill('zzzz');
  await expect(palette(page).getByText('No matching command')).toBeVisible();
});

test('undo, the side panel and the editor focus work from the palette', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  const run = async (query: string) => {
    await page.keyboard.press('Control+k');
    await search(page).fill(query);
    await page.keyboard.press('Enter');
    await expect(palette(page)).toBeHidden();
  };
  await run('undo');
  await expect.poll(() => getScore(page)).not.toBe(TWO_TRACKS);
  await run('redo');
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);
  await run('side panel');
  await expect(page.locator('aside')).toBeHidden();
  await run('show editor tab');
  await run('focus code');
  await expect(page.locator('.cm-content')).toBeFocused();
  const download = page.waitForEvent('download');
  await run('midi');
  expect((await download).suggestedFilename()).toBe('E2E-two-tracks.mid');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the More sheet opens the palette, and a tap runs a command', async ({ page }) => {
    await openStudio(page);
    await page.getByRole('button', { name: 'More' }).tap();
    await page.getByRole('button', { name: /^Commands/ }).tap();
    await expect(search(page)).toBeFocused();
    await search(page).fill('harmony');
    const item = option(page, 'Show Harmony tab');
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(32);
    await shot(page, 3);
    await item.tap();
    await expect(palette(page)).toBeHidden();
    await expect(page.getByRole('tab', { name: 'Harmony', selected: true })).toBeVisible();
  });
});
