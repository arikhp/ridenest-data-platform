import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { LogoMark, Wordmark } from "./Logo";

export const SECTIONS = [
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "live", label: "Right now", icon: "live" },
  { id: "demand", label: "Demand", icon: "radar" },
  { id: "map", label: "Map", icon: "map" },
  { id: "revenue", label: "Revenue", icon: "revenue" },
  { id: "fleet", label: "Fleet", icon: "fleet" },
  { id: "riders", label: "Riders & zones", icon: "riders" },
] as const;

/** Highlights the section nearest the top of the viewport. */
function useActiveSection(): string {
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => !!e);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-150px 0px -55% 0px" }, // below the sticky top bar + filter bar
    );
    els.forEach((e) => obs.observe(e));
    return () => obs.disconnect();
  });
  return active;
}

export default function Sidebar({ theme, onTheme, user, screen = "exec" }: { theme: "light" | "dark"; onTheme: () => void; user: string; screen?: "exec" | "admin" }) {
  const section = useActiveSection();
  const active = screen === "admin" ? "admin" : section;
  const initials = user.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
  return (
    <aside className="side">
      <div className="side-brand"><LogoMark size={34} /><Wordmark /></div>
      <nav className="side-nav" aria-label="Sections">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} className={active === s.id ? "on" : ""} aria-current={active === s.id ? "true" : undefined}>
            <Icon name={s.icon} /><span>{s.label}</span>
          </a>
        ))}
      </nav>
      <nav className="side-nav side-admin" aria-label="Admin">
        <span className="side-label">Admin</span>
        <a href="#admin" className={active === "admin" ? "on" : ""} aria-current={active === "admin" ? "page" : undefined}>
          <Icon name="shield" /><span>Data health</span>
        </a>
      </nav>
      <div className="side-foot">
        <button className="side-btn" onClick={onTheme} aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}>
          <Icon name={theme === "light" ? "moon" : "sun"} /><span>{theme === "light" ? "Dark theme" : "Light theme"}</span>
        </button>
        <div className="side-user" title={user}><i>{initials}</i><span>{user}</span></div>
      </div>
    </aside>
  );
}
