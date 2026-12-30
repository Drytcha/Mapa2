import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Share } from "lucide-react";
import {
  getDeferredInstallPrompt,
  promptAppInstall,
  subscribeInstallPrompt,
} from "@/app/installPrompt";

/** Czy aplikacja działa już jako zainstalowana (standalone / ekran główny)? */
function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  if (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches
  )
    return true;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

/** iPhone/iPad — w tym iPadOS, który zgłasza się jako Macintosh z dotykiem. */
function detectIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) return true;
  return /macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
}

/**
 * Sekcja „Aplikacja na telefonie" w Ustawieniach: instalacja Mapa2 na
 * ekranie głównym. Na Androidzie/Chrome pokazuje przycisk natywnego
 * dialogu instalacji (`beforeinstallprompt`, przechwytywany w
 * `src/app/installPrompt.ts`), na iPhonie instrukcję Safari (Udostępnij →
 * „Dodaj do ekranu początkowego" — iOS nie ma automatycznego promptu).
 * Gdy aplikacja działa już w trybie standalone, sekcja znika.
 */
export default function InstallAppHint() {
  const [installed, setInstalled] = useState(detectStandalone);
  const deferredPrompt = useSyncExternalStore(
    subscribeInstallPrompt,
    getDeferredInstallPrompt,
    () => null,
  );

  useEffect(() => {
    const onInstalled = () => setInstalled(true);
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, []);

  if (installed) return null;

  const ios = detectIos();

  return (
    <section
      aria-label="Instalacja aplikacji na telefonie"
      className="flex flex-col gap-1 border-b border-line/45 pb-3.5"
    >
      <h3 className="px-1 text-md font-extrabold text-ink">Aplikacja na telefonie</h3>
      <div className="rounded-[10px] px-2.5 py-2.5">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-soft text-brand-ink">
            <Download className="h-4.5 w-4.5" strokeWidth={2} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="block text-md font-bold text-ink">Zainstaluj Mapa2</span>
            <span className="mt-0.5 block text-sm2 text-mute">
              Ikona na ekranie głównym, pełny ekran i szybsze uruchamianie — także bez sieci.
            </span>
          </div>
        </div>
        {deferredPrompt ? (
          <button
            type="button"
            data-testid="install-app-button"
            onClick={() => void promptAppInstall()}
            className="mt-2.5 flex ctl-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-surface px-2 py-1.5 text-body font-bold leading-tight text-brand-ink shadow-xs"
          >
            Zainstaluj aplikację
          </button>
        ) : ios ? (
          <p className="mt-2 text-sm2 leading-relaxed text-mute">
            Na iPhonie stuknij{" "}
            <Share className="inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />{" "}
            <strong className="text-ink-soft">Udostępnij</strong> na pasku Safari, a potem{" "}
            <strong className="text-ink-soft">„Dodaj do ekranu początkowego”</strong>.
          </p>
        ) : (
          <p className="mt-2 text-sm2 leading-relaxed text-mute">
            W menu przeglądarki na telefonie wybierz „Zainstaluj aplikację” albo „Dodaj do ekranu
            głównego”.
          </p>
        )}
      </div>
    </section>
  );
}
