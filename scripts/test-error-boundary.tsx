/**
 * ErrorBoundary — sprawdzamy, że błąd w drzewie nie zabija całej aplikacji
 * białym ekranem, a użytkownik dostaje wyjście z sytuacji.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ErrorBoundary } from "../src/components/ErrorBoundary";

// 1. Bez błędu boundary jest przezroczysty.
{
  const html = renderToStaticMarkup(
    createElement(ErrorBoundary, null, createElement("p", null, "mapa działa")),
  );
  assert.equal(html, "<p>mapa działa</p>", "bez błędu renderuje dzieci bez własnego UI");
}

// 2. Po błędzie pokazuje komunikat zamiast białego ekranu.
//    Ścieżkę „renderuj ekran awarii” sprawdzamy bezpośrednio: stan błędu
//    ustawiamy tak, jak robi to React w `getDerivedStateFromError`.
{
  class Forced extends ErrorBoundary {
    state = ErrorBoundary.getDerivedStateFromError(new Error("Boom w MapView"));
  }
  const html = renderToStaticMarkup(createElement(Forced, null));

  assert.match(html, /Aplikacja napotkała błąd/, "użytkownik widzi zrozumiały nagłówek");
  assert.match(html, /Boom w MapView/, "komunikat techniczny jest widoczny (do zgłoszenia)");
  assert.match(html, /Spróbuj ponownie/, "jest akcja ponowienia bez przeładowania");
  assert.match(html, /Wczytaj od nowa/, "jest też twarde przeładowanie strony");
  assert.match(html, /Wyczyść dane lokalne/, "jest ratunek na zepsute dane w przeglądarce");
  assert.match(html, /nietknięte/, "komunikat uspokaja, że dane użytkownika nie przepadły");
  assert.doesNotMatch(html, /<script/i, "ekran awarii nie wstrzykuje skryptów");
  assert.equal(
    (html.match(/type="button"/g) ?? []).length,
    4,
    "każdy przycisk ma type=button, w tym „Kopiuj błąd”",
  );

  // Kopiowanie samego błędu — bez przepisywania komunikatu ręcznie.
  assert.match(html, /data-testid="error-copy"/, "przycisk kopiowania błędu jest na ekranie");
  assert.match(html, /Kopiuj błąd/, "przycisk mówi wprost, co robi");
  assert.match(
    html,
    /aria-label="Skopiuj sam opis błędu do schowka"/,
    "przycisk ma dostępną etykietę (sama ikonka nie wystarcza czytnikom ekranu)",
  );
  assert.match(html, /select-text/, "sam komunikat da się zaznaczyć, gdy schowek jest zablokowany");
  assert.doesNotMatch(
    html,
    /Zaznacz i skopiuj/,
    "komunikat o zablokowanym schowku pokazuje się dopiero po nieudanej próbie",
  );
}

// 2b. Zakodowany błąd Reacta (#185) dostaje ludzkie wyjaśnienie — sam numer
//     po minifikacji nic nie mówi osobie zgłaszającej problem.
{
  class Forced extends ErrorBoundary {
    state = ErrorBoundary.getDerivedStateFromError(
      new Error("Minified React error #185; visit https://react.dev/errors/185"),
    );
  }
  const html = renderToStaticMarkup(createElement(Forced, null));
  assert.match(
    html,
    /Maximum update depth exceeded/,
    "numer 185 jest tłumaczony na opis pętli aktualizacji",
  );
  assert.match(html, /#185/, "oryginalny kod zostaje w raporcie");
  assert.equal(
    ErrorBoundary.getDerivedStateFromError(new Error("x")).error?.message,
    "x",
    "getDerivedStateFromError zapamiętuje błąd do wyświetlenia",
  );
}

// 3. Produkcja: boundary obejmuje całe <App />.
{
  const main = await readFile(new URL("../src/main.tsx", import.meta.url), "utf8");
  assert.match(
    main,
    /<ErrorBoundary[^>]*>\s*<App \/>\s*<\/ErrorBoundary>/s,
    "cały <App /> jest wewnątrz ErrorBoundary — żaden wyjątek nie odmontuje strony",
  );
}

// 4. Błąd trafia do diagnostyki aplikacji, więc jest szansa go zgłosić.
{
  const source = await readFile(
    new URL("../src/components/ErrorBoundary.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /componentDidCatch/, "boundary raportuje błąd w componentDidCatch");
  assert.match(
    source,
    /reportDiagnostic\(\s*"error"/,
    "błąd trafia do diagnostyki z poziomem error",
  );
  assert.match(
    source,
    /info\.componentStack/,
    "zapisujemy stos komponentów — bez niego zgłoszenie jest bezużyteczne",
  );
  assert.match(
    source,
    /key\.startsWith\("mapplaner\."\)/,
    "czyszczenie danych dotyka tylko kluczy aplikacji, nie całego originu",
  );
}

console.log("OK: ErrorBoundary chroni całą aplikację i daje wyjście z awarii");

// Zgłoszony błąd importu: pada podwidok, ale mapa i reszta aplikacji żyją.
{
  const { JSDOM } = await import("jsdom");
  const React = await import("react");
  const { SidebarViewBoundary } = await import("../src/components/SidebarViewBoundary");
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: "https://example.test/",
  });
  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  const { createRoot } = await import("react-dom/client");
  const el = dom.window.document.getElementById("root")!;
  const root = createRoot(el);
  let closed = false;
  const Broken = React.lazy(() =>
    Promise.reject(new TypeError("Failed to fetch dynamically imported module")),
  );
  const originalError = console.error;
  console.error = () => {};
  try {
    await React.act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement("div", { "data-testid": "test-map" }, "Mapa działa"),
          createElement(
            SidebarViewBoundary,
            {
              scope: "history",
              onClose: () => {
                closed = true;
              },
            },
            createElement(React.Suspense, { fallback: "Ładowanie" }, createElement(Broken)),
          ),
        ),
      );
    });
    assert.equal(el.querySelector('[data-testid="test-map"]')?.textContent, "Mapa działa");
    const error = el.querySelector('[data-testid="sidebar-view-error"]');
    assert.ok(error);
    assert.match(error.textContent ?? "", /połączenie|aktualizacja/);
    assert.match(error.textContent ?? "", /Sprawdź połączenie · odśwież/);
    const close = [...error.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Zamknij"),
    )!;
    await React.act(async () => close.click());
    assert.equal(closed, true);
    await React.act(async () => root.unmount());
  } finally {
    console.error = originalError;
    dom.window.close();
  }
}
console.log("OK: błędny lazy import nie zamyka mapy ani nie wymusza przeładowania");
