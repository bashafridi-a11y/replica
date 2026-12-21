import { useEffect, useState } from "react";
import { deleteAll, getSettings, getStatus, putSettings, type Settings } from "../api";

export default function SettingsPage({ onChange }: { onChange: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [folder, setFolder] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    getSettings().then(setS).catch((e) => setError(e.message));
    getStatus().then((st) => setFolder(st.storage_dir)).catch(() => undefined);
  }, []);

  const save = async (next: Settings) => {
    setError(null);
    try { setS(await putSettings(next)); setMsg("Saved."); onChange(); } catch (e) { setError((e as Error).message); }
  };

  const wipe = async () => {
    setError(null);
    try {
      const { deleted } = await deleteAll();
      setMsg(`Deleted ${deleted} ${deleted === 1 ? "session" : "sessions"}.`);
      setConfirming(false); setTyped("");
    } catch (e) { setError((e as Error).message); }
  };

  if (!s) return <p className="text-neutral-400">{error ?? "Loading…"}</p>;
  return (
    <div className="max-w-2xl space-y-8">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <section className="space-y-2">
        <label className="block space-y-1">
          <span className="text-sm text-neutral-300">Storage folder</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)}
            className="block w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2" />
        </label>
        <button onClick={() => save({ ...s, storage_dir: folder || null })} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm">Use this folder</button>
      </section>
      <section className="space-y-3">
        <label className="block space-y-1">
          <span className="text-sm text-neutral-300">Image engine</span>
          <select value={s.engine} onChange={(e) => save({ ...s, engine: e.target.value as Settings["engine"] })}
            className="block rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2">
            <option value="mock">Test engine (not real images)</option>
            <option value="sdxl_instantid" disabled>SDXL + InstantID (phase 2)</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.low_memory} onChange={(e) => save({ ...s, low_memory: e.target.checked })} />
          Low memory mode (slower, uses less memory)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.face_restore} onChange={(e) => save({ ...s, face_restore: e.target.checked })} />
          Sharpen faces at the end
        </label>
      </section>
      <section className="space-y-3 rounded-xl border border-red-900 p-5">
        <h2 className="font-semibold text-red-300">Delete all my photos</h2>
        <p className="text-sm text-neutral-400">Removes every original photo, every result and the history. This can't be undone.</p>
        {!confirming ? (
          <button onClick={() => setConfirming(true)} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium hover:bg-red-600">Delete all my photos</button>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm">Type DELETE to confirm</span>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus
                className="block w-48 rounded-lg border border-red-800 bg-neutral-900 px-3 py-2" />
            </label>
            <div className="flex gap-3">
              <button onClick={wipe} disabled={typed !== "DELETE"} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium disabled:opacity-40">Delete everything</button>
              <button onClick={() => { setConfirming(false); setTyped(""); }} className="rounded-lg border border-neutral-700 px-4 py-2 text-sm">Cancel</button>
            </div>
          </div>
        )}
      </section>
      {msg && <p role="status" className="text-sm text-green-300">{msg}</p>}
      {error && <p className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
