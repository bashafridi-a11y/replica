// Plays the edit: a clock that moves the playhead, one video player that follows the main track,
// and one player for the music under the playhead. Players are only re-seeked when they drift.
import { useEffect, useRef } from 'react';
import { useVideoPlayer, type VideoPlayer } from 'expo-video';
import { avgSpeed, sourceTime } from '@core/anim';
import { assetOf, clipEnd, mainTrack, projectDuration } from '@core/timeline';
import type { Clip, Project } from '@core/types';
import { useStore } from './store';

const DRIFT_S = 0.25;

function at(p: Project, kind: 'main' | 'audio', t: number): Clip | undefined {
  const tracks = kind === 'main' ? [mainTrack(p)] : p.tracks.filter((x) => x.kind === 'audio' && !x.muted);
  for (const tr of tracks) for (const c of tr.clips) if (t >= c.startMs && t < clipEnd(c)) return c;
  return undefined;
}

function follow(player: VideoPlayer, loaded: { current: string | null }, p: Project, c: Clip | undefined, t: number, playing: boolean, muted: boolean) {
  const a = c && assetOf(p, c);
  if (!c || !a || a.kind === 'image' || a.status === 'offline') {
    if (player.playing) player.pause();
    return;
  }
  if (loaded.current !== a.path) {
    loaded.current = a.path;
    player.replace(a.path);
  }
  const want = sourceTime(c, t - c.startMs) / 1000;
  const rate = avgSpeed(c.speed);
  player.muted = muted || c.volume <= 0;
  player.volume = Math.min(1, c.volume);
  if (player.playbackRate !== rate) player.playbackRate = rate;
  player.preservesPitch = true;
  if (!playing) {
    if (player.playing) player.pause();
    if (Math.abs(player.currentTime - want) > 0.03) player.currentTime = want;
    return;
  }
  if (Math.abs(player.currentTime - want) > DRIFT_S) player.currentTime = want;
  if (!player.playing) player.play();
}

export function usePlayback() {
  const video = useVideoPlayer(null, (pl) => {
    pl.loop = false;
    pl.timeUpdateEventInterval = 0;
  });
  const music = useVideoPlayer(null);
  const vLoaded = useRef<string | null>(null);
  const mLoaded = useRef<string | null>(null);
  const project = useStore((s) => s.project);
  const playhead = useStore((s) => s.playheadMs);
  const playing = useStore((s) => s.playing);

  // the clock
  useEffect(() => {
    if (!playing) return;
    let last = Date.now();
    let raf = 0;
    const tick = () => {
      const s = useStore.getState();
      const now = Date.now();
      const end = s.project ? projectDuration(s.project) : 0;
      const next = s.playheadMs + (now - last);
      last = now;
      if (next >= end) {
        s.setPlayhead(end);
        s.setPlaying(false);
        return;
      }
      s.setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => {
    if (!project) return;
    const main = mainTrack(project);
    follow(video, vLoaded, project, at(project, 'main', playhead), playhead, playing, main.muted);
    follow(music, mLoaded, project, at(project, 'audio', playhead), playhead, playing, false);
  }, [project, playhead, playing, video, music]);

  return video;
}
