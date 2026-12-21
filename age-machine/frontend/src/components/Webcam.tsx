import { useEffect, useRef, useState } from "react";

export default function Webcam({ onCapture, onClose }: { onCapture: (b: Blob) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    navigator.mediaDevices?.getUserMedia({ video: { width: 1920, height: 1080 } })
      .then((s) => { stream = s; if (video.current) video.current.srcObject = s; })
      .catch(() => setError("Age Machine couldn't open your camera. Check that it's allowed in your browser and macOS settings."));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);
  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob((b) => b && onCapture(new File([b], "webcam.jpg", { type: "image/jpeg" })), "image/jpeg", 0.95);
  };
  return (
    <div className="space-y-3">
      {error ? <p className="text-sm text-red-300">{error}</p> :
        <video ref={video} autoPlay playsInline muted className="max-h-96 rounded-lg bg-black" />}
      <div className="flex gap-3">
        {!error && <button onClick={take} className="rounded-lg bg-amber-400 px-4 py-2 font-medium text-neutral-950">Take photo</button>}
        <button onClick={onClose} className="rounded-lg border border-neutral-700 px-4 py-2">Close camera</button>
      </div>
    </div>
  );
}
