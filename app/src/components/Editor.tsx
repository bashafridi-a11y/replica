import { useEffect, useRef, useState } from 'react';
import * as A from '../lib/actions';
import { api, isMac } from '../lib/api';
import { useStore } from '../lib/store';
import { ExportDialog } from './ExportDialog';
import { IconBack, IconExport, IconRedo, IconUndo } from './icons';
import { Inspector } from './Inspector';
import { LeftPanel } from './LeftPanel';
import { Preview } from './Preview';
import { Timeline } from './Timeline';
import { t } from '../lib/i18n';

const isTyping = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

function runCommand(cmd: string) {
  const s = useStore.getState();
  if (isTyping() && ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(cmd)) {
    document.execCommand(cmd === 'redo' ? 'redo' : cmd);
    return;
  }
  switch (cmd) {
    case 'undo': return s.undo();
    case 'redo': return s.redo();
    case 'cut': return A.cut();
    case 'copy': return A.copy();
    case 'paste': return A.paste();
    case 'duplicate': return A.duplicate();
    case 'selectAll': return A.selectAll();
  }
}

export function Editor() {
  const name = useStore((s) => s.project!.name);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [exporting, setExporting] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [tlH, setTlH] = useState(300);
  const saveTimer = useRef<number>();

  // autosave 800ms after the last change, and on leave
  useEffect(() => {
    const save = async () => {
      const p = useStore.getState().project;
      if (!p) return;
      setSaveState('saving');
      try {
        await api.saveProject(p);
        setSaveState('saved');
      } catch (e) {
        setSaveState('error');
        useStore.getState().toast(t("Autosave failed: {message}", { message: (e as Error).message }), 'error');
      }
    };
    const unsub = useStore.subscribe((s, prev) => {
      if (s.dirty !== prev.dirty && s.project) {
        window.clearTimeout(saveTimer.current);
        setSaveState('saving');
        saveTimer.current = window.setTimeout(save, 800);
      }
    });
    const flush = () => {
      window.clearTimeout(saveTimer.current);
      void save();
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      unsub();
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);

  useEffect(() => {
    void api.getSettings().then((s) => s.previewQuality && useStore.getState().setPreviewQuality(s.previewQuality));
  }, []);

  // background media jobs (filmstrips, waveforms, proxies)
  useEffect(
    () =>
      api.onMediaUpdated((projectId, a) => {
        if (useStore.getState().project?.id === projectId) useStore.getState().patchAsset(a);
      }),
    [],
  );

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping()) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && isMac && ['z', 'x', 'c', 'v', 'd', 'a'].includes(k)) return; // handled by the app menu
      if (useStore.getState().gestureBase) return;
      let handled = true;
      if (mod && k === 'z' && !e.shiftKey) runCommand('undo');
      else if (mod && ((k === 'z' && e.shiftKey) || k === 'y')) runCommand('redo');
      else if (mod && k === 'x') runCommand('cut');
      else if (mod && k === 'c') runCommand('copy');
      else if (mod && k === 'v') runCommand('paste');
      else if (mod && k === 'd') runCommand('duplicate');
      else if (mod && k === 'a') runCommand('selectAll');
      else if (mod && k === 'b') A.split();
      else if (mod && k === 'e') setExporting(true);
      else if (mod && (k === '=' || k === '+')) useStore.getState().setZoom(useStore.getState().pxPerSec * 1.25);
      else if (mod && k === '-') useStore.getState().setZoom(useStore.getState().pxPerSec / 1.25);
      else if (mod) handled = false;
      else if (k === ' ') A.togglePlay();
      else if (k === 's') A.split();
      else if (k === 'delete' || k === 'backspace') A.remove();
      else if (k === 'arrowleft') A.stepFrames(e.shiftKey ? -useStore.getState().project!.canvas.fps : -1);
      else if (k === 'arrowright') A.stepFrames(e.shiftKey ? useStore.getState().project!.canvas.fps : 1);
      else if (k === 'home') A.seek(0);
      else if (k === 'end') A.seek(Number.MAX_SAFE_INTEGER);
      else if (k === 'n') useStore.getState().toggleSnapping();
      else if (k === 'm') A.toggleMarker();
      else if (k === 'a') useStore.getState().setTool('select');
      else if (k === 'r') useStore.getState().setTool('roll');
      else if (k === 'y') useStore.getState().setTool('slip');
      else if (k === 'u') useStore.getState().setTool('slide');
      else if (k === 'escape') useStore.getState().select([]);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    const offMenu = window.onMenu?.(runCommand);
    const offToast = window.onToast?.((m) => useStore.getState().toast(m, 'error'));
    return () => {
      window.removeEventListener('keydown', onKey);
      offMenu?.();
      offToast?.();
    };
  }, []);

  const onSplitter = (e: React.PointerEvent) => {
    const y0 = e.clientY;
    const h0 = tlH;
    const move = (ev: PointerEvent) => setTlH(Math.max(180, Math.min(window.innerHeight - 320, h0 - (ev.clientY - y0))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="editor" style={{ ['--timeline-h' as string]: `${tlH}px` }}>
      <header className="topbar">
        <button
          className="btn ghost"
          onClick={async () => {
            window.clearTimeout(saveTimer.current);
            const p = useStore.getState().project;
            if (p) await api.saveProject(p).catch(() => {});
            useStore.getState().close();
          }}
          data-testid="back"
        ><IconBack />  {t("Projects")}</button>
        <button className="icon-btn" title={t("Undo (Ctrl+Z)")} disabled={!canUndo} onClick={() => useStore.getState().undo()}><IconUndo /></button>
        <button className="icon-btn" title={t("Redo (Ctrl+Shift+Z)")} disabled={!canRedo} onClick={() => useStore.getState().redo()}><IconRedo /></button>
        <div className="title">
          <input
            type="text"
            defaultValue={name}
            aria-label={t("Project name")}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim();
              if (v && v !== name) A.updateProject((p) => ({ ...p, name: v }));
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <span className="saved" data-testid="save-state">{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? t("Not saved") : t("Saved")}</span>
        </div>
        <button className="btn ghost" onClick={() => setSavingTpl(true)} title={t("Save this edit as a reusable template")} data-testid="save-template">{t("Save as template")}</button>
        <button className="btn primary" onClick={() => setExporting(true)} data-testid="export"><IconExport />  {t("Export")}</button>
      </header>
      <div className="workspace">
        <LeftPanel />
        <Preview />
        <Inspector />
      </div>
      <div className="splitter" onPointerDown={onSplitter} />
      <Timeline />
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {savingTpl && <SaveTemplateDialog onClose={() => setSavingTpl(false)} />}
    </div>
  );
}

function SaveTemplateDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(t("{name} template", { name: useStore.getState().project!.name }));
  const save = async () => {
    await A.saveAsTemplate(name.trim() || t("My template"));
    onClose();
  };
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={t("Save as template")}>
        <h2>{t("Save as template")}</h2>
        <div className="row">
          <label htmlFor="tpl-name">{t("Name")}</label>
          <input id="tpl-name" type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <div className="note">{t("Your photos and videos become empty slots; text, effects, transitions and timing are kept.")}</div>
        </div>
        <div className="actions">
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" onClick={save} data-testid="save-template-confirm">{t("Save")}</button>
        </div>
      </div>
    </div>
  );
}
