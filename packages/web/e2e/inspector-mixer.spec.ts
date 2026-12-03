import { expect, test, type Locator, type Page } from '@playwright/test';
import { getScore, openPanel, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

const SHOTS = process.env.SHOTS;

async function open(page: Page, score = TWO_TRACKS) {
  await openStudio(page);
  await setScore(page, score);
  await openTab(page, 'Editor');
}

/** The timeline's row for a track. */
const row = (page: Page, name: string) => page.locator(`[data-row="${name}"]`);
const strip = (page: Page, name: string) => page.locator(`[data-strip="${name}"]`);

async function drag(page: Page, target: Locator, dx: number, dy: number, release = true) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  if (release) await page.mouse.up();
}

async function pick(page: Page, track: string) {
  await row(page, track).getByTitle(`Inspect ${track}`).click();
}

test('turning the velocity knob writes the track velocity, once, on release', async ({ page }) => {
  await open(page);
  await pick(page, 'melody');
  const knob = page.getByRole('slider', { name: 'velocity knob' });
  await expect(knob).toHaveAttribute('aria-valuenow', '90');
  // 30 px up at 3 px a step.
  await drag(page, knob, 0, -30, false);
  await expect(knob).toHaveAttribute('aria-valuenow', '100');
  expect(await getScore(page)).toBe(TWO_TRACKS);
  await page.mouse.up();
  expect(await getScore(page)).toBe(TWO_TRACKS.replace('velocity: 90', 'velocity: 100'));
  // Sideways turns it too.
  await drag(page, knob, -15, 0);
  expect(await getScore(page)).toContain('velocity: 95');
});

test('knob keys and wheel step, and double-click goes back to inherited', async ({ page }) => {
  await open(page);
  await pick(page, 'bass');
  const gate = page.getByRole('slider', { name: 'gate knob' });
  await expect(gate).toHaveAttribute('aria-valuetext', '0.9, default');
  await gate.focus();
  await page.keyboard.press('ArrowUp');
  expect(await getScore(page)).toContain('gate: 0.91');
  await expect(gate).toHaveAttribute('aria-valuetext', '0.91, own');

  const rubato = page.getByRole('slider', { name: 'rubato knob' });
  await rubato.hover();
  await page.mouse.wheel(0, -100);
  // One at a time: Chrome merges wheel events that arrive together.
  await expect(rubato).toHaveAttribute('aria-valuenow', '0.05');
  await page.mouse.wheel(0, -100);
  await expect(rubato).toHaveAttribute('aria-valuenow', '0.1');
  await expect.poll(() => getScore(page)).toContain('rubato: 0.1');

  const humanize = page.getByRole('slider', { name: 'humanize knob' });
  await expect(humanize).toHaveAttribute('aria-valuetext', 'off, default');
  await drag(page, humanize, 0, -32);
  expect(await getScore(page)).toContain('humanize: 0.2');

  for (const knob of [gate, rubato, humanize]) await knob.dblclick();
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);
});

test('a knob the set: line decides does not turn', async ({ page }) => {
  const score = TWO_TRACKS.replace('    velocity: 90\n', '    set: "velocity 70"\n');
  await open(page, score);
  await pick(page, 'melody');
  const knob = page.getByRole('slider', { name: 'velocity knob' });
  await expect(knob).toHaveAttribute('aria-disabled', 'true');
  await drag(page, knob, 0, -30);
  expect(await getScore(page)).toBe(score);
});

test('the mixer has a strip per track and its fader writes velocity on release', async ({ page }) => {
  await open(page);
  await openPanel(page, 'Mixer');
  await expect(page.locator('[data-strip]')).toHaveCount(3); // song, melody, bass
  const bass = page.getByRole('slider', { name: 'bass velocity' });
  await expect(bass).toHaveAttribute('aria-valuetext', /default/);
  const before = Number(await bass.getAttribute('aria-valuenow'));

  await drag(page, bass, 0, -20, false);
  expect(await getScore(page)).toBe(TWO_TRACKS);
  await page.mouse.up();
  const text = await getScore(page);
  const written = Number(/ {2}bass:\n(?: {4}.*\n| {6}.*\n)*? {4}velocity: (\d+)/.exec(text)?.[1]);
  expect(written).toBeGreaterThan(before);
  await expect(strip(page, 'bass').locator('[data-value]')).toHaveText(String(written));
  await expect(strip(page, 'melody').locator('[data-value]')).toHaveText('90');

  await page.getByRole('button', { name: 'Inherit bass velocity' }).click();
  expect(await getScore(page)).toBe(TWO_TRACKS);

  await strip(page, 'bass').getByTitle('Inspect bass').click();
  await openPanel(page, 'Inspector');
  await expect(page.getByRole('heading', { name: /bass/ })).toBeVisible();
});

test('solo and mute are shared between the mixer and the timeline', async ({ page }) => {
  await open(page);
  await openPanel(page, 'Mixer');
  const rowSolo = row(page, 'melody').getByRole('button', { name: 'S', exact: true });
  const stripSolo = strip(page, 'melody').getByRole('button', { name: 'S', exact: true });
  await stripSolo.click();
  await expect(rowSolo).toHaveAttribute('aria-pressed', 'true');
  await expect(stripSolo).toHaveAttribute('aria-pressed', 'true');
  // The reverse: the timeline's buttons light the strip's.
  await rowSolo.click();
  await expect(stripSolo).toHaveAttribute('aria-pressed', 'false');
  await row(page, 'bass').getByRole('button', { name: 'M', exact: true }).click();
  await expect(strip(page, 'bass').getByRole('button', { name: 'M', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

test('a half-typed score does not break either panel', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  await pick(page, 'bass');
  await setScore(page, 'tracks: [');
  await expect(page.getByText('No track "bass" in this score.')).toBeVisible();
  await openPanel(page, 'Mixer');
  await expect(page.locator('[data-strip]')).toHaveCount(1); // the song itself
  await setScore(page, TWO_TRACKS);
  await expect(page.locator('[data-strip]')).toHaveCount(3);
  expect(errors).toEqual([]);
});

const NESTED = `title: E2E nested
tempo: 96
velocity: 84
tracks:
  piano:
    preset: piano
    tracks:
      right:
        octave: 5
        play: "1 3 5 3"
      left:
        octave: 3
        velocity: 60
        play: "1 ~ 5 ~"
  flute:
    preset: flute
    play: "5 _ 3 _"
  cello:
    preset: cello
    octave: 2
    velocity: 100
    play: "1 _ _ _"
`;

test('on a phone the strips are wide enough, scroll sideways and group nested tracks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, NESTED);
  await openPanel(page, 'Mixer');
  await expect(page.locator('[data-strip]')).toHaveCount(6);
  await expect(strip(page, 'left')).toContainText('↳ in piano');
  expect((await strip(page, 'left').boundingBox())!.width).toBeGreaterThanOrEqual(64);
  const solo = (await strip(page, 'piano').getByRole('button', { name: 'S', exact: true }).boundingBox())!;
  expect(solo.height).toBeGreaterThanOrEqual(32);
  const mixer = page.getByRole('group', { name: 'Mixer' });
  expect(await mixer.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test('screenshots for the docs', async ({ page }) => {
  test.skip(!process.env.SHOTS, 'set SHOTS=1 to take them');
  await open(page, NESTED);
  await pick(page, 'left');
  await expect(page.getByRole('slider', { name: 'velocity knob' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/inspector-mixer-1.png` });
  await openPanel(page, 'Mixer');
  await strip(page, 'flute').getByRole('button', { name: 'S', exact: true }).click();
  await page.screenshot({ path: `${SHOTS}/inspector-mixer-2.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/inspector-mixer-phone.png` });
  await openPanel(page, 'Inspector');
  await page.screenshot({ path: `${SHOTS}/inspector-mixer-phone-knobs.png` });
});
