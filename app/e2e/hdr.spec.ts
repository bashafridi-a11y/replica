// HDR and camera log: an HDR (PQ) clip is recognised and shown as normal colour, the same in the preview and the
// export; a log clip gets its normal colour back when its camera log is picked.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const pix = async (page: Page) => {
  await page.waitForTimeout(200);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(() => (window as unknown as W).__previewPixel(0.5, 0.5).slice(0, 3));
};
/** The middle pixel of the first frame of a file. */
const filePixel = (file: string) => {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=64:36,format=rgb24', '-f', 'rawvideo', 'pipe:1']);
  const i = (18 * 64 + 32) * 3;
  return [raw[i], raw[i + 1], raw[i + 2]];
};

test('HDR is recognised and converted; log footage gets normal colour back', async () => {
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-hdr-'));
  // a grey at PQ code 148/255 (about paper white), labelled as HDR10
  const hdr = path.join(tmp, 'hdr.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x949494:s=320x180:r=25:d=2',
    '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', hdr]);
  // flat grey 60/255, as S-Log3 shows a dark grey
  const log = path.join(tmp, 'log.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x3c3c3c:s=320x180:r=25:d=2', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', log]);

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [hdr, log]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  const assets = await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets.map((a: any) => ({ name: a.name, hdr: a.hdr, proxy: !!a.proxyPath })));
  expect(assets.find((a: any) => a.name === 'hdr.mp4')).toMatchObject({ hdr: 'pq', proxy: true });
  expect(assets.find((a: any) => a.name === 'log.mp4')?.hdr).toBeUndefined();
  for (const i of [0, 1]) {
    await page.getByTestId('asset').nth(i).hover();
    await page.getByTestId('asset-add').nth(i).click();
  }

  // HDR: automatic conversion makes PQ paper white a bright, normal white-grey (not the dull 148 it is as code values)
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  const hp = await pix(page);
  for (const v of hp) expect(Math.abs(v - 225)).toBeLessThan(12);
  await page.getByTestId('insp-tab-color').click();
  await expect(page.getByTestId('color-input')).toHaveValue('auto');
  await page.getByTestId('color-input').selectOption('none'); // switched off: the raw code values
  const off = await pix(page);
  expect(off[0]).toBeLessThan(170);
  await page.getByTestId('color-input').selectOption('auto');

  // log: pick S-Log3 and the washed-out grey becomes the dark grey it really is
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[1].id]); s.setPlayhead(3000); });
  const lb = await pix(page);
  expect(Math.abs(lb[0] - 60)).toBeLessThan(8);
  if (!(await page.getByTestId('color-input').isVisible())) await page.getByTestId('insp-tab-color').click();
  await page.getByTestId('color-input').selectOption('slog3');
  const la = await pix(page);
  for (const v of la) expect(Math.abs(v - 32)).toBeLessThan(8);

  // the export matches the preview
  const out = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }: any, f: string) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  const ep = filePixel(out);
  for (const k of [0, 1, 2]) expect(Math.abs(ep[k] - hp[k])).toBeLessThan(10);
  const tail = path.join(tmp, 'tail.png');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '3', '-i', out, '-frames:v', '1', tail]);
  const lp = filePixel(tail);
  for (const k of [0, 1, 2]) expect(Math.abs(lp[k] - la[k])).toBeLessThan(10);
  expect(errors).toEqual([]);
  await app.close();
});
