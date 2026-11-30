import { useEffect, useState } from "react";
import { LogoMark, Wordmark } from "./Logo";

const SEEN_KEY = "rn-welcome-seen";
const HOLD_MS = 1600; // shown at least this long
const MAX_MS = 4000; // never blocks longer than this, even if data is slow
const FADE_MS = 700;

export function firstName(name: string | null | undefined): string {
  if (!name) return "";
  const base = name.includes("@") ? name.split("@")[0].split(/[._-]/)[0] : name.trim().split(/\s+/)[0];
  return base ? base[0].toUpperCase() + base.slice(1) : "";
}

export function greeting(hour: number): string {
  return hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function seen(): boolean {
  try { return sessionStorage.getItem(SEEN_KEY) === "1"; } catch { return false; }
}
function markSeen() {
  try { sessionStorage.setItem(SEEN_KEY, "1"); } catch { /* private mode: show again next time */ }
}

/** Full-screen welcome after sign-in; fades out once the first data is in (once per browser session). */
export default function Welcome({ name, ready, asOf }: { name: string | null | undefined; ready: boolean; asOf?: string }) {
  const [phase, setPhase] = useState<"in" | "out" | "gone">(() => (seen() ? "gone" : "in"));
  const [minElapsed, setMinElapsed] = useState(false);

  useEffect(() => {
    if (phase !== "in") return;
    const a = window.setTimeout(() => setMinElapsed(true), HOLD_MS);
    const b = window.setTimeout(() => setPhase("out"), MAX_MS);
    return () => { window.clearTimeout(a); window.clearTimeout(b); };
  }, [phase]);

  useEffect(() => { if (phase === "in" && minElapsed && ready) setPhase("out"); }, [phase, minElapsed, ready]);

  useEffect(() => {
    if (phase !== "out") return;
    markSeen();
    const t = window.setTimeout(() => setPhase("gone"), FADE_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (phase === "gone") return null;
  const who = firstName(name);
  return (
    <div className={`welcome ${phase === "out" ? "out" : ""}`} role="status" aria-live="polite" onClick={() => setPhase("out")}>
      <div className="welcome-inner">
        <LogoMark size={88} />
        <Wordmark />
        <h2 className="welcome-hello">{greeting(new Date().getHours())}{who ? `, ${who}` : ""}</h2>
        <p className="welcome-sub">{asOf ? `Executive overview · data through ${asOf}` : "Loading the latest numbers…"}</p>
        <div className="welcome-bar"><span /></div>
      </div>
    </div>
  );
}
