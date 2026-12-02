import { useEffect, useState, useSyncExternalStore } from "react";
import { get } from "./api";

/** `at`: when the data last arrived (ms since epoch). */
export interface Loadable<T> { data: T | null; error: string | null; loading: boolean; at?: number }

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

// Last time the viewer touched the page (shared by every hook): idle pages stop polling.
let lastActivity = Date.now();
const activityListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  const onActivity = () => { lastActivity = Date.now(); activityListeners.forEach((f) => f()); };
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"]) window.addEventListener(ev, onActivity, { passive: true });
}

// Refresh button: every mounted hook reloads at once, asking the API to skip its cache (?refresh=1).
const refreshListeners = new Set<() => void>();
export function refreshAll() { lastActivity = Date.now(); refreshListeners.forEach((f) => f()); }

// How many requests are in flight right now (the refresh button spins until they are all back).
let inFlight = 0;
const busyListeners = new Set<() => void>();
const setInFlight = (d: number) => { inFlight += d; busyListeners.forEach((f) => f()); };
export function useBusy(): boolean {
  return useSyncExternalStore((f) => { busyListeners.add(f); return () => { busyListeners.delete(f); }; }, () => inFlight > 0);
}

/** GET on mount and whenever params change; optional polling for live data.
 *  Polling pauses while the tab is hidden (every query wakes the Snowflake warehouse) and catches up when shown.
 *  With `idleMs`, polling also pauses once nobody has touched the page for that long, and catches up on the next touch. */
export function useApi<T>(path: string, params: Record<string, string | number | undefined>, pollMs?: number, idleMs?: number): Loadable<T> {
  const [state, setState] = useState<Loadable<T>>({ data: null, error: null, loading: true });
  const key = JSON.stringify(params);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    const load = (refresh = false) => {
      setState((s) => ({ ...s, loading: true }));
      setInFlight(1);
      get<T>(path, refresh ? { ...params, refresh: 1 } : params, ctrl.signal)
        .then((data) => setState({ data, error: null, loading: false, at: Date.now() }))
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return;
          setState((s) => ({ data: s.data, error: e instanceof Error ? e.message : String(e), loading: false }));
        })
        .finally(() => setInFlight(-1));
    };
    let lastLoad = 0;
    const idle = () => idleMs != null && Date.now() - lastActivity > idleMs;
    const tick = () => { if (!hidden() && !idle()) { lastLoad = Date.now(); load(); } };
    const onVisible = () => { if (pollMs && !hidden() && !idle() && Date.now() - lastLoad >= pollMs) tick(); };
    lastLoad = Date.now();
    load();
    const onRefresh = () => { lastLoad = Date.now(); load(true); };
    refreshListeners.add(onRefresh);
    if (pollMs) {
      timer = window.setInterval(tick, pollMs);
      document.addEventListener("visibilitychange", onVisible);
      if (idleMs != null) activityListeners.add(onVisible);
    }
    return () => {
      ctrl.abort();
      if (timer) window.clearInterval(timer);
      if (pollMs) document.removeEventListener("visibilitychange", onVisible);
      activityListeners.delete(onVisible);
      refreshListeners.delete(onRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, pollMs]);
  return state;
}
