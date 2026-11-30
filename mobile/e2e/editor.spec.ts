import { expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

let clip: string;
let photo: string;
test.beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-mobile-'));
  clip = path.join(dir, 'beach day.webm'); // (Playwright's file chooser drops emoji-named files; the desktop suite covers those)
  photo = path.join(dir, 'photo.png');
  const ff = (a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-shortest', '-c:v', 'libvpx-vp9', '-b:v', '300k', '-c:a', 'libopus', clip]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=800x800', '-frames:v', '1', photo]);
});

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

const clips = (page: Page, kind: string) => page.getByTestId(`track-${kind}`).getByTestId('clip');

async function addMedia(page: Page, files: string[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('tool-add-media').click();
  await (await chooser).setFiles(files);
}

test('make a project, add media, split, delete, text, undo, and it survives a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByText('Nothing here yet.')).toBeVisible();

  // a double tap on Create makes one project
  await page.getByTestId('new-project').click();
  await page.getByTestId('np-name').fill('Beach day 🌊');
  await page.getByTestId('create-project').dblclick();
  await expect(page.getByTestId('timeline')).toBeVisible();

  await addMedia(page, [clip, photo]);
  await expect(clips(page, 'main')).toHaveCount(2);
  await expect(page.getByTestId('toast')).toContainText('Added 2 clips');
  await expect(page.getByTestId('time')).toHaveText('0:00');

  // the video is about 4s and the photo 3s: 7s in all
  await expect(page.getByText('/ 0:07')).toBeVisible();

  // scrub to 1.5s by scrolling the timeline (the playhead is fixed in the centre)
  await page.getByTestId('timeline-scroll').evaluate((el) => {
    el.scrollLeft = 90; // 60 px a second
    el.dispatchEvent(new Event('scroll'));
  });
  await expect(page.getByTestId('time')).toHaveText('0:01');
  await page.getByTestId('tool-split').click();
  await expect(clips(page, 'main')).toHaveCount(3);

  // select the first piece and delete it: the rest closes the gap
  await clips(page, 'main').first().click();
  await expect(page.getByTestId('tool-delete')).toBeVisible();
  await page.getByTestId('tool-delete').click();
  await expect(clips(page, 'main')).toHaveCount(2);
  await expect(page.getByText('/ 0:05')).toBeVisible();

  // undo brings it back, redo removes it again
  await page.getByTestId('undo').click();
  await expect(clips(page, 'main')).toHaveCount(3);
  await page.getByTestId('redo').click();
  await expect(clips(page, 'main')).toHaveCount(2);

  // speed on the video piece
  await clips(page, 'main').first().click();
  await page.getByTestId('tool-speed').click();
  await page.getByTestId('speed-2').click();
  await page.getByTestId('sheet-done').click();
  await expect(clips(page, 'main').first()).toContainText('2×');

  // a title
  await page.getByTestId('tool-deselect').click();
  await page.getByTestId('tool-text').click();
  await page.getByTestId('text-input').fill('Hello 👋 café');
  await page.getByTestId('text-bigger').click();
  await page.getByTestId('sheet-done').click();
  await expect(clips(page, 'text')).toHaveCount(1);
  await expect(page.getByTestId('text-overlay')).toHaveText('Hello 👋 café');

  // canvas shape
  await page.getByTestId('tool-deselect').click();
  await page.getByTestId('tool-canvas').click();
  await page.getByTestId('ratio-1:1').click();
  await page.getByTestId('sheet-done').click();
  const box = await page.getByTestId('canvas').boundingBox();
  expect(Math.abs(box!.width - box!.height)).toBeLessThan(2);

  // export says where it works
  await page.getByTestId('export').click();
  await expect(page.getByTestId('export-unavailable')).toBeVisible();
  await page.getByTestId('sheet-done').click();

  // reload: the project and its edits are still there
  await page.waitForTimeout(800); // autosave
  await page.reload();
  await expect(page.getByTestId('project-card')).toHaveCount(1);
  await expect(page.getByTestId('project-card')).toContainText('Beach day 🌊');
  await page.getByTestId('project-card').click();
  await expect(clips(page, 'main')).toHaveCount(2);
  await expect(clips(page, 'text')).toHaveCount(1);
  await expect(clips(page, 'main').first()).toContainText('2×');

  // blob: media is gone after a reload on the web (phones keep a copy); expo-video's web replace() autoplays,
  // and the paused editor interrupts it. Neither happens on a phone.
  expect(errors.filter((e) => !/blob:|ERR_FILE_NOT_FOUND|Failed to load resource|play\(\) request was interrupted/.test(e))).toEqual([]);
});

test('split with nothing under the playhead says what to do; trim by dragging a handle', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('tool-text').click();
  await page.getByTestId('sheet-done').click();
  await page.getByTestId('tool-deselect').click();
  // the playhead is at 0:00, the text's first frame: nothing to split
  await page.getByTestId('tool-split').click();
  await expect(page.getByTestId('toast')).toHaveText('Put the playhead over a clip, then split');

  // trim the end of the 3s text by dragging its right handle 60 px (1s) to the left
  await clips(page, 'text').first().click();
  const h = await page.getByTestId('trim-end').boundingBox();
  await page.mouse.move(h!.x + h!.width / 2, h!.y + h!.height / 2);
  await page.mouse.down();
  await page.mouse.move(h!.x + h!.width / 2 - 30, h!.y + h!.height / 2, { steps: 4 });
  await page.mouse.move(h!.x + h!.width / 2 - 60, h!.y + h!.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText('/ 0:02')).toBeVisible();
  // one undo step for the whole drag
  await page.getByTestId('undo').click();
  await expect(page.getByText('/ 0:03')).toBeVisible();
  expect(errors).toEqual([]);
});
