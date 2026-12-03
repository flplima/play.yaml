import { expect, test, type Page } from '@playwright/test';
import { getScore, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

const SHOTS = process.env.SHOTS;

/** The melody's bars (one span: it sounds in all four), and where bar `n` (0-based) is in it. */
async function melodyBar(page: Page, n: number) {
  const span = page.locator('[data-row="melody"] [title^="melody: bars"]').first();
  const box = (await span.boundingBox())!;
  const px = box.width / 4;
  return { span, position: { x: px * n + px / 2, y: box.height / 2 } };
}

async function openEditor(page: Page) {
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await expect(page.locator('[data-row="melody"]')).toBeVisible();
}

test('each row draws its track\'s notes inside its bars', async ({ page }) => {
  await openEditor(page);
  for (const [row, count] of [['melody', 12], ['bass', 7]] as const) {
    const canvas = page.locator(`[data-row="${row}"] canvas[data-notes]`);
    await expect(canvas).toHaveAttribute('data-notes', String(count));
    const painted = await canvas.evaluate((c: HTMLCanvasElement) => {
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
      return n;
    });
    expect(painted).toBeGreaterThan(50);
  }
  if (process.env.SHOTS) await page.screenshot({ path: `${SHOTS}/timeline-rows-1.png` });
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

test('clicking a bar picks it, and a double-click plays it alone, then stops', async ({ page }) => {
  await openEditor(page);
  const row = page.locator('[data-row="melody"]');
  const { span, position } = await melodyBar(page, 1);
  await span.click({ position });
  await expect(row).toHaveAttribute('data-picked-bar', '1');
  await expect(row.locator('[data-picked]')).toBeVisible();
  // With a mouse, the double-click plays it: no button over the bar.
  await expect(page.getByRole('button', { name: 'Hear bar 2 of melody alone' })).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${SHOTS}/timeline-rows-2.png` });

  // One bar at 120 bpm: two seconds, then it stops by itself.
  await span.dblclick({ position });
  const stop = page.getByRole('button', { name: 'Stop', exact: true }).first();
  await expect(stop).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Play', exact: true }).first()).toBeVisible({ timeout: 10_000 });
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test('a tap picks a bar and its play button auditions it', async ({ page }) => {
    await openEditor(page);
    const row = page.locator('[data-row="melody"]');
    const { span, position } = await melodyBar(page, 3);
    await span.tap({ position });
    await expect(row).toHaveAttribute('data-picked-bar', '3');
    const hear = page.getByRole('button', { name: 'Hear bar 4 of melody alone' });
    const box = (await hear.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(32);
    await hear.tap();
    await expect(page.getByRole('button', { name: 'Stop', exact: true }).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Play', exact: true }).first()).toBeVisible({ timeout: 10_000 });
    // The mixer's mute and solo were not touched: nothing reads muted.
    await expect(page.getByText(/muted ×/)).toHaveCount(0);
    expect(await getScore(page)).toBe(TWO_TRACKS);
  });
});

test('screenshot: the default example on the timeline', async ({ page }) => {
  test.skip(!process.env.SHOTS, 'only for the docs screenshots');
  await openStudio(page);
  await openTab(page, 'Editor');
  await expect(page.locator('canvas[data-notes]').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/timeline-rows-3.png` });
});
