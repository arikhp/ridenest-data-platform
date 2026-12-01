import { useMemo, useState } from "react";
import type { AdminData, AdminObject } from "./api";
import { KIND, LAYER, limit, matches, STATUS, type KindFilter, type StatusFilter } from "./adminMeta";
import { Card, Segmented, State } from "./components";
import { ago } from "./format";
import { Icon, type IconName } from "./icons";
import { useApi } from "./useApi";

// Metadata changes every few minutes at most; the API caches it for 5.
const POLL_MS = 5 * 60_000;
const KINDS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "pipe", label: "Pipes" }, { value: "table", label: "Tables" },
  { value: "dynamic_table", label: "Dynamic tables" }, { value: "view", label: "Views" },
];
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const stamp = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

type Tile = { key: StatusFilter; icon: IconName; label: string; value: (d: AdminData) => number; tip: string };
// Tooltips: one short plain-words sentence each.
const TILES: Tile[] = [
  { key: "all", icon: "layers", label: "All objects", value: (d) => d.summary.total, tip: "Every pipe, table, dynamic table and view we have in Snowflake." },
  { key: "ok", icon: "check", label: "On time", value: (d) => d.summary.ok, tip: "Refreshed recently enough for how often it is supposed to update." },
  { key: "late", icon: "alert", label: "Late", value: (d) => d.summary.late, tip: "Missed its refresh, or its last refresh failed. Worth a look." },
  { key: "idle", icon: "clock", label: "Not scheduled", value: (d) => d.summary.on_demand + d.summary.untracked, tip: "Only refreshed when we load it by hand in this environment, or has no clock to check." },
];

export default function Admin() {
  const d = useApi<AdminData>("/api/admin/objects", {}, POLL_MS);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [q, setQ] = useState("");
  const rows = useMemo(() => (d.data?.objects ?? []).filter((o) => matches(o, status, kind, q)), [d.data, status, kind, q]);
  const layers = (Object.keys(LAYER) as AdminObject["layer"][]).map((l) => ({ l, items: rows.filter((o) => o.layer === l) })).filter((g) => g.items.length);
  const env = d.data?.env ?? "";

  return (
    <>
      <Card
        id="admin"
        title="Data health"
        icon="shield"
        subtitle={`Every Snowflake pipe, table, dynamic table and view${env ? ` in ${env}` : ""}, and when it last refreshed`}
        right={d.data && <span className="badge ok" title="Checked automatically every 5 minutes"><i /><Icon name="refresh" size={15} />Checked {clock(d.data.checked_at)}</span>}
      >
        <State loading={d.loading} error={d.error} empty={!d.data} height={120}>
          {d.data && (
            <>
              <div className="admin-tiles" role="group" aria-label="Filter by status">
                {TILES.map((t) => (
                  <button key={t.key} type="button" className={`atile atile-${t.key} ${status === t.key ? "on" : ""}`} aria-pressed={status === t.key} onClick={() => setStatus(status === t.key && t.key !== "all" ? "all" : t.key)}>
                    <span className="atile-top"><span className="atile-icon" aria-hidden><Icon name={t.icon} size={16} /></span><span className="atile-label">{t.label}</span></span>
                    <span className="atile-value">{t.value(d.data!)}</span>
                    <span className="atile-tip">{t.tip}</span>
                  </button>
                ))}
              </div>
              {d.data.warnings.length > 0 && (
                <p className="admin-warn"><Icon name="info" size={16} />{d.data.warnings.join(" ")} Those objects are missing from the list.</p>
              )}
              <div className="admin-tools">
                <Segmented label="Type" icon="layers" value={kind} options={KINDS} onChange={setKind} />
                <label className="admin-search">
                  <Icon name="search" size={16} />
                  <input type="search" placeholder="Find a table, view or pipe" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an object by name" />
                </label>
              </div>
            </>
          )}
        </State>
      </Card>

      {d.data && layers.length === 0 && <Card title="Nothing matches" icon="search"><p className="muted">No object matches these filters.</p></Card>}

      {layers.map(({ l, items }) => {
        const late = items.filter((o) => o.status === "late").length;
        const ok = items.filter((o) => o.status === "ok").length;
        const [tone, text] = late ? ["stale", `${late} late`] : ok === items.length ? ["ok", "All on time"] : ["idle", `${ok} on time · ${items.length - ok} not scheduled`];
        return (
          <Card key={l} title={LAYER[l].title} icon={LAYER[l].icon} subtitle={LAYER[l].blurb}
            right={<span className={`badge ${tone}`}><i />{text} · {items.length}</span>}>
            <div className="admin-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th><Icon name="check" size={14} /> Status</th>
                    <th><Icon name="database" size={14} /> Object</th>
                    <th><Icon name="clock" size={14} /> Last refresh</th>
                    <th><Icon name="repeat" size={14} /> Refreshes</th>
                    <th><Icon name="alert" size={14} /> Late after</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((o) => <Row key={`${o.schema}.${o.name}`} o={o} />)}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </>
  );
}

function Row({ o }: { o: AdminObject }) {
  const s = STATUS[o.status];
  return (
    <tr className={`arow arow-${s.tone}`}>
      <td><span className={`apill apill-${s.tone}`}><i />{s.label}</span></td>
      <td className="aobj">
        <span className="aobj-icon" aria-hidden><Icon name={KIND[o.kind].icon} size={16} /></span>
        <span className="aobj-text">
          <strong>{o.name}</strong>
          <span className="muted">{KIND[o.kind].label}{o.sources?.length ? ` · reads ${o.sources.join(", ")}` : ""}</span>
        </span>
        <span className="tip">
          <button type="button" className="tip-btn" aria-label={`About ${o.name}`}><Icon name="info" size={15} /></button>
          <span className="tip-box" role="tooltip">
            <strong><Icon name={KIND[o.kind].icon} size={15} />{o.name}</strong>
            {o.about}
            <em><Icon name={o.status === "late" ? "alert" : "check"} size={13} />{o.note}</em>
          </span>
        </span>
      </td>
      <td title={o.refreshed_at ? stamp(o.refreshed_at) : undefined}>
        {o.refreshed_at ? <>{ago(o.age_minutes)}<span className="muted"> · {stamp(o.refreshed_at)}</span></> : <span className="muted">never</span>}
      </td>
      <td>{o.expected}</td>
      <td>{limit(o.max_age_minutes)}</td>
    </tr>
  );
}
