// Original stickers, drawn as SVG and rasterised to PNG when added.
import * as A from '../lib/actions';
import { t, tk } from '../lib/i18n';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${body}</svg>`;

export const STICKERS: { id: string; name: string; svg: string }[] = [
  { id: 'star', name: tk('Star'), svg: svg('<path d="M100 14l25 55 60 6-45 40 13 59-53-31-53 31 13-59-45-40 60-6z" fill="#ffd24d" stroke="#1d1d1d" stroke-width="8" stroke-linejoin="round"/>') },
  { id: 'heart', name: tk('Heart'), svg: svg('<path d="M100 178S20 128 20 74a40 40 0 0 1 80-12 40 40 0 0 1 80 12c0 54-80 104-80 104z" fill="#ff4d6d" stroke="#1d1d1d" stroke-width="8" stroke-linejoin="round"/>') },
  { id: 'arrow', name: tk('Arrow'), svg: svg('<path d="M20 86h104V46l60 54-60 54v-40H20z" fill="#ffffff" stroke="#1d1d1d" stroke-width="8" stroke-linejoin="round"/>') },
  { id: 'wow', name: tk('Wow bubble'), svg: svg('<path d="M30 40h140a16 16 0 0 1 16 16v66a16 16 0 0 1-16 16H88l-40 34 6-34H30a16 16 0 0 1-16-16V56a16 16 0 0 1 16-16z" fill="#ffffff" stroke="#1d1d1d" stroke-width="8" stroke-linejoin="round"/><text x="100" y="108" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="46" text-anchor="middle" fill="#7c5cff">WOW!</text>') },
  { id: 'ring', name: tk('Circle'), svg: svg('<ellipse cx="100" cy="100" rx="82" ry="70" fill="none" stroke="#ff3b30" stroke-width="12" stroke-dasharray="380 30" transform="rotate(-12 100 100)"/>') },
  { id: 'sparkle', name: tk('Sparkle'), svg: svg('<path d="M100 10c8 50 20 70 70 80-50 10-62 30-70 80-8-50-20-70-70-80 50-10 62-30 70-80z" fill="#fff6c2" stroke="#ffb547" stroke-width="6"/>') },
  { id: 'new', name: tk('New badge'), svg: svg('<path d="M100 8l22 18 28-4 6 28 24 16-14 25 8 27-26 12-8 27-28-6-22 18-22-18-28 6-8-27-26-12 8-27-14-25 24-16 6-28 28 4z" fill="#3ccf91" stroke="#1d1d1d" stroke-width="6" stroke-linejoin="round"/><text x="100" y="116" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="44" text-anchor="middle" fill="#ffffff">NEW</text>') },
  { id: 'check', name: tk('Check'), svg: svg('<circle cx="100" cy="100" r="84" fill="#3ccf91" stroke="#1d1d1d" stroke-width="8"/><path d="M58 102l28 28 56-60" fill="none" stroke="#ffffff" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>') },
  { id: 'smile', name: tk('Smile'), svg: svg('<circle cx="100" cy="100" r="84" fill="#ffd24d" stroke="#1d1d1d" stroke-width="8"/><circle cx="72" cy="80" r="11" fill="#1d1d1d"/><circle cx="128" cy="80" r="11" fill="#1d1d1d"/><path d="M58 116c18 32 66 32 84 0" fill="none" stroke="#1d1d1d" stroke-width="10" stroke-linecap="round"/>') },
  { id: 'bolt', name: tk('Bolt'), svg: svg('<path d="M116 10L40 116h52l-12 74 80-110h-54z" fill="#ffd24d" stroke="#1d1d1d" stroke-width="8" stroke-linejoin="round"/>') },
  { id: 'pin', name: tk('Pin'), svg: svg('<path d="M100 190s-62-66-62-108a62 62 0 0 1 124 0c0 42-62 108-62 108z" fill="#ff4d6d" stroke="#1d1d1d" stroke-width="8"/><circle cx="100" cy="82" r="22" fill="#ffffff" stroke="#1d1d1d" stroke-width="6"/>') },
  { id: 'subscribe', name: tk('Subscribe'), svg: svg('<rect x="12" y="62" width="176" height="76" rx="18" fill="#ff3b30" stroke="#1d1d1d" stroke-width="6"/><text x="100" y="112" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="28" text-anchor="middle" fill="#ffffff">SUBSCRIBE</text>') },
];

export function StickersTab() {
  return (
    <>
      <div className="note" style={{ marginBottom: 8 }}>{t("Adds a 3s sticker at the playhead on an overlay track.")}</div>
      <div className="tile-grid">
        {STICKERS.map((s) => (
          <button key={s.id} className="tile" onClick={() => void A.addSticker(s.svg, t("Sticker · {name}", { name: t(s.name) }))} title={s.name} data-testid={`sticker-${s.id}`}>
            <img alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.svg)}`} style={{ width: '70%', aspectRatio: '1', display: 'block' }} />
            {t(s.name)}
          </button>
        ))}
      </div>
    </>
  );
}
