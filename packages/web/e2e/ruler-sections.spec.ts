import { expect, test, type Page } from '@playwright/test';
import { getScore, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

const SHOTS = process.env.SHOTS;

/** Three sections that each play once: intro (1 bar), verse (2 bars), chorus (1 bar). */
const FORM = `title: E2E form
tempo: 120
tracks:
  sax: { preset: flute }
sections:
  # the opening
  intro:
    loop: false
    sax: { play: ["c d e f"] }

  verse:
    loop: false
    sax: { play: ["g a b c", "c b a g"] } # two bars

  chorus:
    loop: false
    sax: { play: ["e _ _ _"] }
`;

/** The page x of the middle of bar `bar` (1-based) on the ruler. */
async function barX(page: Page, bar: number, bars: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
  const px = (box.width - 12) / bars;
  return { x: box.x + (bar - 0.5) * px, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

async function practiceLoop(page: Page): Promise<{ on: boolean; from: string; to: string }> {
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  const on = (await page.getByRole('button', { name: 'Loop bars' }).getAttribute('aria-pressed')) === 'true';
  const from = await page.getByLabel('Loop from bar').inputValue();
  const to = await page.getByLabel('Loop to bar').inputValue();
  await page.keyboard.press('Escape');
  return { on, from, to };
}

test('dragging on the ruler sets the practice loop; its edges move it and × clears it', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await drag(page, await barX(page, 2, 4), await barX(page, 3, 4));
  await expect(page.getByRole('img', { name: 'Loop bars 2 to 3' })).toBeVisible();
  expect(await practiceLoop(page)).toEqual({ on: true, from: '2', to: '3' });

  // The end edge sits on bar 3's right line: drag it to bar 4.
  const end = (await page.getByLabel('Loop end: drag to move it').boundingBox())!;
  await drag(page, { x: end.x + end.width / 2, y: end.y + end.height / 2 }, await barX(page, 4, 4));
  await expect(page.getByRole('img', { name: 'Loop bars 2 to 4' })).toBeVisible();
  expect(await practiceLoop(page)).toEqual({ on: true, from: '2', to: '4' });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ruler-sections-1.png` });

  // A plain click inside the loop seeks and leaves the loop alone (one outside it turns it off, as before).
  const b1 = await barX(page, 3, 4);
  await page.mouse.click(b1.x, b1.y);
  await expect(page.getByRole('img', { name: 'Loop bars 2 to 4' })).toBeVisible();

  await page.getByRole('button', { name: 'Clear the loop' }).click();
  await expect(page.locator('[data-loop-band]')).toHaveCount(0);
  expect((await practiceLoop(page)).on).toBe(false);
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

const section = (page: Page, name: string) => page.locator(`[data-section="${name}"]`).first();

async function center(page: Page, name: string, at = 0.5) {
  const box = (await section(page, name).boundingBox())!;
  return { x: box.x + box.width * at, y: box.y + box.height / 2 };
}

async function undo(page: Page) {
  await section(page, 'intro').focus();
  await page.keyboard.press('Control+z');
}

test('a section dragged in the lane moves in the form, and Ctrl+Z puts it back', async ({ page }) => {
  await openStudio(page);
  await setScore(page, FORM);
  await openTab(page, 'Editor');
  await expect(section(page, 'chorus')).toBeVisible();
  await drag(page, await center(page, 'chorus'), await center(page, 'intro', 0.2));
  expect(await getScore(page)).toBe(`title: E2E form
tempo: 120
tracks:
  sax: { preset: flute }
sections:
  chorus:
    loop: false
    sax: { play: ["e _ _ _"] }

  # the opening
  intro:
    loop: false
    sax: { play: ["c d e f"] }

  verse:
    loop: false
    sax: { play: ["g a b c", "c b a g"] } # two bars
`);
  await expect(page.getByText('Moved chorus to the start')).toBeVisible();
  await undo(page);
  await expect.poll(() => getScore(page)).toBe(FORM);
});

test('the section menu moves, duplicates and deletes a section, one undo step each', async ({ page }) => {
  await openStudio(page);
  await setScore(page, FORM);
  await openTab(page, 'Editor');
  const menu = page.getByRole('group', { name: 'Section intro' });

  await section(page, 'intro').click();
  await menu.getByRole('button', { name: 'Later' }).click();
  expect(await getScore(page)).toBe(FORM.replace('  # the opening\n  intro:\n    loop: false\n    sax: { play: ["c d e f"] }\n\n  verse:\n    loop: false\n    sax: { play: ["g a b c", "c b a g"] } # two bars\n',
    '  verse:\n    loop: false\n    sax: { play: ["g a b c", "c b a g"] } # two bars\n\n  # the opening\n  intro:\n    loop: false\n    sax: { play: ["c d e f"] }\n'));
  await expect(page.getByText('Moved intro after verse')).toBeVisible();
  await undo(page);
  await expect.poll(() => getScore(page)).toBe(FORM);

  await section(page, 'intro').click();
  await menu.getByRole('button', { name: 'Duplicate' }).click();
  expect(await getScore(page)).toBe(FORM.replace('    sax: { play: ["c d e f"] }\n\n', '    sax: { play: ["c d e f"] }\n\n  intro-2:\n    loop: false\n    sax: { play: ["c d e f"] }\n\n'));
  await expect(page.getByText('Duplicated intro as intro-2')).toBeVisible();
  await expect(section(page, 'intro-2')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ruler-sections-2.png` });
  await undo(page);
  await expect.poll(() => getScore(page)).toBe(FORM);

  await section(page, 'verse').click();
  await page.getByRole('group', { name: 'Section verse' }).getByRole('button', { name: 'Delete' }).click();
  expect(await getScore(page)).toBe(FORM.replace('  verse:\n    loop: false\n    sax: { play: ["g a b c", "c b a g"] } # two bars\n', ''));
  await expect(page.getByText('Deleted verse')).toBeVisible();
  await expect(page.locator('[data-section="verse"]')).toHaveCount(0);
  await undo(page);
  await expect.poll(() => getScore(page)).toBe(FORM);
});

test('a score without sections has no sections lane', async ({ page }) => {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await expect(page.locator('[data-timeline-ruler]')).toBeVisible();
  await expect(page.locator('[data-sections-lane]')).toHaveCount(0);
});
