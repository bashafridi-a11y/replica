// Licences and credits: the third-party notices shipped with the app (resources/LICENSES/THIRD-PARTY.md), plus the
// trademarks notice. Renders the file's headings, paragraphs and tables; links open in the browser.
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';

function cells(line: string) {
  return line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}
function Inline({ text }: { text: string }) {
  // `code`, **bold** and bare links
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|https?:\/\/[^\s)|,]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code>
        : p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b>
        : /^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a>
        : p,
      )}
    </>
  );
}

export function Credits({ onClose }: { onClose: () => void }) {
  const [md, setMd] = useState<string | null>(null);
  useEffect(() => void api.licences().then(setMd).catch(() => setMd('')), []);
  const blocks: JSX.Element[] = [];
  if (md) {
    const lines = md.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('#')) blocks.push(<h3 key={i}>{l.replace(/^#+\s*/, '')}</h3>);
      else if (l.startsWith('|')) {
        const rows: string[][] = [];
        while (i < lines.length && lines[i].startsWith('|')) {
          if (!/^\|[\s-|]+\|$/.test(lines[i])) rows.push(cells(lines[i]));
          i++;
        }
        i--;
        blocks.push(
          <table key={i} className="credits-table">
            <thead><tr>{rows[0].map((c, k) => <th key={k}>{c}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}><Inline text={c} /></td>)}</tr>)}</tbody>
          </table>,
        );
      } else if (l.trim()) blocks.push(<p key={i}><Inline text={l} /></p>);
    }
  }
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal credits" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={t('Licences and credits')} data-testid="credits">
        <h2>{t('Licences and credits')}</h2>
        <p className="note">{t('Keepframe is built with these open-source parts and models. Thank you to everyone who made them.')}</p>
        <button className="btn" onClick={() => void api.openNotices()} data-testid="open-notices">{t('Open full notices (every licence text)')}</button>
        {md === null ? <span className="spinner" /> : blocks}
        <h3>{t('Trademarks')}</h3>
        <p className="note" data-testid="trademarks">{t('Product and company names mentioned in Keepframe (such as camera log formats and keyboard layouts named after other editors) are trademarks of their owners and are used only to describe compatibility. Keepframe is not affiliated with or endorsed by them.')}</p>
        <div className="actions"><button className="btn primary" onClick={onClose}>{t('Done')}</button></div>
      </div>
    </div>
  );
}
