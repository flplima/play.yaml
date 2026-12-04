import { expect, test, type Page } from '@playwright/test';
import { getScore, openStudio, setScore, TWO_TRACKS } from './helpers';

const FILE = TWO_TRACKS.replace('E2E two tracks', 'My own file');

/**
 * Stand in for the browser's file picker with one in-memory file. `writes` is
 * what was saved to it. A write waits while `hold` is set, until `release()`.
 */
async function fakeFile(page: Page, content: string): Promise<void> {
  await page.addInitScript((text) => {
    const disk = { writes: [] as string[], hold: false, release: () => {} };
    const handle = {
      getFile: async () => new File([text], 'mine.play.yaml'),
      createWritable: async () => ({
        write: async (data: string) => {
          if (disk.hold) await new Promise<void>((done) => (disk.release = done));
          disk.writes.push(data);
        },
        close: async () => {},
      }),
    };
    Object.assign(window, { disk, showOpenFilePicker: async () => [handle] });
  }, content);
}

const writes = (page: Page) => page.evaluate(() => (window as any).disk.writes as string[]);
const saveButton = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const openButton = (page: Page) => page.getByRole('button', { name: 'Open a file' });

async function openFakeFile(page: Page): Promise<void> {
  await openButton(page).click();
  await expect.poll(() => getScore(page)).toBe(FILE);
}

/** Pick a listed example by its title, in the score picker. */
async function pickExample(page: Page, title: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Score' }).click();
  await page.getByRole('option', { name: title }).first().click();
}

/** Type a line at the end of the score, through the keyboard. */
async function typeAtEnd(page: Page, text: string): Promise<void> {
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

/** Answer the next confirm dialog; resolves with its message. */
function answerDialog(page: Page, accept: boolean): Promise<string> {
  return new Promise((resolve) => {
    page.once('dialog', (dialog) => {
      const message = dialog.message();
      void (accept ? dialog.accept() : dialog.dismiss()).then(() => resolve(message));
    });
  });
}

/** Whether the browser would ask before closing the tab. */
const guarded = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

/** Put a share link for `text` in the address bar of the open tab. */
async function pasteShareLink(page: Page, text: string): Promise<void> {
  await page.evaluate(async (t) => {
    const stream = new Blob([t]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    location.hash = `#s=${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  }, text);
}

test('undo never brings another score into the one on screen', async ({ page }) => {
  await fakeFile(page, FILE);
  await openStudio(page);
  const first = await getScore(page);

  await pickExample(page, 'Für Elise');
  await expect.poll(() => getScore(page)).not.toBe(first);
  const second = await getScore(page);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+z');
  expect(await getScore(page)).toBe(second);

  await openFakeFile(page);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+z');
  expect(await getScore(page)).toBe(FILE);
  await expect(saveButton(page)).toBeDisabled();
  await page.keyboard.press('Control+s');
  await expect.poll(() => writes(page)).toEqual([FILE]);

  // Within one score, undo still works, and undoing everything leaves nothing unsaved.
  await typeAtEnd(page, '#x');
  await expect(saveButton(page)).toBeEnabled();
  await page.keyboard.press('Control+z');
  expect(await getScore(page)).toBe(FILE);
  await expect(saveButton(page)).toBeDisabled();
});

test('the score restored after a reload cannot be undone to an empty page', async ({ page }) => {
  await openStudio(page);
  const first = await getScore(page);
  await pickExample(page, 'Für Elise');
  await expect.poll(() => getScore(page)).not.toBe(first);
  const elise = await getScore(page);
  await page.reload();
  await expect.poll(() => getScore(page)).toBe(elise);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+z');
  expect(await getScore(page)).toBe(elise);
});

test('unsaved changes to a file are not replaced without a yes', async ({ page }) => {
  await fakeFile(page, FILE);
  await openStudio(page);
  await openFakeFile(page);
  expect(await guarded(page)).toBe(false);
  await typeAtEnd(page, '# mine');
  const edited = await getScore(page);
  expect(await guarded(page)).toBe(true);

  // An example.
  let asked = answerDialog(page, false);
  await pickExample(page, 'Für Elise');
  expect(await asked).toContain('not saved');
  expect(await getScore(page)).toBe(edited);

  // The same or another file.
  asked = answerDialog(page, false);
  await openButton(page).click();
  await asked;
  expect(await getScore(page)).toBe(edited);

  // A share link pasted into the tab.
  asked = answerDialog(page, false);
  await pasteShareLink(page, TWO_TRACKS);
  await asked;
  expect(await getScore(page)).toBe(edited);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('');

  asked = answerDialog(page, true);
  await pickExample(page, 'Für Elise');
  await asked;
  await expect.poll(() => getScore(page)).not.toBe(edited);
  expect(await guarded(page)).toBe(false);
});

test('an edited shared score is guarded too', async ({ page }) => {
  await openStudio(page);
  await pasteShareLink(page, TWO_TRACKS);
  await expect.poll(() => getScore(page)).toBe(TWO_TRACKS);
  expect(await guarded(page)).toBe(false);
  await setScore(page, `${TWO_TRACKS}# mine\n`);
  await expect.poll(() => guarded(page)).toBe(true);
  const asked = answerDialog(page, false);
  await pickExample(page, 'Für Elise');
  await asked;
  expect(await getScore(page)).toBe(`${TWO_TRACKS}# mine\n`);
});

test('closing the tab asks while an example holds edits', async ({ page }) => {
  await openStudio(page);
  const first = await getScore(page);
  expect(await guarded(page)).toBe(false);
  await typeAtEnd(page, '#');
  await expect.poll(() => guarded(page)).toBe(true);
  // Switching keeps the edit in memory, so it asks nothing, and closing still would.
  await pickExample(page, 'Für Elise');
  await expect.poll(() => getScore(page)).not.toContain(first);
  expect(await guarded(page)).toBe(true);
});

test('text typed while a save is being written stays unsaved', async ({ page }) => {
  await fakeFile(page, FILE);
  await openStudio(page);
  await openFakeFile(page);
  await typeAtEnd(page, '# one');
  const written = await getScore(page);
  await page.evaluate(() => ((window as any).disk.hold = true));
  await page.keyboard.press('Control+s');
  await page.keyboard.type(' two');
  await page.evaluate(() => (window as any).disk.release());
  await expect(page.getByText('Saved mine.play.yaml')).toBeVisible();
  expect(await writes(page)).toEqual([written]);
  await expect(saveButton(page)).toBeEnabled();
  expect(await guarded(page)).toBe(true);
});

test('a slow example does not replace one picked after it', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(/fur-elise\.play-.*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await openStudio(page);
  const first = await getScore(page);
  await pickExample(page, 'Für Elise');
  await pickExample(page, 'Ave Maria');
  const arrived = page.waitForResponse(/fur-elise\.play-/);
  release();
  await (await arrived).finished();
  await page.waitForTimeout(300);
  expect(await getScore(page)).toBe(first);
});
