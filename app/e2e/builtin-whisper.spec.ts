// The Whisper model that ships inside the installer: offered first, ready with no download, used for captions.
// A stand-in whisper-cli replays recorded Whisper output and checks it was given the built-in model.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');

test('built-in Whisper model: default engine, no download, makes captions', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-builtin-'));
  const model = path.join(tmp, 'models', 'whisper', 'ggml-base-q5_1.bin');
  fs.mkdirSync(path.dirname(model), { recursive: true });
  fs.writeFileSync(model, Buffer.concat([Buffer.from([0x6c, 0x6d, 0x67, 0x67]), Buffer.alloc(1024)]));
  const cli = path.join(tmp, 'whisper-cli');
  const fixture = path.join(root, 'tests', 'fixtures', 'whisper-full.json');
  fs.writeFileSync(
    cli,
    `#!/usr/bin/env node
const a = process.argv.slice(2);
const arg = (k) => a[a.indexOf(k) + 1];
if (arg('-m') !== ${JSON.stringify(model)}) { console.error('wrong model: ' + arg('-m')); process.exit(1); }
require('fs').copyFileSync(${JSON.stringify(fixture)}, arg('-of') + '.json');
`,
  );
  fs.chmodSync(cli, 0o755);
  const talk = path.join(tmp, 'talk.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=300:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);

  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), WHISPER_CLI: cli, KEEPFRAME_WHISPER_BUILTIN: model, KEEPFRAME_ASR_FIXTURE: '' },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, talk);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();

  await page.getByTestId('tab-captions').click();
  const engine = page.getByTestId('caption-engine');
  await expect(engine).toHaveValue('whisper-builtin');
  await expect(engine.locator('option').first()).toHaveText('Accurate (Whisper, built in)');
  await expect(engine.locator('option', { hasText: 'Whisper base' })).toHaveCount(0); // the separate download is redundant
  await expect(page.getByTestId('caption-download')).toHaveCount(0);
  await page.getByTestId('caption-generate').click();
  await expect(page.getByText(/Added \d+ captions?/)).toBeVisible({ timeout: 30_000 });
  expect(await page.getByTestId('caption-text').count()).toBeGreaterThan(0);
  await app.close();
});
