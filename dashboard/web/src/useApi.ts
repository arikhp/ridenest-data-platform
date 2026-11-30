import { useEffect, useState } from "react";
import { get } from "./api";

export interface Loadable<T> { data: T | null; error: string | null; loading: boolean }

/** GET on mount and whenever params change; optional polling for live data. */
export function useApi<T>(path: string, params: Record<string, string | number | undefined>, pollMs?: number): Loadable<T> {
  const [state, setState] = useState<Loadable<T>>({ data: null, error: null, loading: true });
  const key = JSON.stringify(params);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    const load = () => {
      setState((s) => ({ ...s, loading: true }));
      get<T>(path, params, ctrl.signal)
        .then((data) => setState({ data, error: null, loading: false }))
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return;
          setState((s) => ({ data: s.data, error: e instanceof Error ? e.message : String(e), loading: false }));
        });
    };
    load();
    if (pollMs) timer = window.setInterval(load, pollMs);
    return () => { ctrl.abort(); if (timer) window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, pollMs]);
  return state;
}
