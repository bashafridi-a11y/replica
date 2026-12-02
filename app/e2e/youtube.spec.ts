// Post to YouTube: sign in (Google's page in the browser, loopback redirect, PKCE), then a resumable upload with the
// title, description, visibility, made-for-kids and synthetic-content flags. Google is played by a local fake server
// that also fails one upload request, to check the upload resumes.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
let serverClose = () => {};
test.afterEach(() => serverClose());

test('connect a YouTube channel and upload the export', async () => {
  test.setTimeout(180_000);
  let close = () => {};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-yt-'));
  // --- the fake Google ---
  const seen: { verifier?: string; challenge?: string; meta?: any; bytes: number; failed: boolean; auth?: string; revoked?: string } = { bytes: 0, failed: false };
  let total = 0;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://127.0.0.1');
    const body = await new Promise<Buffer>((r) => { const c: Buffer[] = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
    if (u.pathname === '/auth') {
      seen.challenge = u.searchParams.get('code_challenge')!;
      (seen as any).scope = u.searchParams.get('scope');
      res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=CODE1&state=${u.searchParams.get('state')}` }).end();
    } else if (u.pathname === '/token') {
      const f = new URLSearchParams(body.toString());
      if (f.get('grant_type') === 'authorization_code') {
        seen.verifier = f.get('code_verifier')!;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 'AT1', refresh_token: 'RT1' }));
      } else res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 'AT2' }));
    } else if (u.pathname === '/upload') {
      seen.auth = req.headers.authorization;
      seen.meta = JSON.parse(body.toString());
      total = Number(req.headers['x-upload-content-length']);
      res.writeHead(200, { Location: `http://127.0.0.1:${(server.address() as any).port}/session` }).end();
    } else if (u.pathname === '/session') {
      const range = String(req.headers['content-range']);
      if (range.startsWith('bytes */')) return void res.writeHead(308, seen.bytes ? { Range: `bytes=0-${seen.bytes - 1}` } : {}).end();
      if (!seen.failed) { seen.failed = true; return void res.writeHead(503).end(); }
      seen.bytes += body.length;
      if (seen.bytes >= total) res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: 'kfVIDEO123' }));
      else res.writeHead(308, { Range: `bytes=0-${seen.bytes - 1}` }).end();
    } else if (u.pathname === '/revoke') {
      seen.revoked = u.searchParams.get('token')!;
      res.writeHead(200).end();
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  test.info().annotations.push({ type: 'fake-google', description: 'local' });
  const G = `http://127.0.0.1:${(server.address() as any).port}`;
  close = () => server.close();
  test.info().annotations; // the server is closed in afterEach below
  serverClose = close;

  const clip = path.join(tmp, 'clip.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  const app = await electron.launch({
    args: [root, '--no-sandbox', '--password-store=basic'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_TEST_BASIC_STORAGE: '1', KEEPFRAME_YT_CLIENT_ID: 'test-client', KEEPFRAME_YT_CLIENT_SECRET: 'test-secret',
      KEEPFRAME_GOOGLE_AUTH: `${G}/auth`, KEEPFRAME_GOOGLE_TOKEN: `${G}/token`, KEEPFRAME_GOOGLE_REVOKE: `${G}/revoke`, KEEPFRAME_YT_UPLOAD: `${G}/upload` },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // "the browser": follow the sign-in page's redirect back to the app
  await app.evaluate(({ shell }) => { shell.openExternal = (async (u: string) => { await fetch(u); }) as never; });
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [clip]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  const out = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }: any, f: string) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });

  await page.getByTestId('share-youtube').click();
  await page.getByTestId('share-title').fill('Test upload');
  await page.getByTestId('share-desc').fill('Made in Keepframe.');
  await page.getByTestId('yt-connect').click();
  await expect(page.getByTestId('yt-upload')).toBeVisible({ timeout: 30_000 });
  expect((seen as any).scope).toBe('https://www.googleapis.com/auth/youtube.upload');
  // PKCE: the verifier sent with the code matches the challenge sent to the sign-in page
  expect(crypto.createHash('sha256').update(seen.verifier!).digest('base64url')).toBe(seen.challenge);
  // YouTube requires the made-for-kids answer before uploading
  await expect(page.getByTestId('yt-upload')).toBeDisabled();
  await page.getByTestId('yt-kids').selectOption('no');
  await page.getByTestId('yt-privacy').selectOption('unlisted');
  await page.getByTestId('yt-upload').click();
  await expect(page.getByTestId('yt-done')).toContainText('https://youtu.be/kfVIDEO123', { timeout: 60_000 });
  expect(seen.auth).toBe('Bearer AT2');
  expect(seen.meta.snippet.title).toBe('Test upload');
  expect(seen.meta.snippet.description).toContain('Made in Keepframe.');
  expect(seen.meta.status).toEqual({ privacyStatus: 'unlisted', selfDeclaredMadeForKids: false, containsSyntheticMedia: false });
  expect(seen.failed).toBe(true); // one request failed, and the upload resumed
  expect(seen.bytes).toBe(fs.statSync(out).size);
  // the sign-in is kept encrypted, not in plain text
  const ud = await app.evaluate(({ app: a }) => a.getPath('userData'));
  const stored = fs.readFileSync(path.join(ud, 'youtube.token'));
  expect(stored.length).toBeGreaterThan(0);
  expect(stored.includes(Buffer.from('RT1'))).toBe(false);
  // disconnect revokes it at Google
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByTestId('yt-connect')).toBeVisible();
  expect(seen.revoked).toBe('RT1');
  expect(errors).toEqual([]);
  await app.close();
  server.close();
});
