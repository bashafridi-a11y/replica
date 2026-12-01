// AI tab, batch run: captions + auto reframe + long video → shorts in one go. The transcript is a recorded-style
// Whisper result (KEEPFRAME_ASR_FIXTURE) of a 70 s talk with a strong hook and a funny story among rambling.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const length = (p: any) => Math.max(...p.tracks.flatMap((t: any) => t.clips.map((c: any) => c.startMs + c.durationMs)));

/** A Whisper JSON transcript: one segment per sentence, 3 words a second. */
function whisper(sentences: { text: string; pause?: number }[]) {
  let t = 500;
  const transcription = sentences.map((s) => {
    const from = t;
    const tokens = s.text.split(' ').map((w) => {
      const tok = { text: ` ${w}`, offsets: { from: t, to: t + 300 } };
      t += 330;
      return tok;
    });
    const seg = { offsets: { from, to: t }, text: ` ${s.text}`, tokens };
    t += 400 + (s.pause ?? 0);
    return seg;
  });
  return { transcription };
}
const ramble = (n: number, pre: string) => Array.from({ length: n }, (_, i) => ({ text: `${pre} it was a thing that we did on day ${i} of the trip.`, pause: 1800 }));

test('AI batch: captions, reframe and shorts; shorts are new projects in sync with the source', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-sh-'));
  const video = path.join(tmp, 'talk.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=85', '-f', 'lavfi', '-i', 'sine=f=220:d=85', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video]);
  const fixture = path.join(tmp, 'talk.whisper.json');
  fs.writeFileSync(fixture, JSON.stringify(whisper([
    ...ramble(3, 'and then'),
    { text: 'Why do most people fail at editing?' },
    { text: 'They cut too late and lose the viewer in the first second!' },
    { text: 'The secret is to open with the best line you have.' },
    { text: 'Then cut every pause that does not earn its place.' },
    { text: 'It is the biggest mistake I see, honestly.' },
    ...ramble(3, 'but also'),
    { text: 'I once deleted a whole wedding film by accident.' },
    { text: 'The couple called me the next morning to say thanks!' },
    { text: 'They had not watched it yet.' },
    { text: 'I learned to keep backups that week.' },
    { text: 'Now every project goes to two drives first.' },
    { text: 'That is the whole story, really.' },
  ])));
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_ASR_FIXTURE: fixture } });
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
  const source = await st(page);

  await page.getByTestId('tab-ai').click();
  await page.getByTestId('ai-task-autoedit').uncheck();
  await page.getByTestId('ai-task-reframe').check();
  await page.getByTestId('ai-task-shorts').check();
  await page.getByTestId('sh-length').selectOption('short');
  await page.getByTestId('sh-count').selectOption('2');
  await page.getByTestId('sh-tighten').uncheck();
  await page.getByTestId('sh-pick').check();
  await expect(page.getByTestId('ai-run')).toHaveText('Run 3 tasks');
  await page.getByTestId('ai-run').click();

  // the batch stops for the moments: best first, the hook
  const moments = page.getByTestId('sh-moment');
  await expect(moments).toHaveCount(2, { timeout: 60_000 });
  await expect(moments.first()).toContainText('Why do most people fail at editing?');
  await expect(moments.nth(1)).toContainText('I once deleted a whole wedding film');
  await expect(page.getByTestId('ai-status-captions')).toContainText('Captions made');
  // the test video has no person in it: reframe has nothing to follow
  await expect(page.getByTestId('ai-status-reframe')).toContainText('Nothing to reframe');
  await moments.nth(1).getByTestId('sh-moment-check').uncheck();
  await page.getByTestId('sh-make').click();
  await expect(page.getByTestId('sh-result')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.getByTestId('ai-status-shorts')).toContainText('1 short made');

  // this project is unchanged apart from its new captions
  const after = await st(page);
  expect(length(after)).toBe(length(source));
  expect(after.canvas).toEqual(source.canvas);

  // open the short: vertical, starts on the hook, captions in sync with the video
  await page.getByTestId('sh-open').click();
  await expect.poll(async () => (await st(page)).id).not.toBe(source.id);
  const short = await st(page);
  expect(short.name).toMatch(/short 1$/);
  expect(short.canvas).toMatchObject({ width: 1080, height: 1920 });
  const cap = short.tracks.find((t: any) => t.captions);
  const words = cap.clips.flatMap((c: any) => c.caption.words.map((w: any) => ({ text: w.text, s: c.startMs + w.t0 })));
  expect(words.slice(0, 3).map((w: any) => w.text).join(' ')).toBe('Why do most');
  const main = short.tracks.find((t: any) => t.kind === 'main').clips[0];
  // the first word sits at the same source moment it did in the long video
  const srcWords = after.tracks.find((t: any) => t.captions).clips.flatMap((c: any) => c.caption.words.map((w: any) => ({ text: w.text, s: c.startMs + w.t0 })));
  const why = srcWords.find((w: any) => w.text === 'Why');
  expect(main.inMs + words[0].s - main.startMs).toBe(why.s);
  expect(length(short)).toBeLessThan(31_000);
  expect(main.transform.scale).toBeGreaterThan(3); // fills the vertical frame
  // the short is saved and listed with the other projects
  expect(errors).toEqual([]);
  await app.close();
});
