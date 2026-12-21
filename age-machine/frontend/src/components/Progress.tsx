import type { JobStatus } from "../api";

function eta(s: number | null) {
  if (s == null) return "Estimating time left…";
  if (s < 60) return `About ${Math.max(1, Math.round(s))} s left`;
  return `About ${Math.round(s / 60)} min left`;
}

export default function Progress({ job, onCancel }: { job: JobStatus; onCancel: () => void }) {
  const pct = Math.round(job.progress * 100);
  return (
    <div className="max-w-xl space-y-2" data-testid="progress">
      <div className="flex justify-between text-sm text-neutral-300">
        <span>{job.state === "queued" ? "Waiting…" : `Making you at ${job.current_age ?? "…"}`} · {pct}%</span>
        <span>{eta(job.eta_seconds)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded bg-neutral-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full bg-amber-400 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <button onClick={onCancel} className="text-sm text-neutral-400 underline hover:text-white">Cancel</button>
    </div>
  );
}
