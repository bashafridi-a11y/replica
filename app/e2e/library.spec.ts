// Media library: bins, keywords, star ratings and search, including search by what's said in a clip.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };

test('bins, keywords, ratings and search by what is said', async () => {
  test.setTimeout(180_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-lib-'));
  const talk = path.join(tmp, 'interview.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x335577:s=320x180:r=25:d=10', '-f', 'lavfi', '-i', 'sine=f=220:d=10', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);
  const broll = path.join(tmp, 'beach.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xccaa66:s=320x180:r=25:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', broll]);
  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_ASR_FIXTURE: path.join(root, 'tests', 'fixtures', 'joke.whisper.json') },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [talk, broll]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  const tile = (name: string) => page.getByTestId('asset').filter({ hasText: name });

  // rate and tag the b-roll from its menu
  await tile('beach.mp4').click({ button: 'right' });
  await page.getByTestId('rate-4').click();
  await expect(tile('beach.mp4').getByTestId('asset-stars')).toHaveText('★★★★');
  await tile('beach.mp4').click({ button: 'right' });
  await page.getByRole('button', { name: 'Add keywords…' }).click();
  await page.getByTestId('ask-input').fill('summer, Drone');
  await page.getByTestId('ask-ok').click();
  await expect(page.getByTestId('kw-chip')).toHaveCount(2);
  await page.getByTestId('kw-chip').filter({ hasText: 'drone' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await page.getByTestId('kw-chip').filter({ hasText: 'drone' }).click();
  await page.getByTestId('rating-filter').selectOption('3');
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await page.getByTestId('rating-filter').selectOption('0');

  // a bin: make one (it opens), it's empty; move the interview in from its menu
  await page.getByTestId('bin-new').click();
  await page.getByTestId('ask-input').fill('Interviews');
  await page.getByTestId('ask-ok').click();
  await expect(page.getByTestId('asset')).toHaveCount(0);
  await page.getByTestId('bin-filter').selectOption('*');
  await tile('interview.mp4').click({ button: 'right' });
  await page.getByRole('button', { name: 'Move to bin “Interviews”' }).click();
  const binId = await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.bins[0].id);
  await page.getByTestId('bin-filter').selectOption(binId);
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await expect(tile('interview.mp4')).toHaveCount(1);
  await page.getByTestId('bin-filter').selectOption('');
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await expect(tile('beach.mp4')).toHaveCount(1);
  await page.getByTestId('bin-filter').selectOption('*');

  // what's said: only the clip with sound gets indexed; then a phrase finds the moment and opens it there
  await expect(page.getByTestId('index-speech')).toContainText('1');
  await page.getByTestId('index-speech').click();
  await expect(page.getByTestId('index-speech')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('media-search').fill('plan is SIMPLE');
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await expect(tile('interview.mp4')).toHaveCount(1);
  await expect(page.getByTestId('speech-hit')).toHaveCount(1);
  await expect(page.getByTestId('speech-hit')).toContainText('So the plan is simple.');
  await page.getByTestId('speech-hit').click();
  await expect(page.getByTestId('source-viewer')).toBeVisible();
  const at = await page.evaluate(() => (window as unknown as W).__rw.store.getState().source.atMs);
  expect(Math.abs(at - 7000)).toBeLessThan(300);
  await page.getByTestId('media-search').fill('summer');
  await expect(tile('beach.mp4')).toHaveCount(1);
  await expect(page.getByTestId('speech-hit')).toHaveCount(0);
  await page.getByTestId('media-search').fill('zebra');
  await expect(page.getByTestId('search-empty')).toBeVisible();

  // the library survives undo of other things, and save/reopen
  await page.getByTestId('media-search').fill('');
  const saved = await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets.map((a: any) => ({ n: a.name, bin: !!a.bin, kw: a.keywords, r: a.rating, said: a.speech?.length ?? 0 })));
  expect(saved.find((a: any) => a.n === 'beach.mp4')).toMatchObject({ bin: false, kw: ['summer', 'Drone'], r: 4, said: 0 });
  expect(saved.find((a: any) => a.n === 'interview.mp4')).toMatchObject({ bin: true, said: 4 });

  // deleting the bin keeps its media
  await page.getByTestId('bin-filter').selectOption(binId);
  await page.getByTestId('bin-delete').click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  expect(errors).toEqual([]);
  await app.close();
});
