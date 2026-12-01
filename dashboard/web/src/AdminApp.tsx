import type { Me } from "./api";
import Admin from "./Admin";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import { useApi } from "./useApi";
import { useTheme } from "./useTheme";

/** The Admin screen (#admin): same shell as the executive dashboard, none of its business queries. */
export default function AdminApp() {
  const [theme, toggleTheme] = useTheme();
  const me = useApi<Me>("/api/me", {});
  const user = me.data?.display_name ?? me.data?.name ?? "";
  return (
    <div className="shell">
      <Sidebar theme={theme} onTheme={toggleTheme} user={user} screen="admin" />
      <div className="main">
        <Topbar title="Admin" env={me.data?.env ?? ""} userName={user} />
        <div className="page"><Admin /></div>
      </div>
    </div>
  );
}
