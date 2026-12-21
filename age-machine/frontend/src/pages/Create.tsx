import { useEffect, useRef, useState } from "react";
import { go } from "../App";
import { cancelJob, createJob, getJob, getSession, type JobStatus, originalUrl, type SessionDetail } from "../api";
import Progress from "../components/Progress";

const TABS = [
  { id: "slider", label: "Slider", enabled: true },
  { id: "timeline", label: "Timeline", enabled: false },
  { id: "weight", label: "Weight", enabled: false },
  { id: "morph", label: "Morph", enabled: false },
];

export function useJob(onDone: (j: JobStatus) => void) {
  const [job, setJob] = useState<JobStatus | null>(null);
  const timer = useRef<number | null>(null);
  const stop = () => { if (timer.current) window.clearInterval(timer.current); timer.current = null; };
  useEffect(() => stop, []);
  const watch = (jid: string) => {
    stop();
    timer.current = window.setInterval(async () => {
      try {
        const j = await getJob(jid);
        setJob(j);
        if (["done", "failed", "cancelled"].includes(j.state)) { stop(); onDone(j); }
      } catch { stop(); }
    }, 400);
  };
  return { job, setJob, watch };
}

export default function Create({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [target, setTarget] = useState(50);
  const [error, setError] = useState<string | null>(null);
  const { job, setJob, watch } = useJob((j) => {
    if (j.state === "done") go(`/results/${sessionId}/${j.id}`);
    else if (j.state === "failed") setError(j.error);
    else setJob(null);
  });

  useEffect(() => {
    getSession(sessionId).then((s) => {
      setSession(s);
      setTarget(Math.min(60, Math.max(18, s.current_age + 20)));
    }).catch((e) => setError(e.message));
  }, [sessionId]);

  const generate = async () => {
    setError(null);
    try {
      const { job_id } = await createJob(sessionId, target);
      watch(job_id);
    } catch (e) { setError((e as Error).message); }
  };

  const running = job && !["done", "failed", "cancelled"].includes(job.state);
  return (
    <div className="flex flex-wrap gap-10">
      {session && <img src={originalUrl(sessionId)} alt="Original photo" className="h-[36rem] rounded-xl object-contain" />}
      <section className="min-w-[28rem] max-w-2xl flex-1 space-y-6">
        <h1 className="text-2xl font-semibold">Create</h1>
        <div role="tablist" className="flex gap-1 border-b border-neutral-800">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={t.id === "slider"} disabled={!t.enabled}
              title={t.enabled ? undefined : "Coming in a later phase"}
              className={`px-4 py-2 text-sm ${t.id === "slider" ? "border-b-2 border-amber-400 text-white" : "text-neutral-500"} disabled:cursor-not-allowed`}>
              {t.label}{!t.enabled && " (later phase)"}
            </button>
          ))}
        </div>
        <div className="space-y-3">
          <label className="flex items-center gap-4">
            <span className="text-sm text-neutral-300">Target age</span>
            <input type="number" min={18} max={60} value={target}
              onChange={(e) => setTarget(Math.max(18, Math.min(60, Number(e.target.value) || 18)))}
              className="w-24 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2" />
          </label>
          <input type="range" min={18} max={60} value={target} aria-label="Target age slider"
            onChange={(e) => setTarget(Number(e.target.value))} className="w-full accent-amber-400" />
          <div className="flex justify-between text-xs text-neutral-500"><span>18</span><span>60</span></div>
          {session && <p className="text-sm text-neutral-400">You are {session.current_age} now.</p>}
        </div>
        {running ? <Progress job={job!} onCancel={() => cancelJob(job!.id)} /> : (
          <button onClick={generate} disabled={!session}
            className="rounded-lg bg-amber-400 px-5 py-2.5 font-medium text-neutral-950 hover:bg-amber-300 disabled:opacity-50">
            Generate
          </button>
        )}
        {error && <p className="text-sm text-red-300">{error}</p>}
      </section>
    </div>
  );
}
