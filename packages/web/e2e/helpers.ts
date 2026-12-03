import { expect, type Page } from '@playwright/test';

/** Open the studio and wait for the Code editor. */
export async function openStudio(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeVisible();
}

/** Replace the whole score with `text`, as if typed (one undo step). */
export async function setScore(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    const c = document.querySelector('.cm-content') as HTMLElement & { cmView?: { view: any }; cmTile?: { view: any } };
    const view = (c.cmView ?? c.cmTile)!.view;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } });
  }, text);
}

/** The score as the Code tab holds it. */
export async function getScore(page: Page): Promise<string> {
  return page.evaluate(() => {
    const c = document.querySelector('.cm-content') as HTMLElement & { cmView?: { view: any }; cmTile?: { view: any } };
    return (c.cmView ?? c.cmTile)!.view.state.doc.toString() as string;
  });
}

/** Switch a top-level tab: Code, Editor, Piano roll, Score, Harmony. */
export async function openTab(page: Page, name: string): Promise<void> {
  await page.getByRole('tab', { name, exact: true }).first().click();
}

/** Switch the Editor tab's bottom panel: Inspector, Mixer, Notes. */
export async function openPanel(page: Page, name: 'Inspector' | 'Mixer' | 'Notes'): Promise<void> {
  await page.getByRole('tablist', { name: 'Editor panel' }).getByRole('tab', { name, exact: true }).click();
}

/** A small two-track score, written for the tests. */
export const TWO_TRACKS = `title: E2E two tracks
tempo: 120
measure: 4/4
tracks:
  melody:
    preset: flute
    velocity: 90
    play:
      - "c5 d5 e5 f5"
      - "g5 _ e5 c5"
      - "d5 d5 e5 d5"
      - "c5 _ _ _"
  bass:
    preset: cello
    octave: 2
    play:
      - "c ~ g ~"
      - "c ~ e ~"
      - "g ~ g ~"
      - "c _ _ _"
`;
