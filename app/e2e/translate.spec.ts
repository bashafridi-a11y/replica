// Caption translation, end to end, with a tiny Marian-shaped model (tests/fixtures/tiny-marian, word-by-word
// English → Spanish) installed where a downloaded model goes. The real Opus-MT models run in the models workflow.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const captions = (p: any) => p.tracks.find((t: any) => t.captions);
const said = (p: any) => captions(p).clips.map((c: any) => c.text.content).join(' / ');

function whisper(language: string, lines: string[]) {
  let t = 300;
  return {
    result: { language },
    transcription: lines.map((text) => {
      const from = t;
      const tokens = text.split(' ').map((w) => {
        const tok = { text: ` ${w}`, offsets: { from: t, to: t + 400 } };
        t += 450;
        return tok;
      });
      t += 900;
      return { offsets: { from, to: t - 900 }, text: ` ${text}`, tokens };
    }),
  };
}

async function setup(opts: { language: string; native: boolean; models: string[] }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-tr-'));
  const video = path.join(tmp, 'talk.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=220:d=6', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video]);
  const fixture = path.join(tmp, 'asr.json');
  fs.writeFileSync(fixture, JSON.stringify(whisper(opts.language, ['hello world', 'hello friends'])));
  const models = path.join(tmp, 'models');
  for (const m of opts.models) fs.cpSync(path.join(root, 'tests', 'fixtures', 'tiny-marian'), path.join(models, 'translate', m), { recursive: true });
  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_MODELS: models, KEEPFRAME_ASR_FIXTURE: fixture, ...(opts.native ? {} : { KEEPFRAME_NO_NATIVE_AI: '1' }) },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  // captions from the AI tab (captions only)
  await page.getByTestId('tab-ai').click();
  await page.getByTestId('ai-task-autoedit').uncheck();
  await page.getByTestId('ai-run').click();
  await expect(page.getByTestId('ai-status-captions')).toContainText('Captions made', { timeout: 30_000 });
  await page.getByTestId('tab-captions').click();
  return { app, page, errors };
}

for (const native of [true, false]) {
  test(`translate English captions into Spanish (${native ? 'native runtime' : 'WebAssembly, as on Intel Macs'}); one undo restores`, async () => {
    const { app, page, errors } = await setup({ language: 'en', native, models: ['opus-mt-en-es'] });
    const before = await st(page);
    expect(captions(before).captionLang).toBe('en');
    expect(said(before)).toBe('hello world / hello friends');
    await page.getByTestId('caption-translate-to').selectOption('es');
    await page.getByTestId('caption-translate').click();
    await expect.poll(async () => said(await st(page)), { timeout: 60_000 }).toBe('hola mundo / hola amigos');
    const after = await st(page);
    expect(captions(after).captionLang).toBe('es');
    // same timing and style as before
    expect(captions(after).clips.map((c: any) => [c.startMs, c.durationMs])).toEqual(captions(before).clips.map((c: any) => [c.startMs, c.durationMs]));
    expect(captions(after).clips[0].text.fontFamily).toBe(captions(before).clips[0].text.fontFamily);
    await page.keyboard.press('Control+z');
    expect(said(await st(page))).toBe('hello world / hello friends');
    expect(errors).toEqual([]);
    await app.close();
  });
}

test('captions in another language are heard again in English, then translated', async () => {
  // the recorded engine "hears" Portuguese; asked to translate, it gives English (same fixture text), then en → fr
  const { app, page, errors } = await setup({ language: 'pt', native: true, models: ['opus-mt-en-fr'] });
  expect(captions(await st(page)).captionLang).toBe('pt');
  await page.getByTestId('caption-translate-to').selectOption('fr');
  await page.getByTestId('caption-translate').click();
  await expect.poll(async () => captions(await st(page)).captionLang, { timeout: 60_000 }).toBe('fr');
  expect(said(await st(page))).toBe('hola mundo / hola amigos'); // the tiny model only knows Spanish words
  expect(errors).toEqual([]);
  await app.close();
});
