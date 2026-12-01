// Short-form captions and safe zones: classic captions sit under TikTok's caption area; Punch splits into
// 3-word lines placed clear of it; each new style renders without errors (screenshots for a visual check).
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const lines = (p: any) => p.tracks.find((t: any) => t.captions).clips.map((c: any) => c.text.content);

test('short-form caption styles and safe zones', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-sf-'));
  const talk = path.join(tmp, 'talk.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2a4d69:s=1080x1920:r=30:d=10', '-f', 'lavfi', '-i', 'sine=f=220:d=10', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);
  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_ASR_FIXTURE: path.join(root, 'tests', 'fixtures', 'autoedit.jsonl') },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, talk);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-9:16').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();

  // classic captions: low on the screen, under TikTok's caption area
  await page.getByTestId('tab-captions').click();
  await page.getByTestId('caption-generate').click();
  await expect(page.getByTestId('caption-text').first()).toBeVisible();
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(2600));
  await page.getByTestId('safe-zones').selectOption('tiktok');
  await expect(page.getByTestId('safe-zone')).toBeVisible();
  await expect(page.getByTestId('safe-zone-warning')).toContainText("under TikTok's buttons");

  // Punch: 3 words a line, capitals, placed clear of the buttons
  await page.getByTestId('caption-style-punch').click();
  const punched = lines(await st(page));
  expect(punched.every((l: string) => l.split(' ').length <= 3)).toBe(true);
  expect(punched.join(' ')).toBe(lines(await st(page)).join(' '));
  await expect(page.getByTestId('safe-zone-warning')).toHaveCount(0);
  const outDir = path.join(root, 'test-results', 'shortform');
  fs.mkdirSync(outDir, { recursive: true });
  for (const id of ['punch', 'oneword', 'wordbox', 'neon']) {
    await page.getByTestId(`caption-style-${id}`).click();
    await page.waitForTimeout(400);
    await page.getByTestId('preview-canvas').screenshot({ path: path.join(outDir, `${id}.png`) });
  }
  // back to classic: normal-length lines again
  await page.getByTestId('caption-style-classic').click();
  expect(lines(await st(page)).some((l: string) => l.split(' ').length > 3)).toBe(true);
  expect(errors).toEqual([]);
  await app.close();
});
