import { expect, test, type Page } from '@playwright/test';
import { getScore, openStudio, openTab, setScore } from './helpers';

/** A tempo change, a ritardando, a crescendo and a bow glide, written for these tests. */
const SCORE = `title: E2E lanes
tempo: 120
measure: 4/4
tracks:
  melody:
    preset: violin
    velocity: 48
    play:
      - set: crescendo to fortissimo over 2
      - "c5 d5 e5 f5"
      - "g5 a5 b5 c6"
      - set: tempo 90, sul tasto
      - "c6 b5 a5 g5"
      - set: ritardando to 60 over 1, sul ponticello over 1
      - "f5 e5 d5 c5"
      - "c5 _ _ _"
  bass:
    preset: cello
    velocity: 80
    play:
      - "c3 ~ g2 ~"
      - "c3 ~ g2 ~"
      - "c3 ~ g2 ~"
      - "c3 ~ g2 ~"
      - "c3 _ _ _"
`;

const lane = (page: Page, name: string) => page.locator(`[data-lane="${name}"]`);
const trackName = (page: Page, name: string) => page.locator(`[data-row="${name}"]`).getByTitle(`Inspect ${name}`);

async function open(page: Page): Promise<void> {
  await openStudio(page);
  await setScore(page, SCORE);
  await openTab(page, 'Editor');
}

test('the tempo lane prints the tempo at each change', async ({ page }) => {
  await open(page);
  const tempo = lane(page, 'tempo');
  await expect(tempo).toContainText('tempo');
  for (const bpm of ['120', '90', '60']) await expect(tempo.getByText(bpm, { exact: true })).toBeVisible();
  await expect(tempo.locator('[data-curve]')).toHaveCount(1);
});

test('selecting a track shows what changes in it, and closing hides it', async ({ page }) => {
  await open(page);
  await expect(lane(page, 'velocity')).toHaveCount(0);

  await trackName(page, 'melody').click();
  await expect(lane(page, 'velocity')).toContainText('48–112');
  await expect(lane(page, 'bow')).toBeVisible();
  if (process.env.SHOTS) {
    await lane(page, 'bow').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/lanes-1.png` });
  }

  // The bass changes nothing, so it has no lanes of its own.
  await trackName(page, 'bass').click();
  await expect(lane(page, 'velocity')).toHaveCount(0);

  await trackName(page, 'melody').click();
  await page.getByRole('button', { name: 'Close the curves of melody' }).click();
  await expect(lane(page, 'velocity')).toHaveCount(0);
  await expect(lane(page, 'tempo')).toBeVisible();
  expect(await getScore(page)).toBe(SCORE);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the lanes fit and the close button is big enough to tap', async ({ page }) => {
    await open(page);
    await expect(lane(page, 'tempo')).toBeVisible();
    await trackName(page, 'melody').click();
    const close = page.getByRole('button', { name: 'Close the curves of melody' });
    const box = (await close.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(32);
    expect(box.height).toBeGreaterThanOrEqual(32);
    await close.click();
    await expect(lane(page, 'velocity')).toHaveCount(0);
  });
});
