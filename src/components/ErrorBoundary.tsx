import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Check, ClipboardCopy, RotateCcw } from "lucide-react";
import {
  flushDiagnostics,
  readActionTrace,
  reportDiagnostic,
  readPersistedDiagnostics,
} from "@/lib/core/diagnostics";
import { copyToClipboard } from "@/lib/core/clipboard";
import { APP_NAME } from "@/config/branding";

interface Props {
  children: ReactNode;
  /** Etykieta miejsca w UI — trafia do diagnostyki, ułatwia zawężenie przyczyny. */
  scope?: string;
}

/**
 * React w buildzie produkcyjnym podaje tylko numer: „Minified React error #185”.
 * Dla zgłoszenia to bezużyteczne — poniżej tłumaczymy numery, które realnie
 * widujemy na tym ekranie, na opis przyczyny. Zwraca `null`, gdy numer jest
 * nierozpoznany (wtedy w raporcie zostaje sam kod).
 */
const REACT_ERROR_HINTS: Record<string, string> = {
  "185": "Maximum update depth exceeded — komponent w pętli setState (render → efekt → render)",
  "418": "Hydration failed — HTML z serwera nie zgadza się z pierwszym renderem Reacta",
  "310": "Rendered more hooks than during the previous render (zmienna liczba hooków)",
  "300": "Rendered fewer hooks than expected (hook warunkowy)",
  "31": "Objects are not valid as a React child — do JSX trafił obiekt",
  "130": "Element type is invalid — import komponentu jest undefined",
  "423": "Error while hydrating — błąd w trakcie hydracji",
  "422": "There was an error while hydrating this Suspense boundary",
};

function explainError(message: string): string | null {
  const reactCode = /Minified React error #(\d+)/.exec(message)?.[1];
  if (reactCode) return REACT_ERROR_HINTS[reactCode] ?? null;
  if (/Maximum update depth exceeded/i.test(message)) {
    return REACT_ERROR_HINTS["185"];
  }
  return null;
}

interface State {
  error: Error | null;
  /** Component stack z Reacta — trafia do kopiowanego raportu. */
  componentStack: string | null;
  /** Wynik ostatniej próby skopiowania raportu. */
  copyStatus: "idle" | "copied" | "failed";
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
  state: State = { error: null, componentStack: null, copyStatus: "idle" };

  static getDerivedStateFromError(error: Error): State {
    return { error, componentStack: null, copyStatus: "idle" };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null });
    reportDiagnostic("error", this.props.scope ?? "react", error, info.componentStack ?? undefined);
    // Bufor diagnostyki w pamięci ginie przy przeładowaniu — zapisujemy go
    // od razu, żeby „skopiuj błąd” i późniejsze zgłoszenie miały ten sam ślad.
    flushDiagnostics();
  }

  private reset = () => {
    this.setState({ error: null, componentStack: null, copyStatus: "idle" });
  };

  /**
   * Pełny raport do wklejenia w zgłoszeniu: co, gdzie, kiedy i co aplikacja
   * zanotowała wcześniej. Bez tego użytkownik musiał przepisywać komunikat
   * z ekranu, a `#185`/`#418` po minifikacji nic nie mówią bez kontekstu.
   */
  private buildReport = (): string => {
    const { error, componentStack } = this.state;
    if (!error) return "";
    const lines = [
      `${APP_NAME} — raport błędu`,
      `Czas: ${new Date().toISOString()}`,
      `Zakres: ${this.props.scope ?? "react"}`,
      `Adres: ${typeof window === "undefined" ? "—" : window.location.href}`,
      `Przeglądarka: ${typeof navigator === "undefined" ? "—" : navigator.userAgent}`,
      "",
      `${error.name || "Error"}: ${error.message}`,
      explainError(error.message) ? `Znaczenie: ${explainError(error.message)}` : "",
      error.stack ? `\n${error.stack}` : "",
      componentStack ? `\nComponent stack:${componentStack}` : "",
    ];

    // Ogon działań: ostatnie kliknięcia/wybory przed awarią. Bez tego raport
    // mówi tylko, że pętla jest „gdzieś w MapPlanerApp”.
    const trace = readActionTrace().slice(-12);
    if (trace.length) {
      lines.push(
        "",
        "Ostatnie działania:",
        ...trace.map(
          (entry) => `  ${new Date(entry.at).toISOString().slice(11, 19)} ${entry.action}`,
        ),
      );
    }

    const diagnostics = readPersistedDiagnostics().slice(-10);
    if (diagnostics.length) {
      lines.push(
        "",
        "Ostatnie zdarzenia diagnostyki:",
        ...diagnostics.map((entry) => {
          const when = new Date(entry.at).toISOString().slice(11, 19);
          return `  ${when} [${entry.level}] ${entry.scope}: ${entry.message}${entry.detail ? ` (${entry.detail})` : ""}`;
        }),
      );
    }
    return lines.filter((line) => line !== "").join("\n");
  };

  private copyReport = async () => {
    const ok = await copyToClipboard(this.buildReport());
    this.setState({ copyStatus: ok ? "copied" : "failed" });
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
    const { error, copyStatus } = this.state;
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
              <h1 className="text-xl2 font-semibold leading-snug">Aplikacja napotkała błąd</h1>
              <p className="mt-1 text-body leading-relaxed text-ink-soft">
                Coś poszło nie tak przy rysowaniu mapy. Twoje dane w chmurze są nietknięte — to błąd
                po stronie przeglądarki.
              </p>
            </div>
          </div>

          <div className="mt-3 overflow-hidden rounded-xl border border-line/70 bg-raised">
            <div className="flex items-center justify-between gap-2 border-b border-line/70 px-2.5 py-1">
              <span className="text-tiny font-extrabold uppercase tracking-[0.14em] text-mute">
                Błąd
              </span>
              <button
                type="button"
                onClick={() => void this.copyReport()}
                aria-label={
                  copyStatus === "copied"
                    ? "Błąd skopiowany do schowka"
                    : "Skopiuj sam opis błędu do schowka"
                }
                title={
                  copyStatus === "copied"
                    ? "Skopiowano — wklej w zgłoszeniu"
                    : "Kopiuj błąd (komunikat, stack, diagnostyka)"
                }
                data-testid="error-copy"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-tiny font-bold text-ink-soft transition-colors hover:bg-surface hover:text-brand-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                {copyStatus === "copied" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" strokeWidth={2.6} />
                    Skopiowano
                  </>
                ) : copyStatus === "failed" ? (
                  <>
                    <ClipboardCopy className="h-3 w-3" strokeWidth={2.2} />
                    Zaznacz i skopiuj
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="h-3 w-3" strokeWidth={2.2} />
                    Kopiuj błąd
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-24 overflow-auto px-3 py-2 font-mono text-sm2 leading-relaxed text-mute select-text">
              {reference}
            </pre>
            {explainError(error.message) && (
              <p className="border-t border-line/70 px-3 py-1.5 text-sm2 leading-relaxed text-ink-soft">
                {explainError(error.message)}
              </p>
            )}
          </div>

          {copyStatus === "failed" && (
            <p role="status" className="mt-2 text-sm2 leading-relaxed text-warning">
              Przeglądarka zablokowała schowek. Zaznacz komunikat powyżej i skopiuj go ręcznie
              (Ctrl/Cmd + C).
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-brand px-3 py-1.5 text-body font-semibold text-white transition hover:bg-brand-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={2.4} />
              Spróbuj ponownie
            </button>
            <button
              type="button"
              onClick={this.hardReload}
              className="rounded-[10px] border border-line bg-surface px-3 py-1.5 text-body font-semibold text-ink-soft transition hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
            >
              Wczytaj od nowa
            </button>
            <button
              type="button"
              onClick={this.clearLocalData}
              className="rounded-[10px] border border-line bg-surface px-3 py-1.5 text-body font-semibold text-ink-soft transition hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
            >
              Wyczyść dane lokalne
            </button>
          </div>

          <p className="mt-3 text-sm2 leading-relaxed text-mute">
            Jeśli błąd wraca po wyczyszczeniu danych, zgłoś go wraz z powyższym opisem — trafia on
            też do diagnostyki aplikacji.
          </p>
        </div>
      </div>
    );
  }
}
