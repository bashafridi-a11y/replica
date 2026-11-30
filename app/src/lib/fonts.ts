// Open-licensed (SIL OFL) fonts bundled with the app. Used by the UI and for text clips.
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/inter/400-italic.css';
import '@fontsource/inter/700-italic.css';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/800.css';
import '@fontsource/bebas-neue/400.css';
import '@fontsource/playfair-display/400.css';
import '@fontsource/playfair-display/700.css';
import '@fontsource/permanent-marker/400.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';

export const FONTS = ['Inter', 'Montserrat', 'Bebas Neue', 'Playfair Display', 'Permanent Marker', 'JetBrains Mono'];

/** Canvas text needs the font face loaded before it draws, or it silently falls back. */
export async function ensureFonts(): Promise<void> {
  const weights = ['400', '700', '800'];
  await Promise.all(FONTS.flatMap((f) => weights.map((w) => document.fonts.load(`${w} 48px "${f}"`).catch(() => []))));
}
