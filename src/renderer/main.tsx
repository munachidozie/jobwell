import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createTauriBridge, ping } from "./bridge/tauriBridge";
import "./styles.css";

// Install the Tauri backend bridge as window.jobwell before React mounts, so
// components can call it exactly as they did under Electron's preload.
window.jobwell = createTauriBridge();

// Sanity-check the JS <-> Rust bridge at startup (visible in devtools).
void ping()
  .then((r) => console.log(`[jobwell] backend ping: ${r}`))
  .catch((e) => console.error("[jobwell] backend unreachable:", e));

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");
createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
