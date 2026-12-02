// Natural offline voices (Piper): a downloaded voice is offered with the others, and reading text with it makes a
// voice-over clip. The real Piper program and voices are exercised in CI (.github/workflows/piper.yml); here a
// stand-in program (a shell script that reads the text from stdin and writes a tone as long as the text) checks the
// app's side: which program and voice are used, the text going in, the speed, and the audio coming out.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };

test('a downloaded natural voice reads a title aloud', async () => {
  test.setTimeout(180_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-voice-'));
  const dir = path.join(tmp, 'piper');
  fs.mkdirSync(path.join(dir, 'voices'), { recursive: true });
  // a voice that looks downloaded (the stand-in program doesn't read it)
  fs.writeFileSync(path.join(dir, 'voices', 'en_US-lessac-medium.onnx'), Buffer.from([0x08, 0x07]));
  fs.writeFileSync(path.join(dir, 'voices', 'en_US-lessac-medium.onnx.json'), '{}');
  const log = path.join(tmp, 'args.txt');
  const stub = path.join(tmp, 'piper-stub.sh');
  fs.writeFileSync(stub, `#!/bin/sh
# record the arguments and the text, then write 0.1 s of tone per word
printf '%s\\n' "$@" > "${log}"
text=$(cat)
printf '%s' "$text" > "${log}.text"
n=$(printf '%s' "$text" | wc -w)
out=""
prev=""
for a in "$@"; do [ "$prev" = "--output_file" ] && out="$a"; prev="$a"; done
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=f=220:d=$(echo "$n" | awk '{print $1/10}')" -ar 22050 "$out"
`);
  fs.chmodSync(stub, 0o755);

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_PIPER_DIR: dir, KEEPFRAME_PIPER_BIN: stub } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-preset-Title').click();
  const words = 'Welcome back to the channel, today we cook rice';
  await page.getByTestId('text-content').fill(words);

  // the natural voices list shows the downloaded one as ready, and offers the others for download
  await page.getByTestId('natural-voices').click();
  await expect(page.getByTestId('nv-remove-en_US-lessac-medium')).toBeVisible();
  await expect(page.getByTestId('nv-get-de_DE-thorsten-medium')).toContainText('63 MB');
  // it's in the voice picker, marked ✦
  const opt = page.getByTestId('tts-voice').locator('option[value="piper:en_US-lessac-medium"]');
  await expect(opt).toHaveCount(1);
  await expect(opt).toContainText('✦ Lessac');
  await page.getByTestId('tts-voice').selectOption('piper:en_US-lessac-medium');
  await page.getByTestId('tts-make').click();

  // a voice-over clip appears, as long as the stand-in made it (10 words: 1 s)
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets)).filter((a: any) => a.generated === 'voice').length, { timeout: 30_000 }).toBe(1);
  const voice = (await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets)).find((a: any) => a.generated === 'voice');
  expect(Math.abs(voice.durationMs - 1000)).toBeLessThan(150);
  // the program was given the voice and the text (from stdin, never on the command line)
  const args = fs.readFileSync(log, 'utf8').split('\n');
  expect(args[args.indexOf('--model') + 1]).toBe(path.join(dir, 'voices', 'en_US-lessac-medium.onnx'));
  expect(args).toContain('--length_scale');
  expect(fs.readFileSync(`${log}.text`, 'utf8')).toBe(words);
  expect(args.join(' ')).not.toContain('Welcome');
  expect(errors).toEqual([]);
  await app.close();
});
