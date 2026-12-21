import { useEffect, useState } from "react";
import { getStatus, type Status } from "./api";
import Banner from "./components/Banner";
import Create from "./pages/Create";
import Gallery from "./pages/Gallery";
import NewPhoto from "./pages/New";
import Results from "./pages/Results";
import SettingsPage from "./pages/Settings";

export function go(path: string) {
  window.location.hash = path;
}

function useHash() {
  const [hash, setHash] = useState(window.location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#/, "");
}

const NAV = [
  { href: "#/", label: "New" },
  { href: "#/gallery", label: "Gallery" },
  { href: "#/settings", label: "Settings" },
];

export default function App() {
  const path = useHash();
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  useEffect(() => {
    getStatus().then(setStatus).catch((e) => setStatusError(e.message));
  }, [path]);

  const parts = path.split("/").filter(Boolean);
  let page;
  if (parts[0] === "create" && parts[1]) page = <Create sessionId={parts[1]} />;
  else if (parts[0] === "results" && parts[1]) page = <Results sessionId={parts[1]} jobId={parts[2]} />;
  else if (parts[0] === "gallery") page = <Gallery />;
  else if (parts[0] === "settings") page = <SettingsPage onChange={() => getStatus().then(setStatus)} />;
  else page = <NewPhoto />;

  const active = "/" + (parts[0] ?? "");
  return (
    <div className="min-h-screen">
      <header className="flex items-center gap-8 border-b border-neutral-800 px-8 py-4">
        <span className="text-lg font-semibold tracking-tight text-amber-400">Age Machine</span>
        <nav className="flex gap-1">
          {NAV.map((n) => {
            const on = n.href.slice(1) === active || (n.href === "#/" && ["/", "/create", "/results"].includes(active));
            return (
              <a key={n.href} href={n.href}
                className={`rounded-md px-3 py-1.5 text-sm ${on ? "bg-neutral-800 text-white" : "text-neutral-400 hover:text-white"}`}>
                {n.label}
              </a>
            );
          })}
        </nav>
        <span className="ml-auto text-xs text-neutral-500">Offline · your photos stay on this computer</span>
      </header>
      {status?.banner && <Banner text={status.banner} />}
      {statusError && <Banner text={statusError} tone="error" />}
      <main className="px-8 py-6">{page}</main>
    </div>
  );
}
