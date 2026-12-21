import { useEffect, useState } from "react";
import { go } from "../App";
import { type Gender, type PhotoCheck, type SessionRecord, uploadPhoto } from "../api";
import CheckCard from "../components/CheckCard";
import DropZone from "../components/DropZone";
import Webcam from "../components/Webcam";

const GENDERS: { value: Gender; label: string }[] = [
  { value: "man", label: "Man" }, { value: "woman", label: "Woman" }, { value: "other", label: "Other" },
];

export default function NewPhoto() {
  const [file, setFile] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [age, setAge] = useState("");
  const [gender, setGender] = useState<Gender>("man");
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ check: PhotoCheck; session?: SessionRecord } | null>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (f: Blob) => {
    setFile(f); setResult(null); setError(null); setCamera(false);
    const heic = /hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test((f as File).name ?? "");
    setPreview(heic ? null : URL.createObjectURL(f));
  };

  const ageNum = Number(age);
  const ready = file && age !== "" && Number.isInteger(ageNum) && ageNum > 0 && ageNum <= 100;

  const submit = async () => {
    if (!file) return setError("Choose a photo first.");
    if (!ready) return setError("Enter your age now as a whole number.");
    setBusy(true); setError(null); setResult(null);
    try {
      const r = await uploadPhoto(file, ageNum, gender);
      setResult(r.ok ? { check: r.check, session: r.session } : { check: r.check });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-10 xl:grid-cols-[minmax(0,36rem)_minmax(0,40rem)]">
      <section className="space-y-5">
        <h1 className="text-2xl font-semibold">New photo</h1>
        {camera ? <Webcam onCapture={pick} onClose={() => setCamera(false)} /> : <DropZone onFile={pick} preview={preview} />}
        {file && !preview && !camera && <p className="text-sm text-neutral-400">Photo chosen: {(file as File).name ?? "photo"}</p>}
        <p className="text-sm text-neutral-400">Use photos of yourself, or of people who agreed.</p>
        {!camera && <button onClick={() => setCamera(true)} className="text-sm text-amber-400 underline">Use webcam</button>}

        <div className="flex flex-wrap items-end gap-6">
          <label className="block space-y-1">
            <span className="text-sm text-neutral-300">Your age now</span>
            <input type="number" inputMode="numeric" min={18} max={100} value={age}
              onChange={(e) => setAge(e.target.value)}
              className="block w-28 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2" />
          </label>
          <fieldset className="space-y-1">
            <legend className="text-sm text-neutral-300">Gender presentation</legend>
            <div className="flex overflow-hidden rounded-lg border border-neutral-700">
              {GENDERS.map((g) => (
                <label key={g.value} className={`cursor-pointer px-4 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-300 ${gender === g.value ? "bg-amber-400 text-neutral-950" : "bg-neutral-900"}`}>
                  <input type="radio" name="gender" value={g.value} checked={gender === g.value}
                    onChange={() => setGender(g.value)} className="sr-only" />
                  {g.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <button onClick={submit} disabled={busy}
          className="rounded-lg bg-amber-400 px-5 py-2.5 font-medium text-neutral-950 hover:bg-amber-300 disabled:opacity-50">
          {busy ? "Checking…" : "Check photo"}
        </button>
        {error && <p className="text-sm text-red-300">{error}</p>}
      </section>
      <section className="pt-12">
        {result && (
          <CheckCard check={result.check}
            onContinue={result.session ? () => go(`/create/${result.session!.id}`) : undefined} />
        )}
      </section>
    </div>
  );
}
