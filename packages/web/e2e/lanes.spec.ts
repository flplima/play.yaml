import { expect, test, type Page } from '@playwright/test';
import { openStudio, openTab, setScore } from './helpers';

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
