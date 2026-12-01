import maplibregl, { type GeoJSONSource, type Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { City } from "./api";
import { Segmented } from "./components";
import { Icon } from "./icons";
import { num, pct } from "./format";
import { UNMET_RAMP, unmetStops } from "./demandMeta";
import { bounds, CITY_CENTER, mapCityFor, nearCity, type MapCity } from "./mapStyle";
import { CITY_NAME } from "./theme";
import { useApi } from "./useApi";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
type Props = { h3: string; searches: number; unmet: number; rate: number | null };
interface HexResp { geojson: GeoJSON.FeatureCollection<GeoJSON.Polygon, Props> }

/** Unmet-demand heat map: hexagons (H3 res 9) coloured by searches that found no scooter within 200 m. */
export default function DemandMap({ city }: { city: City }) {
  const [mapCity, setMapCity] = useState<MapCity>(mapCityFor(city, "TLV"));
  useEffect(() => setMapCity((c) => mapCityFor(city, c)), [city]);
  const hex = useApi<HexResp>("/api/demand/hex", { map_city: mapCity }, 10 * 60_000);
  const fc = hex.data?.geojson ?? EMPTY;
  const max = useMemo(() => Math.max(0, ...(hex.data?.geojson.features ?? []).map((f) => f.properties.unmet)), [hex.data]);
  const [ready, setReady] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: STYLE_URL, center: CITY_CENTER[mapCity], zoom: 12, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("hex", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "hex-fill", type: "fill", source: "hex", paint: { "fill-color": UNMET_RAMP[0], "fill-opacity": 0.7 } });
      m.addLayer({ id: "hex-line", type: "line", source: "hex", paint: { "line-color": "#ffffff", "line-width": 0.6, "line-opacity": 0.8 } });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, className: "map-pop" });
      m.on("mousemove", "hex-fill", (e) => {
        const p = e.features?.[0]?.properties as unknown as Props | undefined;
        if (!p) return;
        m.getCanvas().style.cursor = "pointer";
        popup.setLngLat(e.lngLat).setHTML(`<strong>${num(p.unmet)}</strong> of ${num(p.searches)} searches found no scooter nearby (${pct(p.rate, 0)})`).addTo(m);
      });
      m.on("mouseleave", "hex-fill", () => { m.getCanvas().style.cursor = ""; popup.remove(); });
      setReady(true);
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    const src = ready ? (m?.getSource("hex") as GeoJSONSource | undefined) : undefined;
    if (!m || !src) return;
    src.setData(fc);
    m.setPaintProperty("hex-fill", "fill-color", ["interpolate", ["linear"], ["get", "unmet"], ...unmetStops(max)] as unknown as maplibregl.ExpressionSpecification);
  }, [ready, fc, max]);

  // Fly to the city when it changes, then fit to its hexagons once they arrive (data from the previous city is filtered out).
  const framed = useRef<{ city: MapCity | null; fitted: boolean }>({ city: null, fitted: false });
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    if (framed.current.city !== mapCity) {
      framed.current = { city: mapCity, fitted: false };
      m.flyTo({ center: CITY_CENTER[mapCity], zoom: 12, duration: 700 });
    }
    if (framed.current.fitted) return;
    const b = bounds(nearCity(fc.features.flatMap((f) => (f.geometry as GeoJSON.Polygon).coordinates[0] as [number, number][]), mapCity));
    if (!b) return;
    framed.current.fitted = true;
    m.fitBounds(b, { padding: 36, maxZoom: 14, duration: 700 });
  }, [ready, mapCity, fc]);

  return (
    <div className="mapwrap">
      {city === "ALL" && (
        <div className="map-controls">
          <Segmented label="Map city" icon="pin" value={mapCity} onChange={setMapCity}
            options={(["TLV", "BER", "LIS"] as MapCity[]).map((c) => ({ value: c, label: CITY_NAME[c] }))} />
        </div>
      )}
      <div className="map demand-map" ref={el} role="region" aria-label={`Unmet demand map of ${CITY_NAME[mapCity]}`} />
      <div className="map-legend">
        <div>
          <span className="lg-title dleg-title"><Icon name="search" size={14} />Searches with no scooter within 200 m · <Icon name="clock" size={13} />last hour</span>
          <div className="ramp" style={{ background: `linear-gradient(90deg, ${UNMET_RAMP.join(",")})` }} />
          <div className="ramp-labels"><span>fewer</span><span>{num(max)} per area</span></div>
        </div>
        <span className="muted small dleg-title"><Icon name="hexagon" size={13} />{hex.data ? `${num(fc.features.length)} areas with searches` : "…"}</span>
      </div>
    </div>
  );
}
