import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

function savedTheme(): Theme {
  try { return localStorage.getItem("rn-theme") === "dark" ? "dark" : "light"; } catch { return "light"; }
}

/** Light/dark theme, remembered in this browser and shared by every screen. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("rn-theme", theme); } catch { /* private mode */ }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "light" ? "dark" : "light"))];
}
