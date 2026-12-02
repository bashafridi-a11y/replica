// Post to YouTube with the official YouTube Data API v3. Sign-in uses Google's own page in the person's browser
// (OAuth for desktop apps: a loopback redirect to 127.0.0.1 with PKCE); the app never sees their password. The refresh
// token is kept encrypted with the operating system's secure storage (Electron safeStorage). Uploads are resumable.
// The app's Google client is configured at build time (dist-electron/youtube.json, written by the release workflow
// from repository secrets) or, for development, by KEEPFRAME_YT_CLIENT_ID / KEEPFRAME_YT_CLIENT_SECRET.
import { app, safeStorage, shell } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';

const AUTH = process.env.KEEPFRAME_GOOGLE_AUTH ?? 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = process.env.KEEPFRAME_GOOGLE_TOKEN ?? 'https://oauth2.googleapis.com/token';
const REVOKE = process.env.KEEPFRAME_GOOGLE_REVOKE ?? 'https://oauth2.googleapis.com/revoke';
const UPLOAD = process.env.KEEPFRAME_YT_UPLOAD ?? 'https://www.googleapis.com/upload/youtube/v3/videos';
const SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
const CHUNK = 8 * 1024 * 1024; // resumable upload chunk (a multiple of 256 KiB)

// Keepframe's Google OAuth client (a "Desktop app" client; its ID is public by design)
const CLIENT_ID = '435583123891-45i316nrd2ira3g91c53982e7ld03mtv.apps.googleusercontent.com';

function client(): { id: string; secret: string } | null {
  if (process.env.KEEPFRAME_YT_CLIENT_ID) return { id: process.env.KEEPFRAME_YT_CLIENT_ID, secret: process.env.KEEPFRAME_YT_CLIENT_SECRET ?? '' };
  // the secret is added at build time from the YOUTUBE_CLIENT_SECRET repository secret
  const f = path.join(__dirname, 'youtube.json');
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { clientSecret?: string };
    return j.clientSecret ? { id: CLIENT_ID, secret: j.clientSecret } : null;
  } catch {
    return null;
  }
}

const tokenFile = () => path.join(app.getPath('userData'), 'youtube.token');
function saveRefresh(token: string) {
  // tests run without a system keyring: allow Electron's basic local encryption there only
  if (process.env.KEEPFRAME_TEST_BASIC_STORAGE === '1' && process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(token) : null;
  if (!data) throw new Error('This computer has no secure storage for the sign-in, so Keepframe won’t keep it.');
  fs.writeFileSync(tokenFile(), data, { mode: 0o600 });
}
function loadRefresh(): string | null {
  try {
    return safeStorage.decryptString(fs.readFileSync(tokenFile()));
  } catch {
    return null;
  }
}

export function youtubeStatus(): { configured: boolean; connected: boolean } {
  return { configured: !!client(), connected: !!client() && fs.existsSync(tokenFile()) };
}

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function postForm(url: string, form: Record<string, string>) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  const j = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) throw new Error(j.error_description || j.error || `Google refused (${res.status})`);
  return j;
}

/** Sign in with Google in the browser; resolves when the person has allowed Keepframe to upload. */
export async function youtubeConnect(): Promise<void> {
  const c = client();
  if (!c) throw new Error('YouTube posting isn’t set up in this build.');
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  // a one-off local page on a free port receives Google's answer
  const { code, redirect } = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname !== '/callback') return void res.writeHead(404).end();
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><title>Keepframe</title><body style="font-family:system-ui;padding:40px">${ok ? 'Keepframe can now post to your YouTube channel. You can close this tab.' : 'Sign-in was cancelled. You can close this tab.'}</body>`);
      clearTimeout(timer);
      const redirect = `http://127.0.0.1:${port}/callback`;
      server.close();
      if (ok) resolve({ code: u.searchParams.get('code')!, redirect });
      else reject(new Error(u.searchParams.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in didn’t complete.'));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('Sign-in timed out.')); }, 5 * 60_000);
    let port = 0;
    server.on('error', (e) => { clearTimeout(timer); reject(e); });
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as { port: number }).port;
      const q = new URLSearchParams({
        client_id: c.id, redirect_uri: `http://127.0.0.1:${port}/callback`, response_type: 'code', scope: SCOPE,
        code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent',
      });
      void shell.openExternal(`${AUTH}?${q}`);
    });
  });
  const tok = await postForm(TOKEN, { client_id: c.id, client_secret: c.secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect });
  if (!tok.refresh_token) throw new Error('Google didn’t grant lasting access. Try again.');
  saveRefresh(tok.refresh_token);
}

export async function youtubeDisconnect(): Promise<void> {
  const r = loadRefresh();
  fs.rmSync(tokenFile(), { force: true });
  if (r) await fetch(`${REVOKE}?token=${encodeURIComponent(r)}`, { method: 'POST' }).catch(() => {});
}

async function accessToken(): Promise<string> {
  const c = client();
  const r = loadRefresh();
  if (!c || !r) throw new Error('Connect your YouTube channel first.');
  try {
    return (await postForm(TOKEN, { client_id: c.id, client_secret: c.secret, refresh_token: r, grant_type: 'refresh_token' })).access_token;
  } catch (e) {
    // revoked or expired (in Testing mode, after 7 days): sign in again
    if (/invalid_grant|expired|revoked/i.test((e as Error).message)) fs.rmSync(tokenFile(), { force: true });
    throw new Error('Your YouTube sign-in has expired. Connect again.');
  }
}

export interface YoutubeUpload {
  file: string;
  title: string;
  description: string;
  tags: string[];
  privacy: 'private' | 'unlisted' | 'public';
  madeForKids: boolean;
  synthetic: boolean; // AI-generated or AI-altered realistic content (YouTube's disclosure)
}

let cancelled = false;
export const youtubeCancel = () => { cancelled = true; };

/** Upload a video (resumable, in chunks); returns its YouTube id. */
export async function youtubeUpload(u: YoutubeUpload, onProgress: (p: number) => void): Promise<string> {
  cancelled = false;
  const size = fs.statSync(u.file).size;
  let token = await accessToken();
  const meta = {
    snippet: { title: u.title.slice(0, 100) || 'Untitled', description: u.description.slice(0, 5000), tags: u.tags.map((t) => t.replace(/^#/, '')).slice(0, 30), categoryId: '22' },
    status: { privacyStatus: u.privacy, selfDeclaredMadeForKids: u.madeForKids, containsSyntheticMedia: u.synthetic },
  };
  const start = await fetch(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/*' },
    body: JSON.stringify(meta),
  });
  if (!start.ok) throw new Error(await apiError(start));
  const session = start.headers.get('location');
  if (!session) throw new Error('YouTube didn’t start the upload.');
  const fd = fs.openSync(u.file, 'r');
  try {
    let sent = 0;
    let tries = 0;
    while (sent < size) {
      if (cancelled) throw new Error('cancelled');
      const len = Math.min(CHUNK, size - sent);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, sent);
      let res: Response;
      try {
        res = await fetch(session, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Range': `bytes ${sent}-${sent + len - 1}/${size}` }, body: buf });
      } catch {
        res = new Response(null, { status: 599 }); // network hiccup: ask where it got to, below
      }
      if (res.status === 200 || res.status === 201) {
        onProgress(1);
        return ((await res.json()) as { id: string }).id;
      }
      if (res.status === 308) {
        const range = res.headers.get('range'); // "bytes=0-1234"
        sent = range ? Number(range.split('-')[1]) + 1 : 0;
        tries = 0;
        onProgress(sent / size);
        continue;
      }
      if (res.status === 401) {
        token = await accessToken();
        continue;
      }
      if (res.status >= 500 && ++tries <= 5) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** tries));
        // where did it get to?
        const q = await fetch(session, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Range': `bytes */${size}` } }).catch(() => null);
        const range = q?.status === 308 ? q.headers.get('range') : null;
        sent = range ? Number(range.split('-')[1]) + 1 : q?.status === 308 ? 0 : sent;
        continue;
      }
      throw new Error(await apiError(res));
    }
    throw new Error('The upload ended without a video.');
  } finally {
    fs.closeSync(fd);
  }
}

async function apiError(res: Response): Promise<string> {
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: { reason?: string }[] } };
  const reason = j.error?.errors?.[0]?.reason;
  if (reason === 'quotaExceeded' || reason === 'uploadLimitExceeded') return 'YouTube’s upload limit for today is reached. Try again tomorrow, or upload on youtube.com.';
  if (res.status === 403) return `YouTube refused the upload: ${j.error?.message ?? 'not allowed'}`;
  return j.error?.message ?? `YouTube refused the upload (${res.status}).`;
}
