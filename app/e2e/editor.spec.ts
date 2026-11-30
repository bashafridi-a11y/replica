// Drives the real Electron app: F01 (cut a video), F02 (text), F03 (music), F09 (export), F10 (reopen).
import { _electron as electron, ElectronApplication, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
let tmp: string;
let media: { red: string; blue: string; music: string };
const shots = path.join(root, 'test-results', 'shots');

function ff(args: string[]) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
}

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [root, '--no-sandbox'],
    cwd: root,
    env: { ...process.env, REELWRIGHT_DATA: path.join(tmp, 'data') },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

async function mockOpen(app: ElectronApplication, files: string[]) {
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: f })) as typeof dialog.showOpenDialog;
  }, files);
}
async function mockSave(app: ElectronApplication, file: string) {
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof dialog.showSaveDialog;
  }, file);
}

/** RGB at the centre of the preview canvas. */
const previewPixel = (page: Page, fx = 0.5, fy = 0.5) =>
  page.evaluate(([x, y]) => (window as unknown as { __previewPixel: (fx: number, fy: number) => number[] }).__previewPixel(x, y).slice(0, 3), [fx, fy]);

test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-e2e-'));
  fs.mkdirSync(shots, { recursive: true });
  media = { red: path.join(tmp, 'red clip.mp4'), blue: path.join(tmp, 'blue.mp4'), music: path.join(tmp, 'music.mp3') };
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=300:d=4', '-vf', 'drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', media.red]);
  ff(['-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=500:d=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', media.blue]);
  ff(['-f', 'lavfi', '-i', 'sine=f=660:d=10', '-c:a', 'libmp3lame', '-q:a', '5', media.music]);
});

test('make, edit, export and reopen a vertical video', async () => {
  const { app, page } = await launch();
  const clips = (kind: string) => page.locator(`[data-testid="track-${kind}"] [data-testid="clip"]`);

  // S01 empty -> S02 new 9:16 project
  await expect(page.getByText('No projects yet')).toBeVisible();
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-9:16').click();
  await page.locator('#np-name').fill('E2E short');
  await page.getByTestId('create-project').click();
  await expect(page.getByText('Drag media here to start')).toBeVisible();

  // S03 import
  await mockOpen(app, [media.red, media.blue, media.music]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2); // the music lives in the Audio tab
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 30_000 });

  // add both videos to the main track
  await page.getByTestId('asset').nth(0).hover();
  await page.getByTestId('asset-add').nth(0).click();
  await page.getByTestId('asset').nth(1).hover();
  await page.getByTestId('asset-add').nth(1).click();
  await expect(clips('main')).toHaveCount(2);
  await expect(page.getByTestId('timecode')).toContainText('/ 00:07:00');

  // preview draws the red clip at t=0
  await page.keyboard.press('Home');
  await expect.poll(() => previewPixel(page), { timeout: 10_000 }).toEqual(expect.arrayContaining([expect.any(Number)]));
  await expect.poll(async () => { const [r, g, b] = await previewPixel(page); return r > 180 && g < 80 && b < 80; }, { timeout: 10_000 }).toBe(true);
  await page.screenshot({ path: path.join(shots, '1-editor.png') });

  // F01: split at 2s, delete the first half: the rest ripples left
  const ruler = page.getByTestId('ruler');
  const rb = (await ruler.boundingBox())!;
  const pxPerSec = 60;
  await page.mouse.click(rb.x + 12 + 2 * pxPerSec, rb.y + 10);
  await expect(page.getByTestId('timecode')).toContainText('00:02:00 /');
  await page.keyboard.press('s');
  await expect(clips('main')).toHaveCount(3);
  await clips('main').nth(0).click();
  await page.keyboard.press('Delete');
  await expect(clips('main')).toHaveCount(2);
  await expect(page.getByTestId('timecode')).toContainText('/ 00:05:00');

  // undo / redo
  await page.keyboard.press('Control+z');
  await expect(clips('main')).toHaveCount(3);
  await page.keyboard.press('Control+Shift+z');
  await expect(clips('main')).toHaveCount(2);

  // trim the end of the blue clip by dragging its handle 1s left
  const blue = clips('main').nth(1);
  await blue.click();
  const handle = blue.getByTestId('trim-end');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - pxPerSec * 0.5, hb.y + 5, { steps: 4 });
  await page.mouse.move(hb.x + hb.width / 2 - pxPerSec, hb.y + 5, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('timecode')).toContainText('/ 00:04:00');

  // F02: a title at the playhead, edited in the inspector
  await page.keyboard.press('Home');
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-preset-Title').click();
  await expect(clips('text')).toHaveCount(1);
  await page.getByTestId('text-content').fill('Hello E2E');
  await expect(clips('text').first()).toContainText('Hello E2E');

  // drag the title on the canvas: its X/Y in the inspector follow, as one undo step
  const box = (await page.getByTestId('transform-box').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 60, { steps: 5 });
  await page.mouse.up();
  await page.getByTestId('insp-tab-video').click();
  const y = Number(await page.getByRole('spinbutton', { name: 'Y', exact: true }).inputValue());
  expect(y).toBeGreaterThan(100);
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('spinbutton', { name: 'Y', exact: true })).toHaveValue('0');
  await page.keyboard.press('Control+Shift+z');

  // drag a text preset from the panel onto the timeline at ~1s: lands on a free text track slot
  await page.getByTestId('text-preset-Outline').dragTo(page.getByTestId('timeline').locator('.tl-content'), { targetPosition: { x: 12 + 5 * pxPerSec, y: 40 } });
  await expect(clips('text')).toHaveCount(2);
  await clips('text').nth(1).click();
  await page.keyboard.press('Delete');
  await expect(clips('text')).toHaveCount(1);
  await clips('text').first().click();

  // F03: music onto an audio track, at 50% volume
  await page.getByTestId('tab-audio').click();
  await page.locator('.audio-row', { hasText: 'music.mp3' }).getByTitle('Add at playhead').click();
  await expect(clips('audio')).toHaveCount(1);
  await page.getByRole('spinbutton', { name: 'Volume', exact: true }).fill('50');
  await page.getByRole('spinbutton', { name: 'Volume', exact: true }).blur();
  await expect(page.getByTestId('timecode')).toContainText('/ 00:10:00');

  // play for a moment
  await page.keyboard.press('Home');
  await page.getByTestId('play').click();
  await page.waitForTimeout(1200);
  await page.getByTestId('play').click();
  const tc = await page.getByTestId('timecode').innerText();
  expect(tc.startsWith('00:00:00')).toBe(false);
  await page.keyboard.press('Home');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '2-edited.png') });

  // F09: export
  const out = path.join(tmp, 'out.mp4');
  await mockSave(app, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '720p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', out]).toString());
  const v = info.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  expect([v.width, v.height]).toEqual([720, 1280]);
  expect(info.streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true);
  expect(Math.abs(Number(info.format.duration) - 10)).toBeLessThan(0.2);
  await page.screenshot({ path: path.join(shots, '3-exported.png') });
  await page.getByRole('button', { name: 'Done' }).click();

  // F10: back to projects, reopen, everything is still there
  await page.getByTestId('back').click();
  await expect(page.getByTestId('project-card')).toHaveCount(1);
  await expect(page.getByTestId('project-card')).toContainText('E2E short');
  await page.screenshot({ path: path.join(shots, '0-home.png') });
  await page.getByTestId('project-card').click();
  await expect(clips('main')).toHaveCount(2);
  await expect(clips('text')).toHaveCount(1);
  await expect(clips('audio')).toHaveCount(1);
  await app.close();

  // missing media: move a source away, reopen, it shows as offline and export is blocked
  fs.renameSync(media.blue, `${media.blue}.moved`);
  const second = await launch();
  await second.page.getByTestId('project-card').click();
  await expect(second.page.getByText(/media file\(s\) are missing/)).toBeVisible();
  await expect(second.page.locator('.clip.offline')).toHaveCount(1);
  await second.page.getByTestId('export').click();
  await expect(second.page.getByTestId('export-start')).toBeDisabled();
  await second.app.close();
});
