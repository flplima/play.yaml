import { expect, test, type Page } from '@playwright/test';
import { getScore, openPanel, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

const SHOTS = process.env.SHOTS;

/** Open the Notes panel on a track and bar, through the panel's own track picker and bar buttons. */
async function openNotes(page: Page, track: string, bar: number): Promise<void> {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  await page.getByLabel('Track', { exact: true }).selectOption({ label: track });
  const label = page.getByText(/^Bar \d+ of \d+$/);
  for (let i = 1; i < bar; i++) await page.getByRole('button', { name: 'Next bar' }).click();
  await expect(label).toHaveText(`Bar ${bar} of 4`);
}

const line = (score: string, needle: string) => score.split('\n').find((l) => l.includes(needle))?.trim();

test('edit the notes of one bar: raise one, rest one, fill a rest, and undo', async ({ page }) => {
  await openNotes(page, 'melody', 2);
  const grid = page.getByRole('grid', { name: 'Notes of melody, bar 2' });
  await expect(grid.getByRole('button', { name: 'Note g5, beat 1' })).toBeVisible();

  // Select e5 and raise it a semitone.
  await grid.getByRole('button', { name: 'Note e5, beat 3' }).click();
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => line(await getScore(page), 'c5"') ).toBe('- "g5 _ f5 c5"');
  await expect(grid.getByRole('button', { name: 'Note f5, beat 3' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/note-editor-1.png` });

  // g5 (with its hold) becomes a rest.
  await grid.getByRole('button', { name: 'Note g5, beat 1' }).click();
  await page.keyboard.press('Delete');
  await expect.poll(async () => line(await getScore(page), 'f5 c5')).toBe('- "~ ~ f5 c5"');

  // A note goes where the rest is.
  await grid.getByRole('button', { name: 'Put A5 at beat 1' }).click();
  await expect.poll(async () => line(await getScore(page), 'f5 c5')).toBe('- "a5 ~ f5 c5"');
  await expect(grid.getByRole('button', { name: 'Note a5, beat 1' })).toBeVisible();

  // Ctrl+Z reaches the Code tab's history: back one step, then another.
  await grid.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => line(await getScore(page), 'f5 c5')).toBe('- "~ ~ f5 c5"');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => line(await getScore(page), 'f5 c5')).toBe('- "g5 _ f5 c5"');

  // Every other line is untouched.
  const score = await getScore(page);
  expect(score.replace('"g5 _ f5 c5"', '"g5 _ e5 c5"')).toBe(TWO_TRACKS);
});

test('a track without written octaves gets notes in its own octave, and drags move them', async ({ page }) => {
  await openNotes(page, 'bass', 1);
  const grid = page.getByRole('grid', { name: 'Notes of bass, bar 1' });

  await grid.getByRole('button', { name: 'Put E2 at beat 2' }).click();
  await expect.poll(async () => line(await getScore(page), 'g ~"')).toBe('- "c e g ~"');

  // Drag g two rows up: a.
  const g = grid.getByRole('button', { name: 'Note g, beat 3' });
  const box = (await g.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 2 * box.height - 4, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => line(await getScore(page), 'c e')).toBe('- "c e a ~"');

  // Split and join, by key.
  await grid.getByRole('button', { name: 'Note c, beat 1' }).click();
  await page.keyboard.press('j');
  await expect.poll(async () => line(await getScore(page), 'a ~"')).toBe('- "c _ a ~"');
  await page.keyboard.press('s');
  await expect.poll(async () => line(await getScore(page), 'a ~"')).toBe('- "c c a ~"');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/note-editor-2.png` });
});

test('chords and degrees show read-only, and the buttons move a note too', async ({ page }) => {
  await openStudio(page);
  await setScore(page, 'title: Read only\ntracks:\n  keys:\n    play:\n      - "[c e g] 1 ~ e"\n');
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  const grid = page.getByRole('grid', { name: 'Notes of keys, bar 1' });
  await grid.getByRole('button', { name: 'Read-only [c e g], beat 1' }).first().click();
  await expect(page.getByText('Chords, degrees and drum hits are read-only here')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Up a semitone' })).toBeDisabled();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Delete');
  await grid.getByRole('button', { name: 'Note e, beat 4' }).click();
  await page.getByRole('button', { name: 'Up a semitone' }).click();
  await expect.poll(async () => line(await getScore(page), '[c e g]')).toBe('- "[c e g] 1 ~ f"');
});
