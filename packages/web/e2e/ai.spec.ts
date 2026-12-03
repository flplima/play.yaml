import { expect, test, type Page, type Route } from '@playwright/test';
import { getScore, openPanel, openStudio, openTab, setScore, TWO_TRACKS } from './helpers';

const AI = 'https://ai.example.test';
const GOOD = '      - "g5 _ e5 c5"';
// A compile error: `play:` can't sit inside a play list.
const WRONG = '      - play: "g5 _ e5 c5"';
const BROKEN = TWO_TRACKS.replace(GOOD, WRONG);
const BROKEN_LINE = BROKEN.split('\n').indexOf(WRONG) + 1;

const shot = async (page: Page, n: number) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ai-${n}.png` });
};

interface Sent {
  path: string;
  body: Record<string, unknown>;
}

const fulfill = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

/** Point the studio at a fake proxy; `answer` handles each POST. Returns what it was sent. */
async function mockAi(page: Page, answer: (route: Route, sent: Sent) => unknown, { consented = true } = {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.addInitScript(
    ([url, consent]) => {
      localStorage.setItem('play-yaml:ai-url', url);
      if (consent) localStorage.setItem('play.yaml:ai-consent', '1');
    },
    [AI, consented ? '1' : ''] as const,
  );
  await page.route(`${AI}/**`, async (route) => {
    const call = { path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() };
    sent.push(call);
    await answer(route, call);
  });
  return sent;
}

const fixAnswer = (text: string, budgetLeft = 0.9) => ({
  edits: [{ fromLine: BROKEN_LINE, toLine: BROKEN_LINE, text }],
  note: 'A stray play: key in the melody: removed it.',
  budgetLeft,
});

const fixButton = (page: Page) => page.getByRole('button', { name: 'Fix with AI' });

async function openBroken(page: Page): Promise<void> {
  await openStudio(page);
  await setScore(page, BROKEN);
  await expect(fixButton(page)).toBeVisible();
}

test('Fix with AI applies a fix that compiles, as one undo step', async ({ page }) => {
  const sent = await mockAi(page, (route) => fulfill(route, 200, fixAnswer(GOOD, 0.2)));
  await openBroken(page);
  await shot(page, 1);
  await fixButton(page).click();
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);
  await expect(page.getByText('AI: A stray play: key in the melody: removed it. · AI today: 20% left')).toBeVisible();
  await expect(fixButton(page)).toBeHidden();
  await shot(page, 2);

  expect(sent).toHaveLength(1);
  expect(sent[0].path).toBe('/v1/fix');
  expect(sent[0].body.score).toBe(BROKEN);
  expect(sent[0].body.recaptcha).toBe('');
  expect(sent[0].body.errors).toEqual([{ line: BROKEN_LINE, message: expect.stringContaining("can't change inside a play list") }]);

  await page.keyboard.press('Control+z');
  await expect.poll(() => getScore(page)).toBe(BROKEN);
});

test("a fix that doesn't compile changes nothing", async ({ page }) => {
  await mockAi(page, (route) => fulfill(route, 200, fixAnswer('      - repeat: 2')));
  await openBroken(page);
  await fixButton(page).click();
  await expect(page.getByText("AI's fix didn't compile: nothing changed")).toBeVisible();
  expect(await getScore(page)).toBe(BROKEN);
});

test('AI on a bar replaces only that bar, from the menu and the palette', async ({ page }) => {
  const sent = await mockAi(page, (route, { body }) =>
    fulfill(route, 200, { measure: body.action === 'vary' ? 'g5 f5 e5 c5' : 'g5 _ _ c5', note: 'Done.', budgetLeft: 0.8 }),
  );
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  await page.getByLabel('Track', { exact: true }).selectOption({ label: 'melody' });
  await page.getByRole('button', { name: 'Next bar' }).click();

  await page.getByRole('button', { name: 'AI', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Ornament' })).toBeVisible();
  await shot(page, 3);
  await page.getByRole('menuitem', { name: 'Vary' }).click();
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS.replace('g5 _ e5 c5', 'g5 f5 e5 c5'));
  await expect(page.getByText('AI: Done.')).toBeVisible();
  expect(sent[0].path).toBe('/v1/bar');
  expect(sent[0].body).toEqual({ score: TWO_TRACKS, track: 'melody', bar: 2, measure: 'g5 _ e5 c5', action: 'vary', recaptcha: '' });

  // The keys are back on the notes: one Ctrl+Z undoes it.
  await expect(page.getByRole('grid', { name: 'Notes of melody, bar 2' })).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);

  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').last().fill('AI simplify');
  await page.getByRole('option', { name: 'AI: simplify this bar' }).click();
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS.replace('g5 _ e5 c5', 'g5 _ _ c5'));
});

test("a bar that doesn't compile changes nothing", async ({ page }) => {
  await mockAi(page, (route) => fulfill(route, 200, { measure: 'c5 [d5', note: 'Done.', budgetLeft: 0.8 }));
  await openStudio(page);
  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Vary' }).click();
  await expect(page.getByText("AI's bar didn't compile: nothing changed")).toBeVisible();
  expect(await getScore(page)).toBe(TWO_TRACKS);
});

for (const [error, status, line] of [
  ['budget_spent', 429, 'AI is resting until tomorrow (daily budget spent)'],
  ['rate_limited', 429, 'AI is busy: try again in a while'],
  ['disabled', 503, 'AI is off for now'],
  ['forbidden', 403, "AI couldn't verify you're human: reload and try again"],
  ['upstream', 502, "AI didn't answer"],
] as const) {
  test(`a ${error} answer says so in the status`, async ({ page }) => {
    await mockAi(page, (route) => fulfill(route, status, { error, message: 'x' }));
    await openBroken(page);
    await fixButton(page).click();
    await expect(page.getByText(line, { exact: true })).toBeVisible();
    await expect(fixButton(page)).toBeEnabled();
    expect(await getScore(page)).toBe(BROKEN);
  });
}

test('a waiting request can be cancelled, by Escape or by Cancel', async ({ page }) => {
  const sent = await mockAi(page, () => {}); // never answers
  await openBroken(page);
  for (const [n, cancel] of [
    () => page.keyboard.press('Escape'),
    () => page.getByRole('button', { name: 'Cancel', exact: true }).click(),
  ].entries()) {
    await fixButton(page).click();
    await expect(fixButton(page)).toBeDisabled();
    await expect.poll(() => sent.length).toBe(n + 1);
    if (n === 0) await shot(page, 4);
    await cancel();
    await expect(page.getByText('AI cancelled')).toBeVisible();
    await expect(fixButton(page)).toBeEnabled();
  }
  expect(await getScore(page)).toBe(BROKEN);
});

test('consent is asked once, and refusing it sends nothing', async ({ page }) => {
  const sent = await mockAi(page, (route) => fulfill(route, 200, fixAnswer(GOOD)), { consented: false });
  await openBroken(page);
  const dialog = page.getByRole('dialog', { name: 'Use AI?' });
  await fixButton(page).click();
  await expect(dialog).toContainText('This sends your score to Claude (Anthropic) through the play.yaml AI proxy. Nothing is stored.');
  await shot(page, 5);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toHaveLength(0);

  await fixButton(page).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);

  await setScore(page, BROKEN);
  await fixButton(page).click();
  await expect.poll(() => sent.length).toBe(2);
  await expect(dialog).toBeHidden();
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('Fix with AI sits beside the error and applies', async ({ page }) => {
    await mockAi(page, (route) => fulfill(route, 200, fixAnswer(GOOD)));
    await openBroken(page);
    await shot(page, 6);
    await fixButton(page).click();
    await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);
  });
});

test('with no proxy configured there is no AI control', async ({ page }) => {
  await openStudio(page);
  await setScore(page, BROKEN);
  await expect(page.getByText("can't change inside a play list")).toBeVisible();
  await expect(fixButton(page)).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').last().fill('Fix errors with AI');
  await expect(page.getByRole('option', { name: /AI/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await setScore(page, TWO_TRACKS);
  await openTab(page, 'Editor');
  await openPanel(page, 'Notes');
  await expect(page.getByRole('button', { name: 'Next bar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
});
