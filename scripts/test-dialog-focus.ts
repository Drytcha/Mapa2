/**
 * Fokus w oknach modalnych — to, czego `axe` nie sprawdzi.
 *
 * Pomiar na zbudowanej aplikacji: po otwarciu panelu `document.activeElement`
 * to `<body>`. Osoba z klawiaturą musiała dojść `Tab`-em do środka okna,
 * a z ostatniej kontrolki fokus wychodził w tło **pod** oknem, mimo
 * `aria-modal="true"`. Po zamknięciu fokus nie wracał do przycisku, który okno
 * otworzył — nawigacja zaczynała się od nowa od góry strony.
 *
 * Tu sprawdzamy cztery rzeczy na prawdziwym DOM (`jsdom`, bez przeglądarki):
 *
 *  1. `Tab` z ostatniej kontrolki zawija do pierwszej (i odwrotnie z `Shift+Tab`),
 *  2. `Tab` wypuszczony z zewnątrz wciąga fokus do środka okna,
 *  3. pierwszy fokus trafia w pole formularza, a nie w „Zamknij”,
 *  4. otwarcie okna przez `Dialog` przenosi fokus do środka, a zamknięcie
 *     przywraca go na przycisk, który je otworzył.
 */
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM(
  `<!doctype html><html><body>
     <button id="opener" data-testid="map-sidebar-toggle">Otwórz</button>
     <div id="outside"><button id="outside-button">Tło</button></div>
   </body></html>`,
  { url: "https://drytcha.github.io/Mapa2/" },
);
const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom.window;
globals.document = dom.window.document;
globals.HTMLElement = dom.window.HTMLElement;
globals.Node = dom.window.Node;
globals.Event = dom.window.Event;
globals.localStorage = dom.window.localStorage;
globals.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});

const { focusableWithin, initialFocusTarget, trapTabKey } = await import("../src/lib/dialogFocus");

const { document } = dom.window;
const opener = document.getElementById("opener") as HTMLButtonElement;
const outside = document.getElementById("outside-button") as HTMLButtonElement;

/** Panel jak w `Modals`: kontener z `tabindex="-1"`, w środku formularz. */
function makePanel(): HTMLElement {
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="panel" tabindex="-1" role="dialog">
       <input id="field" />
       <button id="middle">Środek</button>
       <button id="last">Ostatni</button>
     </div>`,
  );
  return document.getElementById("panel") as HTMLElement;
}

const key = (k: string, shiftKey = false) => ({
  key: k,
  shiftKey,
  prevented: false,
  preventDefault(this: { prevented: boolean }) {
    this.prevented = true;
  },
});

// ── 1. Kolejność i zawijanie Tab ─────────────────────────────────────────
{
  const panel = makePanel();
  const field = document.getElementById("field") as HTMLInputElement;
  const middle = document.getElementById("middle") as HTMLButtonElement;
  const last = document.getElementById("last") as HTMLButtonElement;

  assert.deepEqual(
    focusableWithin(panel).map((element) => element.id),
    ["field", "middle", "last"],
    "wszystkie kontrolki panelu są fokusowalne (kolejność dokumentu)",
  );

  // Ostatnia kontrolka + Tab → pierwsza.
  const forward = key("Tab");
  assert.equal(
    trapTabKey(forward, panel, last),
    true,
    "Tab z ostatniej kontrolki jest przechwytywany",
  );
  assert.equal(forward.prevented, true, "przeglądarka nie wychodzi poza panel");
  assert.equal(document.activeElement?.id, "field", "fokus zawija do pierwszego pola");

  // Pierwsza kontrolka + Shift+Tab → ostatnia.
  const backward = key("Tab", true);
  assert.equal(
    trapTabKey(backward, panel, field),
    true,
    "Shift+Tab z pierwszego pola jest przechwytywany",
  );
  assert.equal(document.activeElement?.id, "last", "fokus zawija do ostatniej kontrolki");

  // Środek: przeglądarka robi swoje (bez przechwytywania).
  const middleKey = key("Tab");
  assert.equal(
    trapTabKey(middleKey, panel, middle),
    false,
    "w środku panelu Tab działa naturalnie",
  );
  assert.equal(middleKey.prevented, false);

  // Fokus poza panelem (np. został na `<body>`) → wciągamy do środka.
  const stray = key("Tab");
  assert.equal(trapTabKey(stray, panel, outside), true, "Tab z tła nie ucieka poza panel");
  assert.equal(document.activeElement?.id, "field");

  // Inny klawisz nie jest ruszany.
  const letter = key("a");
  assert.equal(trapTabKey(letter, panel, middle), false, "inne klawisze obsługuje przeglądarka");
  panel.remove();
}

// ── 2. Pierwszy fokus: pole formularza przed „Zamknij” ───────────────────
{
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="panel2" tabindex="-1"><button id="close">Zamknij</button><input id="search" /></div>`,
  );
  const panel = document.getElementById("panel2") as HTMLElement;
  assert.equal(
    initialFocusTarget(panel)?.id,
    "search",
    "w oknie z formularzem fokus idzie w pole, nie w „Zamknij”",
  );
  panel.remove();

  // Panel bez kontrolek: fokus dostaje sam kontener (ma `tabindex="-1"`).
  document.body.insertAdjacentHTML("beforeend", `<div id="panel3" tabindex="-1">Tylko tekst</div>`);
  const empty = document.getElementById("panel3") as HTMLElement;
  assert.equal(initialFocusTarget(empty)?.id, "panel3", "pusty panel sam przyjmuje fokus");
  const emptyTab = key("Tab");
  assert.equal(trapTabKey(emptyTab, empty, empty), true, "w pustym panelu Tab nie ucieka");
  empty.remove();
}

// ── 3. Prawdziwy `Dialog`: fokus wchodzi i wraca ─────────────────────────
{
  const { createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Dialog } = await import("../src/components/Modals");

  // React ostrzega o `act()` szumem — nie jest to przedmiotem testu, więc
  // wyciszamy tylko ten komunikat (resztę błędów chcemy widzieć).
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    if (String(args[0]).includes("not wrapped in act")) return;
    originalError(...args);
  };
  try {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    opener.focus();
    assert.equal(document.activeElement?.id, "opener", "przed otwarciem fokus jest na przycisku");

    const render = async (open: boolean) => {
      await act(async () => {
        root.render(
          createElement(
            Dialog as unknown as (props: Record<string, unknown>) => unknown,
            { open, onClose: () => {}, label: "Testowe okno" },
            createElement("input", { id: "dialog-field" }),
            createElement("button", { id: "dialog-ok" }, "OK"),
          ) as never,
        );
      });
    };

    await render(true);
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog, "okno zostało wyrenderowane");
    assert.equal(
      document.activeElement?.id,
      "dialog-field",
      "po otwarciu fokus jest w polu okna (wcześniej zostawał na `<body>`)",
    );

    await render(false);
    assert.equal(document.querySelector('[role="dialog"]'), null, "zamknięcie usuwa okno z DOM");
    assert.equal(
      document.activeElement?.id,
      "opener",
      "po zamknięciu fokus wraca na przycisk, który otworzył okno",
    );

    root.unmount();
    host.remove();
  } finally {
    console.error = originalError;
  }
}

// ── 4. Gdy przycisk otwierający znika z DOM — stały punkt zaczepienia ────
// Tak dzieje się w aplikacji: „Logowanie służbowe” siedzi w panelu, który przy
// otwieraniu okna się zamyka. Fokus nie może wtedy spaść na `<body>`, bo to
// początek strony — trafia na zawsze widoczny przełącznik panelu.
{
  const { rememberFocus } = await import("../src/lib/dialogFocus");
  const ephemeral = document.createElement("button");
  ephemeral.id = "ephemeral";
  document.body.append(ephemeral);
  ephemeral.focus();
  const restore = rememberFocus();
  ephemeral.remove(); // panel zamknięty, przycisk odłączony
  restore();
  assert.equal(
    document.activeElement?.id,
    "opener",
    "po odłączeniu przycisku fokus trafia na stały punkt zaczepienia (nie na `<body>`)",
  );
}

console.log("OK: fokus w modalach — Tab zawija, fokus wchodzi i wraca na przycisk");
