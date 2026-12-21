import { useEffect, useState } from "react";
import { go } from "../App";
import { cancelJob, createJob, deleteResult, getJob, getSession, type JobStatus, originalUrl, resultUrl, type SessionDetail } from "../api";
import Progress from "../components/Progress";
import { useJob } from "./Create";

export default function Results({ sessionId, jobId }: { sessionId: string; jobId?: string }) {
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [lastJob, setLastJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => getSession(sessionId).then(setSession).catch((e) => setError(e.message));
  const { job, watch } = useJob((j) => {
    setLastJob(j);
    if (j.state === "failed") setError(j.error);
    load();
  });

  useEffect(() => { load(); }, [sessionId]);
  useEffect(() => { if (jobId) getJob(jobId).then(setLastJob).catch(() => undefined); }, [jobId]);

  const regenerate = async (age: number) => {
    setError(null);
    try { watch((await createJob(sessionId, age)).job_id); } catch (e) { setError((e as Error).message); }
  };
  const running = job && !["done", "failed", "cancelled"].includes(job.state);
  const results = [...(session?.results ?? [])].reverse();

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-semibold">Results</h1>
        <button onClick={() => go(`/create/${sessionId}`)} className="text-sm text-amber-400 underline">Make another</button>
      </div>
      {lastJob?.blocked.map((b) => (
        <p key={`${b.age}-${b.code}`} className="max-w-3xl rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">
          Age {b.age}: {b.message}{" "}
          <button onClick={() => regenerate(b.age)} className="underline">Try again with a new seed</button>
        </p>
      ))}
      {running && <Progress job={job!} onCancel={() => cancelJob(job!.id)} />}
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
        <figure className="space-y-2">
          <img src={originalUrl(sessionId)} alt="Original photo" className="w-full rounded-lg" />
          <figcaption className="text-sm text-neutral-400">Original · {session?.current_age}</figcaption>
        </figure>
        {results.map((r) => (
          <figure key={r.id} className="space-y-2">
            <img src={resultUrl(sessionId, r.id)} alt={`You at ${r.target_age}`} className="w-full rounded-lg" />
            <figcaption className="flex items-center gap-3 text-sm">
              <span className="font-medium">Age {r.target_age}</span>
              {r.likeness != null && <span className="text-neutral-400">Likeness {Math.round(r.likeness * 100)}</span>}
              <a href={resultUrl(sessionId, r.id)} download={`age-${r.target_age}.png`} className="text-amber-400 underline">Save PNG</a>
              <button onClick={() => regenerate(r.target_age)} className="text-amber-400 underline">Regenerate</button>
              <button onClick={() => deleteResult(sessionId, r.id).then(load)} className="text-neutral-500 underline">Delete</button>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
