import { Component, type ErrorInfo, type ReactNode } from "react";
import { flushDiagnostics, reportDiagnostic } from "@/lib/core/diagnostics";

/** Awaria podwidoku nie może odmontować mapy ani edytowanej trasy. */
export class SidebarViewBoundary extends Component<
  { children: ReactNode; onClose: () => void; scope: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportDiagnostic(
      "error",
      `sidebar:${this.props.scope}`,
      error,
      info.componentStack ?? undefined,
    );
    flushDiagnostics();
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section
        role="alert"
        data-testid="sidebar-view-error"
        className="m-3 rounded-xl border border-line bg-surface p-4 text-ink"
      >
        <h2 className="text-body font-extrabold">Nie udało się otworzyć widoku</h2>
        <p className="mt-2 text-2sm text-ink-soft">
          Przyczyną może być przerwane połączenie lub aktualizacja aplikacji. Mapa pozostaje
          otwarta. Sprawdź połączenie i odśwież stronę; niezapisane zmiany mogą zostać utracone.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-brand px-3 py-2 text-2sm font-bold text-on-brand"
          >
            Odśwież stronę
          </button>
          <button
            type="button"
            onClick={this.props.onClose}
            className="rounded-lg border border-line bg-surface px-3 py-2 text-2sm font-bold text-ink"
          >
            Zamknij widok
          </button>
        </div>
      </section>
    );
  }
}
