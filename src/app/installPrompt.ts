/**
 * Przechwytywanie `beforeinstallprompt` (Chrome/Android/desktop): zdarzenie
 * odpala się raz, krótko po załadowaniu strony — gdyby nasłuchiwała go
 * dopiero otwarta karta ustawień, przycisk instalacji nigdy by się nie
 * pojawił. Moduł tylko przechowuje zdarzenie i powiadamia subskrybentów;
 * importowany dla efektu ubocznego w `main.tsx`.
 *
 * iOS Safari tego zdarzenia nie ma (instalacja tylko przez Udostępnij →
 * „Dodaj do ekranu początkowego"), więc tam podpowiedź w ustawieniach
 * pokazuje instrukcję zamiast przycisku.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notify();
  });
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Wyświetla natywny dialog instalacji; zwraca `true` po akceptacji. */
export async function promptAppInstall(): Promise<boolean> {
  const prompt = deferredPrompt;
  if (!prompt) return false;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") {
      deferredPrompt = null;
      notify();
      return true;
    }
  } catch {
    // Dialog niedostępny (np. przeglądarka już go pokazała) — bez błędu w UI.
  }
  return false;
}
