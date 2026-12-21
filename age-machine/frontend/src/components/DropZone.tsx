import { useState } from "react";

export default function DropZone({ onFile, preview }: { onFile: (f: File) => void; preview: string | null }) {
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
      className={`flex h-80 w-full max-w-xl cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed ${over ? "border-amber-400 bg-neutral-900" : "border-neutral-700"}`}>
      {preview ? <img src={preview} alt="Chosen photo" className="h-full w-full object-contain" /> : (
        <span className="text-center text-neutral-400">
          Drop a photo here or <span className="text-amber-400 underline">choose a file</span>
          <br /><span className="text-xs">JPG, PNG, HEIC or WebP</span>
        </span>
      )}
      <input data-testid="file-input" type="file" className="hidden"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} />
    </label>
  );
}
