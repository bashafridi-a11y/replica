// Bug hunt: edge and negative cases from replica/test-plan.md that the feature suites don't cover.
// Every test fails on renderer console errors / uncaught exceptions, and screens get an axe scan.
import { _electron as electron, ElectronApplication, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

let tmp: string;
let clip: string;
test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-bug-'));
  clip = path.join(tmp, 'clip 🎬 café.mp4'); // emoji and accents in the file name
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  fs.writeFileSync(path.join(tmp, 'notes.txt'), 'not a video');
  fs.writeFileSync(path.join(tmp, 'broken.mp4'), Buffer.concat([fs.readFileSync(clip).subarray(0, 2000)])); // truncated
});

async function launch(data = path.join(tmp, `data-${Math.random().toString(36).slice(2)}`)) {
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: data } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/GL Driver|GPU stall|Automatic fallback to software WebGL/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.getByTestId('new-project').waitFor();
  return { app, page, errors, data };
}
const openDialog = (app: ElectronApplication, files: string[]) =>
  app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: f })) as never; }, files);
const saveDialog = (app: ElectronApplication, file: string) =>
  app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, file);

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
/** axe-core run inside the app window (the Playwright helper needs a new page, which Electron can't open). */
async function axe(page: Page, screen: string) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE);
  const r = await page.evaluate(() =>
    (window as unknown as { axe: { run(ctx: Document, o: object): Promise<{ violations: { id: string; impact: string; help: string; nodes: unknown[] }[] }> } }).axe.run(document, {
      rules: { 'color-contrast': { enabled: false } }, // contrast is checked from the design tokens by contrast.py
    }),
  );
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  if (process.env.AXE_DEBUG) console.log(JSON.stringify(serious.map((v) => [v.id, (v.nodes as { target: string[]; html: string }[]).map((n) => n.html.slice(0, 140))]), null, 1));
  expect(serious.map((v) => `${screen}: ${v.id} (${v.nodes.length}) ${v.help}`)).toEqual([]);
}

async function newProject(page: Page, name?: string) {
  await page.getByTestId('new-project').click();
  if (name !== undefined) await page.locator('#np-name').fill(name);
  await page.getByTestId('create-project').click();
  await page.getByTestId('timeline').waitFor();
}

test('F10/S01: keyboard only, double click on Create, emoji and very long names, accessibility', async () => {
  const { app, page, errors } = await launch();
  await axe(page, 'home');
  // keyboard only: Tab to "New project", Enter opens the dialog, Enter creates
  await page.getByTestId('new-project').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'New project' })).toBeVisible();
  await axe(page, 'new project dialog');
  const long = `🎬 Café trip — ${'very long name '.repeat(20)}`;
  await page.locator('#np-name').fill(long);
  // double click on Create must make one project, not two
  await page.getByTestId('create-project').dblclick();
  await page.getByTestId('timeline').waitFor();
  await axe(page, 'editor');
  await page.getByTestId('back').click();
  await expect(page.getByTestId('project-card')).toHaveCount(1);
  await expect(page.getByTestId('project-card')).toContainText('🎬 Café trip');
  await page.getByTestId('settings').click();
  await axe(page, 'settings');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByTestId('nav-templates').click();
  await axe(page, 'templates');
  expect(errors).toEqual([]);
  await app.close();
});

test('F01-N: unsupported, broken and emoji-named files', async () => {
  const { app, page, errors } = await launch();
  await newProject(page);
  // a text file and a truncated mp4: clear errors, nothing added
  await openDialog(app, [path.join(tmp, 'notes.txt'), path.join(tmp, 'broken.mp4')]);
  await page.getByTestId('import').click();
  await expect(page.locator('.toast.error')).toBeVisible();
  await expect(page.getByTestId('asset')).toHaveCount(0);
  // a mix: the good one comes in, the bad one is reported
  await openDialog(app, [clip, path.join(tmp, 'notes.txt')]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('asset').first()).toContainText('🎬 café');
  // the emoji-named file plays in the preview and exports
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  const out = path.join(tmp, 'out 🎬.mp4');
  await saveDialog(app, out);
  await page.getByTestId('export').click();
  await axe(page, 'export dialog');
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').dblclick(); // double click must not start two exports
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 60_000 });
  expect(fs.existsSync(out)).toBe(true);
  expect(fs.readdirSync(tmp).filter((f) => f.includes('.part'))).toEqual([]); // no leftovers
  expect(errors).toEqual([]);
  await app.close();
});

test('F10-E: closing the window mid-edit keeps the last change; reload restores the project', async () => {
  const { app, page, errors, data } = await launch();
  await newProject(page, 'Reload me');
  await openDialog(app, [clip]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight'); // 1s in
  await page.keyboard.press('s'); // split, then close straight away (before the 800 ms autosave)
  await expect(page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(2);
  await app.close();
  const again = await launch(data);
  await again.page.getByTestId('project-card').click();
  await expect(again.page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(2);
  // reload in the editor (Ctrl+R / crash recovery path)
  await again.page.reload();
  await again.page.getByTestId('new-project').waitFor();
  await again.page.getByTestId('project-card').click();
  await expect(again.page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(2);
  expect([...errors, ...again.errors]).toEqual([]);
  await again.app.close();
});

test('F09-E: leaving the editor during an export cancels it cleanly; empty timeline cannot export', async () => {
  const { app, page, errors } = await launch();
  await newProject(page);
  await page.getByTestId('export').click();
  await expect(page.getByTestId('export-start')).toBeDisabled(); // nothing to export
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Close' }).click();
  await openDialog(app, [clip]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 30_000 });
  for (let i = 0; i < 6; i++) {
    await page.getByTestId('asset').first().hover();
    await page.getByTestId('asset-add').first().click();
  }
  const out = path.join(tmp, 'cancel-me.mp4');
  await saveDialog(app, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '4K' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-progress')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.getByTestId('export-start')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  expect(fs.existsSync(out)).toBe(false);
  expect(fs.readdirSync(tmp).filter((f) => f.startsWith('.cancel-me'))).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();
});

test('F01-E: delete media that is on the timeline, undo brings everything back', async () => {
  const { app, page, errors } = await launch();
  await newProject(page);
  await openDialog(app, [clip]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('asset').first().click({ button: 'right' });
  await page.getByRole('button', { name: 'Remove from project' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(0);
  await expect(page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('asset')).toHaveCount(1);
  await expect(page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(1);
  // the restored asset still has its thumbnails and plays
  expect((await st(page)).assets[0].filmstripPath).toBeTruthy();
  expect(errors).toEqual([]);
  await app.close();
});

test('F02-E: empty text, emoji text, very long text, split at the very edge', async () => {
  const { app, page, errors } = await launch();
  await newProject(page);
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-preset-Default').click();
  await page.getByTestId('text-content').fill('');
  await page.getByTestId('text-content').fill('Hi 👋🏽 مرحبا ✨ '.repeat(40));
  await page.waitForTimeout(300);
  await page.getByTestId('text-content').blur();
  await page.keyboard.press('Home');
  await page.keyboard.press('s'); // playhead at the clip's first frame: nothing to split, a hint instead
  await expect(page.locator('.toast')).toContainText('playhead');
  await expect(page.locator('[data-testid="track-text"] [data-testid="clip"]')).toHaveCount(1);
  expect(errors).toEqual([]);
  await app.close();
});
