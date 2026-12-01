import type { AdminObject } from "./api";
import { groupHealth, type GroupHealth, type Tone } from "./adminMeta";
import type { Next } from "./clock";
import { ago } from "./format";
import { Icon, type IconName } from "./icons";

/* Live architecture: three lanes (app clickstream, 10-minute APIs, nightly batch) from source to dashboard.
   Snowflake boxes take their colour from the objects they stand for; Azure boxes are judged by what reaches
   Snowflake from them (if the files keep arriving, the Function / ADF and the lake are working). */

const COL = 147; // column step (px)
const W = 128; // box width
const H = 88; // box height
const TOP = 44; // room for the Azure / Snowflake band labels
const LANE = [TOP, TOP + 112, TOP + 224]; // y of lanes A (app), B (APIs), C (batch)
const WIDTH = 10 + COL * 7 + W + 10;
const HEIGHT = LANE[2] + H + 14;
const x = (col: number) => 10 + col * COL;

type Pick = (o: AdminObject) => boolean;
interface Box {
  id: string; col: number; y: number; title: string; caption: string; icon: IconName;
  platform: "source" | "azure" | "snowflake" | "app";
  pick?: Pick; // Snowflake objects this box stands for
  judgedBy?: string; // Azure box: id of the Snowflake box that shows whether it works
  layer?: AdminObject["layer"];
}

const isRaw = (o: AdminObject) => o.layer === "BRONZE" && o.kind === "table";
const BOXES: Box[] = [
  // Lane A: app clickstream, every 30 minutes, Dynamic Tables all the way
  { id: "src-app", col: 0, y: LANE[0], title: "Rider app", caption: "taps, searches, rides", icon: "phone", platform: "source" },
  { id: "fn-app", col: 1, y: LANE[0], title: "Function", caption: "30-min windows", icon: "bolt", platform: "azure", judgedBy: "pipe-app" },
  { id: "lake-app", col: 2, y: LANE[0], title: "Data lake", caption: "raw/app_events", icon: "cloud", platform: "azure", judgedBy: "pipe-app" },
  { id: "pipe-app", col: 3, y: LANE[0], title: "Snowpipe", caption: "app events", icon: "pipe", platform: "snowflake", layer: "INGESTION", pick: (o) => o.kind === "pipe" && o.name.includes("APP_EVENTS") },
  { id: "bronze-app", col: 4, y: LANE[0], title: "Bronze", caption: "RAW_APP_EVENTS", icon: "database", platform: "snowflake", layer: "BRONZE", pick: (o) => isRaw(o) && o.name.includes("APP_EVENTS") },
  { id: "silver-dt", col: 5, y: LANE[0], title: "Silver", caption: "dynamic table", icon: "bolt", platform: "snowflake", layer: "SILVER", pick: (o) => o.layer === "SILVER" && o.kind === "dynamic_table" },
  { id: "gold-dt", col: 6, y: LANE[0], title: "Gold", caption: "dynamic tables", icon: "bolt", platform: "snowflake", layer: "GOLD", pick: (o) => o.layer === "GOLD" && o.kind === "dynamic_table" },
  // Lane B: ScootTrack + Open-Meteo every 10 minutes
  { id: "src-api", col: 0, y: LANE[1], title: "Vehicle APIs", caption: "ScootTrack, weather", icon: "scooter", platform: "source" },
  { id: "fn-api", col: 1, y: LANE[1], title: "Function", caption: "every 10 min", icon: "bolt", platform: "azure", judgedBy: "pipe-api" },
  { id: "lake-api", col: 2, y: LANE[1], title: "Data lake", caption: "raw/api_*", icon: "cloud", platform: "azure", judgedBy: "pipe-api" },
  { id: "pipe-api", col: 3, y: LANE[1], title: "Snowpipes", caption: "telemetry, weather", icon: "pipe", platform: "snowflake", layer: "INGESTION", pick: (o) => o.kind === "pipe" && o.name.includes("_API_") },
  { id: "bronze-api", col: 4, y: LANE[1], title: "Bronze", caption: "RAW_API_*", icon: "database", platform: "snowflake", layer: "BRONZE", pick: (o) => isRaw(o) && o.name.startsWith("RAW_API_") },
  { id: "gold-views", col: 6, y: LANE[1], title: "Gold views", caption: "read by the app", icon: "eye", platform: "snowflake", layer: "GOLD", pick: (o) => o.layer === "GOLD" && o.kind === "view" },
  { id: "dash", col: 7, y: LANE[1], title: "Dashboard", caption: "this app", icon: "overview", platform: "app" },
  // Lane C: nightly batch at 02:30 UTC
  { id: "src-batch", col: 0, y: LANE[2], title: "Systems", caption: "trips, billing, fleet", icon: "database", platform: "source" },
  { id: "adf", col: 1, y: LANE[2], title: "Data Factory", caption: "nightly 02:30 UTC", icon: "moon", platform: "azure", judgedBy: "bronze-batch" },
  { id: "lake-batch", col: 2, y: LANE[2], title: "Data lake", caption: "raw/<source>", icon: "cloud", platform: "azure", judgedBy: "bronze-batch" },
  { id: "copy", col: 3, y: LANE[2], title: "COPY INTO", caption: "run by Data Factory", icon: "repeat", platform: "snowflake", layer: "BRONZE", pick: (o) => isRaw(o) && !o.name.startsWith("RAW_API_") && !o.name.includes("APP_EVENTS") },
  { id: "bronze-batch", col: 4, y: LANE[2], title: "Bronze", caption: "8 raw tables", icon: "database", platform: "snowflake", layer: "BRONZE", pick: (o) => isRaw(o) && !o.name.startsWith("RAW_API_") && !o.name.includes("APP_EVENTS") },
  { id: "silver-dbt", col: 5, y: (LANE[1] + LANE[2]) / 2 + 12, title: "Silver", caption: "dbt, nightly", icon: "layers", platform: "snowflake", layer: "SILVER", pick: (o) => o.layer === "SILVER" && o.kind !== "dynamic_table" },
  { id: "gold-dbt", col: 6, y: LANE[2] + 10, title: "Gold", caption: "dbt marts, nightly", icon: "trophy", platform: "snowflake", layer: "GOLD", pick: (o) => o.layer === "GOLD" && o.kind === "table" },
];

const EDGES: [string, string][] = [
  ["src-app", "fn-app"], ["fn-app", "lake-app"], ["lake-app", "pipe-app"], ["pipe-app", "bronze-app"], ["bronze-app", "silver-dt"], ["silver-dt", "gold-dt"], ["gold-dt", "gold-views"],
  ["src-api", "fn-api"], ["fn-api", "lake-api"], ["lake-api", "pipe-api"], ["pipe-api", "bronze-api"], ["bronze-api", "silver-dbt"],
  ["src-batch", "adf"], ["adf", "lake-batch"], ["lake-batch", "copy"], ["copy", "bronze-batch"], ["bronze-batch", "silver-dbt"],
  ["silver-dbt", "gold-dbt"], ["gold-dbt", "gold-views"], ["gold-views", "dash"],
];

const TONE_LABEL: Record<Tone, string> = { ok: "On time", late: "Late", idle: "Not scheduled" };

function healthOf(objects: AdminObject[]): Record<string, GroupHealth> {
  const h: Record<string, GroupHealth> = {};
  for (const b of BOXES) if (b.pick) h[b.id] = groupHealth(objects.filter(b.pick));
  for (const b of BOXES) if (b.judgedBy) h[b.id] = h[b.judgedBy]!;
  // sources: judged by their lane's first Snowflake box; the dashboard by the views it reads
  h["dash"] = { ...h["gold-views"]!, total: 0, ok: 0 };
  h["src-app"] = { ...h["pipe-app"]!, total: 0, ok: 0 };
  h["src-api"] = { ...h["pipe-api"]!, total: 0, ok: 0 };
  h["src-batch"] = { ...h["bronze-batch"]!, total: 0, ok: 0 };
  return h;
}

export default function FlowDiagram({ objects, nightly, onLayer }: { objects: AdminObject[]; nightly?: Next; onLayer: (layer: AdminObject["layer"]) => void }) {
  const health = healthOf(objects);
  const box = (id: string) => BOXES.find((b) => b.id === id)!;
  const band = (from: number, to: number) => ({ left: x(from) - 6, width: x(to) + W + 6 - (x(from) - 6) });
  const azure = band(1, 2);
  const snow = band(3, 6);
  return (
    <div className="flow-scroll">
      <div className="flow" style={{ width: WIDTH, height: HEIGHT }} role="img" aria-label="Data flow from sources through Azure and Snowflake to this dashboard, coloured by freshness">
        <div className="flow-band flow-band-azure" style={{ left: azure.left, width: azure.width }}><span><Icon name="cloud" size={14} />Azure</span></div>
        <div className="flow-band flow-band-snow" style={{ left: snow.left, width: snow.width }}><span><Icon name="snowflake" size={14} />Snowflake</span></div>
        <svg className="flow-edges" width={WIDTH} height={HEIGHT} aria-hidden>
          {EDGES.map(([a, b]) => {
            const s = box(a), t = box(b);
            const tone = health[b]?.tone ?? "idle";
            let d: string, head: string;
            if (s.col === t.col) {
              // same column (Gold -> Gold views): straight down or up between the boxes
              const cx = x(s.col) + W / 2, down = t.y > s.y;
              const y1 = down ? s.y + H : s.y, y2 = down ? t.y : t.y + H, k = down ? 1 : -1;
              d = `M${cx},${y1} L${cx},${y2 - 6 * k}`;
              head = `${cx - 4},${y2 - 7 * k} ${cx},${y2} ${cx + 4},${y2 - 7 * k}`;
            } else {
              const x1 = x(s.col) + W, y1 = s.y + H / 2, x2 = x(t.col), y2 = t.y + H / 2, mid = (x1 + x2) / 2;
              d = `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2 - 6},${y2}`;
              head = `${x2 - 7},${y2 - 4} ${x2},${y2} ${x2 - 7},${y2 + 4}`;
            }
            return (
              <g key={`${a}-${b}`} className={`edge edge-${tone}`}>
                <path d={d} />
                <path className="edge-flow" d={d} />
                <polygon points={head} />
              </g>
            );
          })}
        </svg>
        {BOXES.map((b) => {
          const h = health[b.id];
          const tone = h?.tone ?? "idle";
          const clickable = b.platform === "snowflake" && b.layer;
          const tip = b.judgedBy ? "Judged by the data that reaches Snowflake from it." : b.pick ? `${h?.ok ?? 0} of ${h?.total ?? 0} objects on time.` : "";
          const Tag = clickable ? "button" : "div";
          return (
            <Tag key={b.id} type={clickable ? "button" : undefined} onClick={clickable ? () => onLayer(b.layer!) : undefined}
              className={`fbox fbox-${b.platform} fbox-${tone}`} style={{ left: x(b.col), top: b.y, width: W, height: H }}
              title={`${b.title} · ${TONE_LABEL[tone]}${tip ? ` · ${tip}` : ""}${clickable ? " Click to see its objects." : ""}`}>
              <span className="fbox-head">
                <span className="fbox-icon" aria-hidden><Icon name={b.platform === "snowflake" ? "snowflake" : b.icon} size={15} /></span>
                <span className="fbox-title">{b.title}</span>
              </span>
              <span className="fbox-cap">{b.platform === "snowflake" && b.icon !== "database" && <Icon name={b.icon} size={12} />}{b.id === "adf" && nightly && nightly.tone !== "idle" ? nightly.text.replace("next run in", "next in") : b.caption}</span>
              <span className="fbox-foot">
                <i />
                {b.pick && h ? (h.total ? `${h.ok}/${h.total} · ${h.newestAge != null ? ago(h.newestAge) : "never"}` : "none") : TONE_LABEL[tone]}
              </span>
            </Tag>
          );
        })}
      </div>
      <div className="flow-legend">
        <span><i className="lg-ok" /><Icon name="check" size={13} />On time: data is flowing</span>
        <span><i className="lg-late" /><Icon name="alert" size={13} />Late: something upstream is stuck</span>
        <span><i className="lg-idle" /><Icon name="pause" size={13} />Not scheduled here: loads only by hand</span>
        <span><Icon name="snowflake" size={13} />Click a Snowflake box to jump to its objects</span>
      </div>
    </div>
  );
}
