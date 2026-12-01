import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { reportDiagnostic } from "@/lib/core/diagnostics";

interface Props {
  children: ReactNode;
  /** Etykieta miejsca w UI — trafia do diagnostyki, ułatwia zawężenie przyczyny. */
  scope?: string;
}

interface State {
  error: Error | null;
}

/**
 * Ostatnia linia obrony przed białym ekranem.
 *
 * Bez niego wyjątek w dowolnym komponencie (np. nieoczekiwany kształt danych
 * z API albo brak pola w GTFS) odmontowuje całe drzewo Reacta i użytkownik
 * zostaje z pustą stroną — bez mapy, bez przycisków i bez informacji, co się
 * stało. Tutaj dostaje komunikat, numer błędu do zgłoszenia i dwa wyjścia:
 * ponowne wczytanie aplikacji albo wyczyszczenie lokalnych danych, gdy problem
 * siedzi w zapisanej bazie (IndexedDB / localStorage).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportDiagnostic(
      "error",
      this.props.scope ?? "react",
      error,
      info.componentStack ?? undefined,
    );
  }

  private reset = () => {
    this.setState({ error: null });
  };

  private hardReload = () => {
    window.location.reload();
  };

  /**
   * Ratunek, gdy błąd wynika z uszkodzonych danych zapisanych lokalnie:
   * czyścimy tylko nasze klucze, nie cały storage domeny (użytkownik może
   * mieć tam inne aplikacje na tym samym originie — choćby na github.io).
   * Ustawienia motywu zostają, bo są nieszkodliwe i łatwe do odtworzenia.
   */
  private clearLocalData = () => {
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("mapplaner.")) localStorage.removeItem(key);
      }
      sessionStorage.clear();
    } catch {
      /* Prywatny tryb / zablokowany storage — trudno, przeładowanie wystarczy. */
    }
    this.hardReload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const reference = `${(error.name || "Error").slice(0, 24)}: ${error.message.slice(0, 80)}`;

    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-4 py-10 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-[0_18px_48px_rgba(15,23,42,0.16)]">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-warning-soft text-warning">
              <AlertTriangle className="h-4.5 w-4.5" strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <h1 className="text-[15px] font-semibold leading-snug">
                Aplikacja napotkała błąd
              </h1>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-soft">
                Coś poszło nie tak przy rysowaniu mapy. Twoje dane w chmurze są
                nietknięte — to błąd po stronie przeglądarki.
              </p>
            </div>
          </div>

          <pre className="mt-3 max-h-24 overflow-auto rounded-xl border border-line/70 bg-raised px-3 py-2 font-mono text-[11px] leading-relaxed text-mute">
            {reference}
          </pre>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-brand px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-brand-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={2.4} />
              Spróbuj ponownie
            </button>
            <button
              type="button"
              onClick={this.hardReload}
              className="rounded-[10px] border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-soft transition hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
            >
              Wczytaj od nowa
            </button>
            <button
              type="button"
              onClick={this.clearLocalData}
              className="rounded-[10px] border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-soft transition hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
            >
              Wyczyść dane lokalne
            </button>
          </div>

          <p className="mt-3 text-[11px] leading-relaxed text-mute">
            Jeśli błąd wraca po wyczyszczeniu danych, zgłoś go wraz z powyższym
            opisem — trafia on też do diagnostyki aplikacji.
          </p>
        </div>
      </div>
    );
  }
}
