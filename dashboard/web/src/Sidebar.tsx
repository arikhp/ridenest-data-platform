import { useEffect, useState } from "react";
import { LogoMark, Wordmark } from "./Logo";

// Inline 24px line icons (stroke = currentColor), so no icon library is needed.
const I = {
  overview: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  live: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  map: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  revenue: <><path d="M3 20h18" /><path d="M4 16l5-5 4 3 7-8" /><path d="M15 6h5v5" /></>,
  fleet: <><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><path d="M6 17l4-9h4M14 8l4 9M10 8l3 9" /></>,
  riders: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></>,
  tag: <><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" /><circle cx="7.5" cy="7.5" r="1.5" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16.5 9.5" /></>,
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
};
export function Icon({ name, size = 22 }: { name: keyof typeof I; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {I[name]}
    </svg>
  );
}

export const SECTIONS = [
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "live", label: "Right now", icon: "live" },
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
      { rootMargin: "-80px 0px -55% 0px" },
    );
    els.forEach((e) => obs.observe(e));
    return () => obs.disconnect();
  });
  return active;
}

export default function Sidebar({ theme, onTheme, user }: { theme: "light" | "dark"; onTheme: () => void; user: string }) {
  const active = useActiveSection();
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
      <div className="side-foot">
        <button className="side-btn" onClick={onTheme} aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}>
          <Icon name={theme === "light" ? "moon" : "sun"} /><span>{theme === "light" ? "Dark theme" : "Light theme"}</span>
        </button>
        <div className="side-user" title={user}><i>{initials}</i><span>{user}</span></div>
      </div>
    </aside>
  );
}
