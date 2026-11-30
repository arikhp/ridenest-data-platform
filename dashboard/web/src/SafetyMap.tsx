import maplibregl, { type GeoJSONSource, type Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AlertType } from "./api";
import { num } from "./format";
import { CITY_CENTER } from "./mapStyle";
import { ALERT_META, ALERT_ORDER, TAYELET_LINE, VEHICLE_COLOR, VEHICLE_LABEL } from "./safetyMeta";
import { useApi } from "./useApi";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
type Props = { id: string; status: string; locked: boolean; battery: number; speed: number; alert: AlertType | null };
interface PositionsResp { geojson: GeoJSON.FeatureCollection<GeoJSON.Point, Props> }

/** Every Tel Aviv scooter at the newest minute of the 1 Hz stream; alerted scooters get a coloured ring. */
export default function SafetyMap() {
  const pos = useApi<PositionsResp>("/api/safety/positions", {}, 5 * 60_000);
  const fc = pos.data?.geojson ?? EMPTY;
  const [ready, setReady] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: STYLE_URL, center: CITY_CENTER.TLV, zoom: 12.2, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("tayelet", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: TAYELET_LINE } } });
      m.addSource("pos", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "tayelet", type: "line", source: "tayelet", paint: { "line-color": ALERT_META.tayelet_speed.color, "line-width": 5, "line-opacity": 0.35 } });
      m.addLayer({
        id: "ring", type: "circle", source: "pos", filter: ["in", ["get", "alert"], ["literal", ALERT_ORDER]],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 6, 14, 11],
          "circle-color": "rgba(0,0,0,0)", "circle-stroke-width": 2.4,
          "circle-stroke-color": ["match", ["get", "alert"], ...ALERT_ORDER.flatMap((t) => [t, ALERT_META[t].color]), "#000"] as unknown as maplibregl.ExpressionSpecification,
        },
      });
      m.addLayer({
        id: "dot", type: "circle", source: "pos",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 1.6, 13, 3, 16, 6],
          "circle-color": ["match", ["get", "status"], "parked", VEHICLE_COLOR.parked, "riding", VEHICLE_COLOR.riding, "fallen", VEHICLE_COLOR.fallen, "#64748b"],
          "circle-opacity": ["case", ["==", ["get", "status"], "parked"], 0.55, 0.95],
        },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, className: "map-pop" });
      for (const layer of ["dot", "ring"]) {
        m.on("mousemove", layer, (e) => {
          const p = e.features?.[0]?.properties as unknown as Props | undefined;
          if (!p) return;
          m.getCanvas().style.cursor = "pointer";
          const alert = p.alert && p.alert !== ("null" as unknown) ? `<br/><b style="color:${ALERT_META[p.alert].color}">${ALERT_META[p.alert].label}</b>` : "";
          popup.setLngLat(e.lngLat).setHTML(`<strong>${p.id}</strong> · ${VEHICLE_LABEL[p.status] ?? p.status}${String(p.locked) === "true" ? " · locked" : ""}<br/>battery ${Math.round(p.battery)}% · ${p.speed} km/h${alert}`).addTo(m);
        });
        m.on("mouseleave", layer, () => { m.getCanvas().style.cursor = ""; popup.remove(); });
      }
      setReady(true);
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const src = ready ? (map.current?.getSource("pos") as GeoJSONSource | undefined) : undefined;
    src?.setData(fc); // the source only exists once the style has loaded
  }, [ready, fc]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of fc.features) { const st = f.properties?.status ?? "unknown"; c[st] = (c[st] ?? 0) + 1; }
    return c;
  }, [fc]);

  return (
    <div className="mapwrap">
      <div className="map safety-map" ref={el} role="region" aria-label="Map of Tel Aviv scooters and alerts" />
      <div className="map-legend">
        <div className="dots">
          {Object.keys(VEHICLE_COLOR).map((s) => <span key={s}><i style={{ background: VEHICLE_COLOR[s] }} />{VEHICLE_LABEL[s]} {num(counts[s] ?? 0)}</span>)}
        </div>
        <div className="dots">
          {ALERT_ORDER.map((t) => <span key={t}><i className="ring" style={{ borderColor: ALERT_META[t].color }} />{ALERT_META[t].label}</span>)}
          <span><i className="line" style={{ background: ALERT_META.tayelet_speed.color }} />Tayelet 15 km/h zone</span>
        </div>
      </div>
    </div>
  );
}
