import { useEffect, useState } from "react";
import { go } from "../App";
import { deleteSession, listSessions, originalUrl, type SessionRecord } from "../api";

export default function Gallery() {
  const [sessions, setSessions] = useState<SessionRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => listSessions().then(setSessions).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Gallery</h1>
      {error && <p className="text-sm text-red-300">{error}</p>}
      {sessions?.length === 0 && <p className="text-neutral-400">No photos yet.</p>}
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
        {sessions?.map((s) => (
          <article key={s.id} data-testid="session-card" className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900 p-3">
            <img src={originalUrl(s.id)} alt="" className="h-56 w-full rounded-lg object-cover" />
            <p className="text-sm text-neutral-300">
              {new Date(s.created_at).toLocaleString()} · age {s.current_age} · {s.result_count ?? 0} {s.result_count === 1 ? "result" : "results"}
            </p>
            <div className="flex gap-3 text-sm">
              <button onClick={() => go(`/results/${s.id}`)} className="text-amber-400 underline">Open</button>
              <button onClick={() => go(`/create/${s.id}`)} className="text-amber-400 underline">Create more</button>
              <button onClick={() => { if (confirm("Delete this photo and its results?")) deleteSession(s.id).then(load); }}
                className="text-neutral-500 underline">Delete</button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
