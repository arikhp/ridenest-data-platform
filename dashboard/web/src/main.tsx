import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// Screens: "#admin" is the Admin screen; any other hash is a section of the executive dashboard.
const AdminApp = lazy(() => import("./AdminApp"));

function Root() {
  const [admin, setAdmin] = useState(() => window.location.hash === "#admin");
  useEffect(() => {
    const onHash = () => setAdmin(window.location.hash === "#admin");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return admin ? <Suspense fallback={null}><AdminApp /></Suspense> : <App />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
