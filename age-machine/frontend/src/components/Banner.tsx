export default function Banner({ text, tone = "warn" }: { text: string; tone?: "warn" | "error" }) {
  const cls = tone === "error" ? "bg-red-950 text-red-200 border-red-900" : "bg-amber-950/60 text-amber-200 border-amber-900";
  return <div role="status" className={`border-b px-8 py-2 text-sm ${cls}`}>{text}</div>;
}
