import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AdminData, AdminHistory, AdminObject, ObjectHistory } from "./api";
import LoadStrip from "./LoadStrip";
import { dur, live, nextRefresh, nightly, useNow } from "./clock";
import { bottomLine, freshness, KIND, LAYER, limit, matches, scheduleIcon, STATUS, type KindFilter, type StatusFilter } from "./adminMeta";
import { Card, Segmented, State } from "./components";
import FlowDiagram from "./FlowDiagram";
import { ago, num } from "./format";
import { Icon, type IconName } from "./icons";
import { useApi } from "./useApi";
import type { NightlyData, SpendData, VolumeData } from "./api";
import { NightlyPanel, SpendPanel, VolumePanel, nightlyIssue, spendIssues, volumeIssues } from "./Insights";

// Each check wakes the env's BI warehouse (preprod's budget is 3 credits a month), so: objects every 15 min,
// history every 30 min, nothing once the page has been untouched for 20 min. The clocks keep ticking in between.
const POLL_MS = 15 * 60_000;
const HISTORY_POLL_MS = 30 * 60_000;
const IDLE_MS = 20 * 60_000;
type Tab = "health" | "flow" | "volume" | "nightly" | "spend";
const INSIGHTS_POLL_MS = 30 * 60_000;
const KINDS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "pipe", label: "Pipes" }, { value: "table", label: "Tables" },
  { value: "dynamic_table", label: "Dynamic tables" }, { value: "view", label: "Views" },
];
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const stamp = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

type Counts = { total: number; ok: number; late: number; idle: number };
type Tile = { key: StatusFilter; icon: IconName; label: string; value: (c: Counts) => number; tip: string };
// Tooltips: one short plain-words sentence each.
const TILES: Tile[] = [
  { key: "all", icon: "layers", label: "All objects", value: (c) => c.total, tip: "Every pipe, table, dynamic table and view we have in Snowflake." },
  { key: "ok", icon: "check", label: "On time", value: (c) => c.ok, tip: "Refreshed recently enough for how often it is supposed to update." },
  { key: "late", icon: "alert", label: "Late", value: (c) => c.late, tip: "Missed its refresh, or its last refresh failed. Worth a look." },
  { key: "idle", icon: "clock", label: "Not scheduled", value: (c) => c.idle, tip: "Only refreshed when we load it by hand in this environment, or has no clock to check." },
];

export default function Admin() {
  // `verify` > 0 asks the API for a fresh (uncached) check: done before anything is shown as late.
  const [verify, setVerify] = useState(0);
  const d = useApi<AdminData>("/api/admin/objects", verify ? { fresh: 1, n: verify } : {}, POLL_MS, IDLE_MS);
  // 24 h load / refresh history: separate call (a dozen metadata queries), cached 10 min by the API.
  const hist = useApi<AdminHistory>("/api/admin/history", {}, HISTORY_POLL_MS, IDLE_MS);
  const hk = (o: AdminObject) => hist.data?.objects[`${o.schema}.${o.name}`];
  const [status, setStatus] = useState<StatusFilter>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [q, setQ] = useState("");
  // Live clocks: ages, late/on-time and countdowns are recomputed every 30 s in the browser (no extra queries).
  const clockNow = useNow(30_000);
  // Paused: no new data for longer than one poll (page left untouched, or tab hidden). Then everything is shown as
  // of the last check instead of drifting into false "late" on the local clock.
  const pausedAt = d.data && d.at && clockNow.getTime() - d.at > POLL_MS + 90_000 ? new Date(d.at) : null;
  const now = pausedAt ?? clockNow;
  const objects = useMemo(() => liveObjects(d.data?.objects ?? [], now), [d.data, now]);
  const lastVerify = useRef(0);
  const checking = objects.some((o) => o.status === "checking");
  useEffect(() => {
    if (checking && !pausedAt && !d.loading && Date.now() - lastVerify.current > 65_000) {
      lastVerify.current = Date.now();
      setVerify((v) => v + 1);
    }
  }, [checking, pausedAt, d.loading]);
  const counts: Counts = {
    total: objects.length,
    ok: objects.filter((o) => o.status === "ok" || o.status === "checking").length,
    late: objects.filter((o) => o.status === "late").length,
    idle: objects.filter((o) => o.status === "on_demand" || o.status === "untracked").length,
  };
  const rows = useMemo(() => objects.filter((o) => matches(o, status, kind, q)), [objects, status, kind, q]);
  const layers = (Object.keys(LAYER) as AdminObject["layer"][]).map((l) => ({ l, items: rows.filter((o) => o.layer === l) })).filter((g) => g.items.length);
  const env = d.data?.env ?? "";
  const night = nightly(objects, now);
  const bl = d.data ? bottomLine(objects, env) : null;
  const utc = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(now);
  const local = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(now);

  // Layers: collapsed to one line each; a layer with something late opens on its own, and filtering opens what matches.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const filtering = status !== "all" || kind !== "all" || q.trim() !== "";
  const isOpen = (l: string, late: number) => opened[l] ?? (filtering || late > 0);
  const [tab, setTab] = useState<Tab>("health");
  // Insights: volume shares its cached load history with the strips; spend is a free SHOW; nightly comes from GitHub.
  const vol = useApi<VolumeData>("/api/admin/volume", {}, INSIGHTS_POLL_MS, IDLE_MS);
  const nights = useApi<NightlyData>("/api/admin/nightly", {}, INSIGHTS_POLL_MS, IDLE_MS);
  const spent = useApi<SpendData>("/api/admin/spend", {}, INSIGHTS_POLL_MS, IDLE_MS);
  const flag = (n: number) => (n ? <span className="tab-flag">{n}</span> : null);
  const TABS: { value: Tab; label: ReactNode }[] = [
    { value: "health", label: <><Icon name="shield" size={14} />Health</> },
    { value: "flow", label: <><Icon name="route" size={14} />Data flow</> },
    { value: "volume", label: <><Icon name="rows" size={14} />Volume{flag(volumeIssues(vol.data))}</> },
    { value: "nightly", label: <><Icon name="moon" size={14} />Nightly runs{flag(nightlyIssue(nights.data))}</> },
    { value: "spend", label: <><Icon name="snowflake" size={14} />Spend{flag(spendIssues(spent.data))}</> },
  ];
  const goToLayer = (l: AdminObject["layer"]) => {
    setTab("health");
    setOpened((o) => ({ ...o, [l]: true }));
    window.setTimeout(() => document.getElementById(`layer-${l}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  return (
    <>
      <Card
        id="admin"
        title="Data health"
        icon="shield"
        busy={d.loading && !!d.data}
        subtitle={`Every Snowflake pipe, table, dynamic table and view${env ? ` in ${env}` : ""}, and when it last refreshed`}
        right={d.data && (
          <span className="admin-clocks">
            <span className="badge live-clock" title="Your time, and UTC (what Snowflake and the pipelines run on)"><Icon name="clock" size={15} />{local} · <span className="muted">{utc} UTC</span></span>
            <span className="badge ok" title={`Last checked ${clock(d.data.checked_at)}. Snowflake is checked again every 15 minutes while you use the page; the clocks tick in between.`}><i /><Icon name="refresh" size={15} />Checked {dur((now.getTime() - new Date(d.data.checked_at).getTime()) / 60_000)} ago</span>
          </span>
        )}
      >
        <State loading={d.loading} error={d.error} empty={!d.data} height={120}>
          {d.data && (
            <>
              {pausedAt && (
                <p className="admin-paused" role="status">
                  <Icon name="pause" size={16} />
                  <span><strong>Paused at {clock(pausedAt.toISOString())}.</strong> Nobody has used this page for a while, so it stopped asking Snowflake (to save credits). Everything below is as of that moment. Move the mouse or click to update.</span>
                </p>
              )}
              {bl && (
                <div className={`status-strip bl-${bl.tone}`} role="status">
                  <span className="bl-icon" aria-hidden><Icon name={bl.icon} size={18} /></span>
                  <span className="ss-text">
                    <span>{bl.text}</span>
                    <span className={`bl-next next-${night.tone}`} title={night.title}><Icon name="moon" size={14} />Nightly batch: {night.text}</span>
                  </span>
                  <span className="ss-chips" role="group" aria-label="Filter by status">
                    {TILES.map((t) => (
                      <button key={t.key} type="button" title={t.tip} className={`schip schip-${t.key} ${t.key === "late" && counts.late ? "has-late" : ""} ${status === t.key ? "on" : ""} ${d.loading ? "schip-loading" : ""}`} aria-pressed={status === t.key}
                        onClick={() => { setStatus(status === t.key && t.key !== "all" ? "all" : t.key); setTab("health"); }}>
                        <Icon name={t.icon} size={14} /><strong>{t.value(counts)}</strong>{t.label}
                      </button>
                    ))}
                  </span>
                </div>
              )}
              {d.data.warnings.length > 0 && (
                <p className="admin-warn"><Icon name="info" size={16} />{d.data.warnings.join(" ")} Those objects are missing from the list.</p>
              )}
              <div className="admin-tools">
                <Segmented label="View" value={tab} options={TABS} onChange={setTab} />
                {tab === "health" && (
                  <>
                    <Segmented label="Type" icon="layers" value={kind} options={KINDS} onChange={setKind} />
                    <label className="admin-search">
                      <Icon name="search" size={16} />
                      <input type="search" placeholder="Find a table, view or pipe" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an object by name" />
                    </label>
                  </>
                )}
              </div>
            </>
          )}
        </State>
      </Card>

      {d.data && tab === "flow" && (
        <Card title="Data flow" icon="route" busy={d.loading} subtitle="How data moves from our sources through Azure and Snowflake to this dashboard, live. Click a box to see its objects."
          right={<span className="badge ok"><i /><Icon name="refresh" size={15} />Live</span>}>
          <FlowDiagram objects={objects} nightly={night} onLayer={goToLayer} />
        </Card>
      )}

      {tab === "volume" && <VolumePanel v={vol} />}
      {tab === "nightly" && <NightlyPanel n={nights} env={env} />}
      {tab === "spend" && <SpendPanel s={spent} />}

      {d.data && tab === "health" && layers.length === 0 && <Card title="Nothing matches" icon="search"><p className="muted">No object matches these filters.</p></Card>}

      {tab === "health" && layers.map(({ l, items }) => {
        const late = items.filter((o) => o.status === "late").length;
        const ok = items.filter((o) => o.status === "ok").length;
        const [tone, text] = late ? ["stale", `${late} late`] : ok === items.length ? ["ok", "All on time"] : ["idle", `${ok} on time · ${items.length - ok} not scheduled`];
        const open = isOpen(l, late);
        return (
          <section key={l} id={`layer-${l}`} className={`card layer ${open ? "open" : ""} ${d.loading || (hist.loading && !!hist.data) ? "is-busy" : ""}`}>
            {(d.loading || (hist.loading && !!hist.data)) && <span className="busy-bar" aria-hidden />}
            <button type="button" className="layer-head" aria-expanded={open} onClick={() => setOpened((o) => ({ ...o, [l]: !open }))}>
              <span className="card-icon" aria-hidden><Icon name={LAYER[l].icon} size={20} /></span>
              <span className="card-titles"><h2>{LAYER[l].title} <span className="muted layer-count">· {items.length}</span></h2><p className="sub">{LAYER[l].blurb}</p></span>
              <span className={`badge ${tone}`}><i /><Icon name={late ? "alert" : tone === "ok" ? "check" : "pause"} size={15} />{text}</span>
              <span className="layer-chev" aria-hidden><Icon name="chevron" size={18} /></span>
            </button>
            {open && (
              <div className="card-body admin-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th><Icon name="check" size={14} /> Status</th>
                      <th><Icon name="database" size={14} /> Object</th>
                      <th><Icon name="clock" size={14} /> Last refresh</th>
                      <th><Icon name="bars" size={14} /> Last 24 h</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((o) => <Row key={`${o.schema}.${o.name}`} o={o} now={now} h={hk(o)} histLoading={hist.loading && !hist.data} />)}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

/** Live ages and statuses; a view turns late as soon as a table it reads does. */
function liveObjects(raw: AdminObject[], now: Date): AdminObject[] {
  const ticked = raw.map((o) => (o.kind === "view" ? o : live(o, now)));
  const late = new Set(ticked.filter((o) => o.status === "late").map((o) => o.name));
  const checking = new Set(ticked.filter((o) => o.status === "checking").map((o) => o.name));
  return ticked.map((o) => {
    if (o.kind !== "view") return o;
    const v = live({ ...o, max_age_minutes: null }, now);
    const bad = o.sources?.find((s) => late.has(s));
    if (bad && v.status === "ok") return { ...v, status: "late", note: `Reads ${bad}, which is late.` };
    const unsure = o.sources?.find((s) => checking.has(s));
    return unsure && v.status === "ok" ? { ...v, status: "checking", note: `Reads ${unsure}, which is being checked.` } : v;
  });
}

function Row({ o, now, h, histLoading }: { o: AdminObject; now: Date; h?: ObjectHistory; histLoading: boolean }) {
  const f = freshness(o);
  const s = STATUS[o.status];
  const next = nextRefresh(o, now);
  return (
    <tr className={`arow arow-${s.pill ?? s.tone}`}>
      <td><span className={`apill apill-${s.pill ?? s.tone}`}><Icon name={s.icon} size={14} />{s.label}</span></td>
      <td>
        <div className="aobj">
        <span className="aobj-icon" aria-hidden><Icon name={KIND[o.kind].icon} size={16} /></span>
        <span className="aobj-text">
          {o.url
            ? <a className="aobj-link" href={o.url} target="_blank" rel="noopener noreferrer" title="Open in Snowflake"><strong>{o.name}</strong><Icon name="external" size={12} /></a>
            : <strong>{o.name}</strong>}
          <span className="muted"><Icon name={scheduleIcon(o)} size={12} />{KIND[o.kind].label} · {o.expected}{o.rows != null ? ` · ${num(o.rows)} rows` : ""}</span>
        </span>
        <span className="tip">
          <button type="button" className="tip-btn" aria-label={`What ${o.name} is for`}><Icon name="info" size={15} /></button>
          <span className="tip-box atip" role="tooltip">
            <strong><Icon name={KIND[o.kind].icon} size={15} />{o.name}</strong>
            {o.purpose && <span className="atip-purpose"><Icon name="target" size={14} />{o.purpose}</span>}
            <span className="atip-line"><Icon name={scheduleIcon(o)} size={13} />{o.about}</span>
            <span className="atip-line"><Icon name="repeat" size={13} />{o.expected}{o.max_age_minutes != null ? ` · late after ${limit(o.max_age_minutes)}` : ""}</span>
            {o.sources?.length ? <span className="atip-line"><Icon name="layers" size={13} />Reads {o.sources.join(", ")}</span> : null}
            <em><Icon name={STATUS[o.status].icon} size={13} />{o.note}</em>
          </span>
        </span>
        </div>
      </td>
      <td title={o.refreshed_at ? stamp(o.refreshed_at) : undefined}>
        <span className="acell"><Icon name="clock" size={14} />
          {o.refreshed_at ? <>{ago(o.age_minutes)}<span className="muted"> · {stamp(o.refreshed_at)}</span></> : <span className="muted">never</span>}
        </span>
        {f && (
          <span className={`fbar fbar-${f.tone}`} title={`${f.pct}% of the time it may go without refreshing`}>
            <span style={{ width: `${Math.max(3, f.pct)}%` }} />
          </span>
        )}
        <span className={`acell sub-cell next-${next.tone}`} title={next.title}><Icon name={next.tone === "late" ? "alert" : next.tone === "idle" ? "pause" : "hourglass"} size={12} />Next: {next.text}</span>
      </td>
      <td className="hist-cell">
        {h ? <LoadStrip h={h} verb={o.kind === "dynamic_table" ? "refreshes" : "loads"} />
          : histLoading ? <span className="ls-loading" aria-label="Loading history" />
          : <span className="muted ls-none">{o.kind === "view" ? "live, no loads" : o.kind === "pipe" || o.layer === "BRONZE" || o.kind === "dynamic_table" ? "nothing in 24 h" : "rebuilt by dbt"}</span>}
      </td>
    </tr>
  );
}
