import React from "react";
import ReactDOM from "react-dom/client";
// Bundled so the default font works offline, without relying on a system install.
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "@fontsource/jetbrains-mono/400-italic.css";
import App from "./App";
import { checkForUpdates } from "./lib/updater";
import { DialogProvider } from "./state/DialogProvider";
import { SettingsProvider } from "./state/SettingsProvider";
import { ToastProvider } from "./state/ToastProvider";

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: "sans-serif", color: "#eee", background: "#222" }}>
          <h2>Si è verificato un errore</h2>
          <pre style={{ whiteSpace: "pre-wrap" }}>{String(this.state.error.stack || this.state.error)}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <SettingsProvider>
        <ToastProvider>
          <DialogProvider>
            <App />
          </DialogProvider>
        </ToastProvider>
      </SettingsProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);

void checkForUpdates();
