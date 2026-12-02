// What AI made or changed in a project, so exports can say so in their metadata (transparency for synthetic or
// AI-altered content, e.g. the EU AI Act's Article 50). Only what's actually on the timeline counts. Pure.
import { expandCompounds } from './compound';
import { aiAreas } from './inpaint';
import { hasFigure, hasRetouch } from './retouch';
import { assetOf } from './timeline';
import type { Project } from './types';

export type AiUse = 'synthetic-voice' | 'object-removal' | 'face-retouch' | 'body-reshape' | 'background-removal';
const LABEL: Record<AiUse, string> = {
  'synthetic-voice': 'synthetic (text-to-speech) voice',
  'object-removal': 'AI object removal',
  'face-retouch': 'AI face retouching',
  'body-reshape': 'AI body reshaping',
  'background-removal': 'AI background removal',
};

export function aiUses(p: Project): AiUse[] {
  const out = new Set<AiUse>();
  for (const tr of expandCompounds(p).tracks) {
    if (tr.muted && tr.hidden) continue;
    for (const c of tr.clips) {
      const a = assetOf(p, c);
      if (a?.synthetic && !tr.muted && c.volume > 0) out.add('synthetic-voice');
      if (aiAreas(c).length) out.add('object-removal');
      if (hasRetouch(c.retouch)) out.add('face-retouch');
      if (hasFigure(c.figure)) out.add('body-reshape');
      if (c.removeBg) out.add('background-removal');
    }
  }
  return [...out];
}

/** ffmpeg output options that write the disclosure into the file (MP4/MOV/M4A), or nothing if no AI was used. */
export function disclosureMetadata(p: Project): string[] {
  const uses = aiUses(p);
  if (!uses.length) return [];
  const text = `Contains AI-generated or AI-altered content: ${uses.map((u) => LABEL[u]).join(', ')}. Made with Keepframe.`;
  return ['-metadata', `comment=${text}`, '-metadata', `description=${text}`, '-metadata', `ai_content=${uses.join(',')}`];
}
