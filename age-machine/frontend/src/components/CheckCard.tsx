import type { PhotoCheck } from "../api";

const SHOT: Record<string, string> = { face: "Face close-up", half_body: "Half-body photo", full_body: "Full-body photo" };

export default function CheckCard({ check, onContinue }: { check: PhotoCheck; onContinue?: () => void }) {
  const blocking = check.issues.filter((i) => i.blocking);
  const warnings = check.issues.filter((i) => !i.blocking);
  const blocked = blocking.length > 0;
  return (
    <section data-testid="check-card"
      className={`max-w-2xl space-y-3 rounded-xl border p-5 ${blocked ? "border-red-800 bg-red-950/40" : "border-neutral-800 bg-neutral-900"}`}>
      <h2 className="font-semibold">{blocked ? "We can't use this photo" : "Photo check"}</h2>
      <p className="text-sm text-neutral-400">
        {check.shot_type ? SHOT[check.shot_type] : "No face found"} · {check.width}×{check.height} px
        {check.estimated_age != null && ` · looks about ${Math.round(check.estimated_age)}`}
      </p>
      {blocking.map((i) => <p key={i.code} className="text-sm text-red-300">{i.message}</p>)}
      {warnings.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-amber-300">
          {warnings.map((i) => <li key={i.code}>{i.message}</li>)}
        </ul>
      )}
      {!blocked && onContinue && (
        <button onClick={onContinue} className="rounded-lg bg-amber-400 px-4 py-2 font-medium text-neutral-950 hover:bg-amber-300">
          {warnings.length ? "Continue anyway" : "Continue"}
        </button>
      )}
    </section>
  );
}
