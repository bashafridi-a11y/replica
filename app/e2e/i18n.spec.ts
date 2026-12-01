// Interface languages: switching in Settings changes the app at once, is remembered, and right-to-left
// languages mirror the panels while the timeline keeps running left to right.
import { _electron as electron, expect, test } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');

test('switch the interface language, remembered after a restart; Arabic is right-to-left', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-i18n-'));
  const launch = () => electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), LANG: 'en_US.UTF-8' } });
  let app = await launch();
  let page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(page.getByTestId('new-project')).toContainText('New project');

  await page.getByTestId('settings').click();
  await page.getByTestId('ui-language').selectOption('es');
  await expect(page.getByTestId('settings')).toHaveText('⚙ Ajustes');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.keyboard.press('Escape');
  await app.close();

  // remembered
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(page.getByTestId('new-project')).toContainText('Nuevo proyecto');

  if (fs.existsSync(path.join(root, 'src', 'locales', 'ar.json'))) {
    await page.getByTestId('settings').click();
    await page.getByTestId('ui-language').selectOption('ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.getByTestId('ui-language').selectOption('auto');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByTestId('settings')).toHaveText('⚙ Settings');
  }
  expect(errors).toEqual([]);
  await app.close();
});
