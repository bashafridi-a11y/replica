// After an export: pick where to post it. Keepframe checks the file against that platform's limits, prepares the
// text to paste (title, description with chapters, hashtags), shows the file and opens the platform's own upload
// page. The person uploads with their own account; nothing is sent from the app.
import { useEffect, useState } from 'react';
import { chapters, youtubeChapters } from '../../shared/chapters';
import { allKeywords } from '../../shared/library';
import { projectDuration } from '../../shared/timeline';
import { checkVideo, composeText, parseHashtags, PLATFORMS, type PlatformId, type VideoInfo } from '../../shared/share';
import type { Project } from '../../shared/types';
import { aiUses } from '../../shared/disclosure';
import { api } from '../lib/api';
import { t } from '../lib/i18n';

export function SharePanel({ project, file }: { project: Project; file: string }) {
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [pid, setPid] = useState<PlatformId | null>(null);
  const [title, setTitle] = useState(project.name);
  const [desc, setDesc] = useState('');
  const [tags, setTags] = useState(() => allKeywords(project.assets).slice(0, 8).map((k) => `#${k.replace(/\s+/g, '')}`).join(' '));
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => void api.exportInfo(file).then(setInfo).catch(() => setInfo(null)), [file]);
  const p = PLATFORMS.find((x) => x.id === pid);
  const ch = youtubeChapters(chapters(project, projectDuration(project)));
  const composed = p && composeText(p, { title, description: desc, hashtags: parseHashtags(tags), chapters: ch.problem ? undefined : ch.text });
  const copy = async (what: string, text: string) => {
    await api.copyText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  };
  return (
    <div className="share" data-testid="share">
      <div className="note">{t('Post it')}</div>
      <div className="share-platforms">
        {PLATFORMS.map((x) => <button key={x.id} className={`chip ${pid === x.id ? 'on' : ''}`} onClick={() => setPid(x.id)} data-testid={`share-${x.id}`}>{x.name}</button>)}
      </div>
      {p && (
        <>
          {info && (
            <ul className="share-checks" data-testid="share-checks">
              {checkVideo(p, info).map((c, i) => <li key={i} className={c.ok ? 'ok' : 'bad'}>{c.ok ? '✓' : '⚠'} {t(c.text, c.vars)}</li>)}
            </ul>
          )}
          <label className="note" htmlFor="share-title">{t('Title')}</label>
          <input id="share-title" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="share-title" />
          <label className="note" htmlFor="share-desc">{t('Description')}</label>
          <textarea id="share-desc" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} data-testid="share-desc" />
          <label className="note" htmlFor="share-tags">{t('Hashtags')}</label>
          <input id="share-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#travel #food" data-testid="share-tags" />
          {p.chapters && ch.problem && chapters(project, projectDuration(project)).length > 0 && <div className="note">{t(ch.problem)}</div>}
          {composed && (
            <>
              <pre className="share-preview" data-testid="share-preview">{composed.title ? `${composed.title}\n\n` : ''}{composed.text}</pre>
              {composed.cut && <div className="note" style={{ color: 'var(--warning)' }}>{t('Shortened to fit {name}’s limit.', { name: p.name })}</div>}
              <div className="share-actions">
                {composed.title !== undefined && <button className="btn" onClick={() => void copy('title', composed.title!)} data-testid="copy-title">{copied === 'title' ? t('Copied') : t('Copy title')}</button>}
                <button className="btn" onClick={() => void copy('text', composed.text)} data-testid="copy-text">{copied === 'text' ? t('Copied') : composed.title !== undefined ? t('Copy description') : t('Copy caption')}</button>
                <button className="btn" onClick={() => api.reveal(file)}>{t('Show file')}</button>
                <a className="btn primary" href={p.url} target="_blank" rel="noreferrer" data-testid="share-open">{t('Open {name}', { name: p.name })}</a>
              </div>
              <div className="note">{t('Upload the file there with your own account. Upload limits change; these checks are a guide.')}</div>
              {(p.id === 'youtube' || p.id === 'shorts') && <YoutubePost project={project} file={file} title={composed.title ?? title} text={composed.text} tags={parseHashtags(tags)} />}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Post straight to the person's YouTube channel with the official API, after they sign in with Google. */
function YoutubePost({ project, file, title, text, tags }: { project: Project; file: string; title: string; text: string; tags: string[] }) {
  type St = Awaited<ReturnType<typeof api.youtubeStatus>>;
  const [st, setSt] = useState<St | null>(null);
  const [privacy, setPrivacy] = useState<'private' | 'unlisted' | 'public'>('private');
  const [kids, setKids] = useState<'' | 'no' | 'yes'>('');
  const [busy, setBusy] = useState<'connect' | 'upload' | null>(null);
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const refresh = () => void api.youtubeStatus().then(setSt);
  useEffect(refresh, []);
  useEffect(() => api.onProgress((ch, x) => { if (ch === 'youtube') setPct(x); }), []);
  if (!st?.configured) return null;
  const synthetic = aiUses(project).length > 0;
  const clean = (e: unknown) => String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const connect = async () => {
    setErr(null);
    setBusy('connect');
    try { await api.youtubeConnect(); } catch (e) { setErr(clean(e)); } finally { setBusy(null); refresh(); }
  };
  const upload = async () => {
    setErr(null);
    setDone(null);
    setBusy('upload');
    setPct(0);
    try {
      const id = await api.youtubeUpload({ file, title, description: text, tags, privacy, madeForKids: kids === 'yes', synthetic });
      setDone(`https://youtu.be/${id}`);
    } catch (e) {
      const m = clean(e);
      if (m !== 'cancelled') setErr(m);
    } finally {
      setBusy(null);
      refresh();
    }
  };
  return (
    <div className="yt-post" data-testid="yt-post">
      <b>{t('Post directly to YouTube')}</b>
      {!st.connected ? (
        <>
          <div className="note">{t('Sign in with Google in your browser. Keepframe only asks to upload videos, and never sees your password.')}</div>
          <button className="btn" disabled={busy !== null} onClick={() => void connect()} data-testid="yt-connect">{busy === 'connect' ? t('Waiting for Google…') : t('Connect YouTube channel')}</button>
        </>
      ) : (
        <>
          <div className="field wide">
            <label>{t('Visibility')}</label>
            <select value={privacy} onChange={(e) => setPrivacy(e.target.value as typeof privacy)} aria-label={t('Visibility')} data-testid="yt-privacy">
              <option value="private">{t('Private')}</option>
              <option value="unlisted">{t('Unlisted')}</option>
              <option value="public">{t('Public')}</option>
            </select>
          </div>
          <div className="field wide">
            <label>{t('Made for kids?')}</label>
            <select value={kids} onChange={(e) => setKids(e.target.value as typeof kids)} aria-label={t('Made for kids?')} data-testid="yt-kids">
              <option value="">{t('Choose (required by YouTube)')}</option>
              <option value="no">{t('No, it’s not made for kids')}</option>
              <option value="yes">{t('Yes, it’s made for kids')}</option>
            </select>
          </div>
          {synthetic && <div className="note" data-testid="yt-synthetic">{t('This video uses AI-generated or AI-altered content, so it will be marked as altered or synthetic content on YouTube.')}</div>}
          {busy === 'upload' ? (
            <>
              <div className="progress"><div style={{ width: `${Math.round(pct * 100)}%` }} /></div>
              <button className="btn ghost" onClick={() => void api.youtubeCancel()}>{t('Cancel')}</button>
            </>
          ) : (
            <div className="share-actions">
              <button className="btn primary" disabled={!kids} onClick={() => void upload()} data-testid="yt-upload">{t('Upload to YouTube')}</button>
              <button className="btn ghost" onClick={async () => { await api.youtubeDisconnect(); refresh(); }}>{t('Disconnect')}</button>
            </div>
          )}
          {done && <div className="note" data-testid="yt-done">✓ {t('Uploaded.')} <a href={done} target="_blank" rel="noreferrer">{done}</a></div>}
        </>
      )}
      {err && <div className="error-box" data-testid="yt-error">{err}</div>}
    </div>
  );
}
