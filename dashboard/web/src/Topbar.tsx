import { useEffect, useState, type Ref } from "react";
import { Icon } from "./icons";
import { refreshAll, useBusy } from "./useApi";
import { LogoMark } from "./Logo";
import { firstName } from "./Welcome";

export default function Topbar({ title, env, userName, barRef }: { title: string; env: string; userName: string; barRef?: Ref<HTMLElement> }) {
  const today = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date());
  return (
    <header className="topbar" ref={barRef}>
      <div className="topbar-title">
        <span className="topbar-logo"><LogoMark size={32} /></span>
        <h1>{title}</h1>
        {env && env !== "prod" && <span className={`env env-${env}`}>{env}</span>}
      </div>
      <div className="topbar-right">
        <RefreshButton />
        <span className="divider" aria-hidden />
        {userName && <span className="welcome-line"><Icon name="user" size={17} />Welcome, <strong>{firstName(userName) || userName}</strong></span>}
        <span className="divider" aria-hidden />
        <span className="today"><Icon name="calendar" size={17} />{today}</span>
      </div>
    </header>
  );
}

/** Reloads every number on the screen now, instead of waiting for the next automatic update. */
function RefreshButton() {
  const busy = useBusy();
  const [doneAt, setDoneAt] = useState(() => new Date());
  useEffect(() => { if (!busy) setDoneAt(new Date()); }, [busy]);
  const at = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(doneAt);
  return (
    <button type="button" className={`refresh-btn ${busy ? "is-busy" : ""}`} onClick={refreshAll} disabled={busy}
      title={busy ? "Getting the latest numbers from Snowflake…" : `Get the latest numbers now. Last updated ${at}.`}>
      <Icon name="refresh" size={16} />
      <span>{busy ? "Refreshing…" : "Refresh"}</span>
      {!busy && <span className="refresh-at">{at}</span>}
    </button>
  );
}
