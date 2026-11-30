import maplibregl, { type GeoJSONSource, type Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { City } from "./api";
import { Segmented } from "./components";
import { dayLong, num } from "./format";
import { bounds, CITY_CENTER, DEMAND_RAMP, demandStops, mapCityFor, nearCity, type MapCity, type Metric, STATUS_COLOR, STATUS_LABEL } from "./mapStyle";
import { Icon } from "./icons";
import { CITY_NAME } from "./theme";
import { useApi } from "./useApi";

// Free vector tiles, no API key or account (https://openfreemap.org).
const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

interface DemandResp { geojson: GeoJSON.FeatureCollection<GeoJSON.Polygon, { h3: string; starts: number; ends: number }>; min_trips: number }
interface VehiclesResp { geojson: GeoJSON.FeatureCollection<GeoJSON.Point, { id: string; type: string; status: string; battery: number; at: string }> }

export default function MapView({ city, start, end }: { city: City; start: string; end: string }) {
  const [mapCity, setMapCity] = useState<MapCity>(mapCityFor(city, "TLV"));
  const [showDemand, setShowDemand] = useState(true);
  const [showVehicles, setShowVehicles] = useState(true);
  const [metric, setMetric] = useState<Metric>("starts");
  const [ready, setReady] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);

  useEffect(() => setMapCity((c) => mapCityFor(city, c)), [city]);

  const demand = useApi<DemandResp>("/api/map/demand", { map_city: mapCity, start, end });
  const vehicles = useApi<VehiclesResp>("/api/map/vehicles", { map_city: mapCity }, 10 * 60_000);
  const demandFc = demand.data?.geojson ?? EMPTY;
  const vehicleFc = vehicles.data?.geojson ?? EMPTY;
  const maxDemand = useMemo(() => Math.max(0, ...(demand.data?.geojson.features ?? []).map((f) => f.properties[metric])), [demand.data, metric]);

  // Create the map once.
  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: STYLE_URL, center: CITY_CENTER[mapCity], zoom: 12, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("demand", { type: "geojson", data: EMPTY });
      m.addSource("vehicles", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "demand-fill", type: "fill", source: "demand", paint: { "fill-color": DEMAND_RAMP[0], "fill-opacity": 0.62 } });
      m.addLayer({ id: "demand-line", type: "line", source: "demand", paint: { "line-color": "#ffffff", "line-width": 0.6, "line-opacity": 0.7 } });
      m.addLayer({
        id: "vehicles", type: "circle", source: "vehicles",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 2.2, 13, 4, 16, 7],
          "circle-color": ["match", ["get", "status"],
            "available", STATUS_COLOR.available, "in_ride", STATUS_COLOR.in_ride,
            "low_battery", STATUS_COLOR.low_battery, "maintenance", STATUS_COLOR.maintenance, "#8d99ae"],
          "circle-stroke-color": "#ffffff", "circle-stroke-width": 0.8,
        },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, className: "map-pop" });
      const show = (html: string, lngLat: maplibregl.LngLat) => popup.setLngLat(lngLat).setHTML(html).addTo(m);
      m.on("mousemove", "vehicles", (e) => {
        const p = e.features?.[0]?.properties as VehiclesResp["geojson"]["features"][0]["properties"] | undefined;
        if (!p) return;
        m.getCanvas().style.cursor = "pointer";
        show(`<strong>${p.id}</strong> · ${p.type}<br/>${STATUS_LABEL[p.status] ?? p.status} · battery ${p.battery}%`, e.lngLat);
      });
      m.on("mousemove", "demand-fill", (e) => {
        if (m.queryRenderedFeatures(e.point, { layers: ["vehicles"] }).length) return;
        const p = e.features?.[0]?.properties as { starts: number; ends: number } | undefined;
        if (!p) return;
        show(`<strong>${num(p.starts)}</strong> trip starts · <strong>${num(p.ends)}</strong> ends`, e.lngLat);
      });
      for (const layer of ["vehicles", "demand-fill"]) m.on("mouseleave", layer, () => { m.getCanvas().style.cursor = ""; popup.remove(); });
      setReady(true);
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Data, colours and visibility.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource("demand") as GeoJSONSource).setData(demandFc);
    (m.getSource("vehicles") as GeoJSONSource).setData(vehicleFc);
    m.setPaintProperty("demand-fill", "fill-color", ["interpolate", ["linear"], ["get", metric], ...demandStops(maxDemand)]);
    m.setLayoutProperty("demand-fill", "visibility", showDemand ? "visible" : "none");
    m.setLayoutProperty("demand-line", "visibility", showDemand ? "visible" : "none");
    m.setLayoutProperty("vehicles", "visibility", showVehicles ? "visible" : "none");
  }, [ready, demandFc, vehicleFc, metric, maxDemand, showDemand, showVehicles]);

  // Frame the city whenever it changes: fly to its centre at once, then fit to its data when that arrives.
  // Data from the previous city stays on screen until the new response lands, so it is filtered out by distance.
  const framed = useRef<{ city: MapCity | null; fitted: boolean }>({ city: null, fitted: false });
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    if (framed.current.city !== mapCity) {
      framed.current = { city: mapCity, fitted: false };
      m.flyTo({ center: CITY_CENTER[mapCity], zoom: 12, duration: 700 });
    }
    if (framed.current.fitted) return;
    const coords = nearCity([
      ...demandFc.features.flatMap((f) => (f.geometry as GeoJSON.Polygon).coordinates[0] as [number, number][]),
      ...vehicleFc.features.map((f) => (f.geometry as GeoJSON.Point).coordinates as [number, number]),
    ], mapCity);
    const b = bounds(coords);
    if (!b) return;
    framed.current.fitted = true;
    m.fitBounds(b, { padding: 36, maxZoom: 14, duration: 700 });
  }, [ready, mapCity, demandFc, vehicleFc]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of vehicleFc.features) c[(f.properties as { status: string }).status] = (c[(f.properties as { status: string }).status] ?? 0) + 1;
    return c;
  }, [vehicleFc]);

  return (
    <div className="mapwrap">
      <div className="map-controls">
        {city === "ALL" && (
          <Segmented label="Map city" icon="pin" value={mapCity} onChange={setMapCity}
            options={(["TLV", "BER", "LIS"] as MapCity[]).map((c) => ({ value: c, label: CITY_NAME[c] }))} />
        )}
        <label className="toggle"><input type="checkbox" checked={showDemand} onChange={(e) => setShowDemand(e.target.checked)} />
          <Icon name="layers" size={16} /><span>Trip demand</span><em>{demand.data ? `${num(demand.data.geojson.features.length)} areas` : "…"}</em></label>
        <label className="toggle"><input type="checkbox" checked={showVehicles} onChange={(e) => setShowVehicles(e.target.checked)} />
          <Icon name="scooter" size={16} /><span>Live vehicles</span><em>{vehicles.data ? num(vehicleFc.features.length) : "…"}</em></label>
        {showDemand && <Segmented label="Demand metric" icon="route" value={metric} onChange={setMetric}
          options={[{ value: "starts", label: "Trip starts" }, { value: "ends", label: "Trip ends" }]} />}
      </div>
      <div className="map" ref={el} role="region" aria-label={`Map of ${CITY_NAME[mapCity]}`} />
      <div className="map-legend">
        {showDemand && (
          <div>
            <span className="lg-title">Trip {metric} · {dayLong(start)} – {dayLong(end)}</span>
            <div className="ramp" style={{ background: `linear-gradient(90deg, ${DEMAND_RAMP.join(",")})` }} />
            <div className="ramp-labels"><span>fewer</span><span>{num(maxDemand)} per area</span></div>
          </div>
        )}
        {showVehicles && (
          <div className="dots">
            {Object.keys(STATUS_COLOR).map((s) => (
              <span key={s}><i style={{ background: STATUS_COLOR[s] }} />{STATUS_LABEL[s]} {num(counts[s] ?? 0)}</span>
            ))}
          </div>
        )}
        {showDemand && demand.data && <span className="muted small">Areas with fewer than {demand.data.min_trips} trips are hidden.</span>}
      </div>
    </div>
  );
}
