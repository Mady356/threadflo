import React from "react";
import { createRoot } from "react-dom/client";
import { DesktopWorkspace } from "@/components/bridge/desktop/DesktopWorkspace";
import type { DesktopAdapter } from "@/components/bridge/desktop/adapter";
import "./renderer.css";
declare global {
  interface Window {
    threadfloBridge: DesktopAdapter;
  }
}
const adapter = window.threadfloBridge;
if (!adapter) throw Error("The secure native Bridge preload is unavailable.");
createRoot(document.getElementById("root")!).render(
  <DesktopWorkspace adapter={adapter} />,
);
