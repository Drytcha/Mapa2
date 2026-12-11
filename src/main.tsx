import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app/globals.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { warmUpStorage } from "./lib/core/storage";
import { ensureGtfsSeeded } from "./lib/engine/gtfsStore";

warmUpStorage();
void ensureGtfsSeeded();

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ErrorBoundary scope="app">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    void navigator.serviceWorker.register(swUrl).catch(() => undefined);
  });
}
