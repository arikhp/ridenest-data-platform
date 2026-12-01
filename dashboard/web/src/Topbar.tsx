import type { Ref } from "react";
import { Icon } from "./icons";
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
        {userName && <span className="welcome-line"><Icon name="user" size={17} />Welcome, <strong>{firstName(userName) || userName}</strong></span>}
        <span className="divider" aria-hidden />
        <span className="today"><Icon name="calendar" size={17} />{today}</span>
      </div>
    </header>
  );
}
