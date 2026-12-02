// After an export: pick where to post it. Keepframe checks the file against that platform's limits, prepares the
// text to paste (title, description with chapters, hashtags), shows the file and opens the platform's own upload
// page. The person uploads with their own account; nothing is sent from the app.
import { useEffect, useState } from 'react';
import { chapters, youtubeChapters } from '../../shared/chapters';
import { allKeywords } from '../../shared/library';
import { projectDuration } from '../../shared/timeline';
import { checkVideo, composeText, parseHashtags, PLATFORMS, type PlatformId, type VideoInfo } from '../../shared/share';
import type { Project } from '../../shared/types';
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
            </>
          )}
        </>
      )}
    </div>
  );
}
