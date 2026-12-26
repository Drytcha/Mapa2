/**
 * Pułapka fokusu w oknach dialogowych.
 *
 * Zgłoszenie (2026-12, po pomiarze axe): po otwarciu panelu lub okna fokus
 * zostawał na `<body>` — osoba z klawiaturą musiała 20 razy wcisnąć `Tab`,
 * żeby dojść do wnętrza okna, a po ostatnim przycisku fokus „uciekał” w tło
 * pod spodem (nadal widoczne i klikalne). Po zamknięciu fokus nie wracał do
 * przycisku, który okno otworzył, więc nawigacja klawiaturą zaczynała się od
 * nowa od początku strony.
 *
 * To nie jest kosmetyka: przy `aria-modal="true"` czytnik ekranu i tak
 * zapowiada okno jako modalne, więc fokus **musi** w nim zostać — inaczej
 * deklaracja kłamie i użytkownik trafia na treść, której „nie ma”.
 *
 * Moduł jest czystymi funkcjami na DOM (bez Reacta), żeby dało się go
 * przetestować w `jsdom` bez renderowania całej aplikacji.
 */

/** Elementy, które mogą dostać fokus — bez ``tabindex="-1"`` i bez ukrytych. */
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Elementy fokusowalne w kontenerze.
 *
 * Widoczność sprawdzamy **stylem obliczonym**, nie `offsetParent`/`getClientRects`:
 * `jsdom` (testy) nie liczy układu i zwraca zero prostokątów dla wszystkiego,
 * więc oparcie się na geometrii wycinałoby wszystkie kontrolki. Style
 * `display: none` / `visibility: hidden` / atrybut `hidden` są widoczne w obu
 * środowiskach i to one faktycznie decydują, czy element da się sfokusować.
 */
export function focusableWithin(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const view = root.ownerDocument.defaultView;
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((element) => {
    if (element.hasAttribute("disabled") || element.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (element.hidden) return false;
    const style = view?.getComputedStyle(element);
    if (!style) return true;
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

/**
 * Obsługa `Tab` wewnątrz dialogu. Zwraca `true`, jeśli zdarzenie zostało
 * przechwycone (fokus zawinięty), `false` — gdy przeglądarka ma zrobić swoje.
 */
export function trapTabKey(
  event: { key: string; shiftKey: boolean; preventDefault: () => void },
  root: HTMLElement | null,
  active: HTMLElement | null = typeof document === "undefined"
    ? null
    : (document.activeElement as HTMLElement | null),
): boolean {
  if (event.key !== "Tab") return false;
  const focusable = focusableWithin(root);
  if (!focusable.length) {
    // Dialog bez kontrolek (np. sam tekst): fokus trzyma sam kontener.
    event.preventDefault();
    root?.focus?.();
    return true;
  }
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  if (event.shiftKey) {
    if (active === first || !root?.contains(active)) {
      event.preventDefault();
      last.focus();
      return true;
    }
    return false;
  }
  if (active === last || !root?.contains(active)) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Zapamiętuje, co miało fokus, i zwraca funkcję przywracającą.
 *
 * `element.focus()` **przewija** stronę do elementu (mapa pod panelem to
 * tysiące pikseli), więc najpierw sprawdzamy, czy element nadal jest w DOM
 * i czy da się go sfokusować — inaczej `focus()` na odłączonym węźle nic nie
 * robi i fokus zostaje na `<body>`.
 */
export function rememberFocus(fallbackSelector = "[data-testid='map-sidebar-toggle']"): () => void {
  if (typeof document === "undefined") return () => {};
  const previous = document.activeElement as HTMLElement | null;
  const usable = previous && previous !== document.body ? previous : null;
  return () => {
    // 1) Tam, gdzie fokus był — o ile element nadal istnieje. Przycisk
    //    „Logowanie służbowe” siedzi w panelu, który przy otwieraniu okna się
    //    zamyka, więc w tym momencie jest już odłączony od DOM.
    if (usable?.isConnected) {
      usable.focus({ preventScroll: true });
      if (document.activeElement === usable) return;
    }
    // 2) Stały punkt zaczepienia: przełącznik panelu/„Otwórz menu”. Jest
    //    zawsze widoczny, więc klawiatura nie spada na `<body>` (czyli na
    //    początek strony z pominięciem całego interfejsu).
    const anchor = document.querySelector<HTMLElement>(fallbackSelector);
    anchor?.focus?.({ preventScroll: true });
  };
}

/**
 * Pierwszy sensowny cel fokusu po otwarciu okna.
 *
 * Kolejność jest celowa: pole formularza przed przyciskiem „Zamknij”, bo
 * w oknie z formularzem użytkownik chce pisać, a nie zamykać. Gdy nic nie ma
 * fokusu, dostaje go sam kontener (musi mieć `tabindex="-1"`).
 */
export function initialFocusTarget(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  const focusable = focusableWithin(root);
  const preferred = focusable.find((element) => /^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName));
  return preferred ?? focusable[0] ?? root;
}
