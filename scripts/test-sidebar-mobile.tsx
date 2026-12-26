import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MapInfoSidebar, { type MapInfoSidebarProps } from "../src/components/MapInfoSidebar";
import { DEFAULT_VISIBILITY } from "../src/lib/visibility";

const noop = () => {};
const base: MapInfoSidebarProps = {
  open: true,
  onClose: noop,
  isPlanner: false,
  mapStopCount: 0,
  busLoading: false,
  onRefreshBusStops: noop,
  visibility: DEFAULT_VISIBILITY,
  onVisibilityChange: noop,
  signalCount: 0,
  turnaroundCount: 0,
  onOpenStaffLogin: noop,
  onLogoutStaff: noop,
  locationStatus: "idle",
  userLocation: null,
  followingUser: false,
  onLocate: noop,
  onRetryLocation: noop,
  onOpenKursowki: noop,
  onOpenLines: noop,
  onOpenTripPlanner: noop,
  onOpenMileage: noop,
  analyticsContent: <div>Widok analityki</div>,
  historyContent: <div>Widok historii</div>,
  linesContent: <div>Widok linii</div>,
};
for (const role of ["traveler", "planner", "dispatcher"] as const) {
  const props = {
    ...base,
    role,
    isPlanner: role === "planner",
    isDispatcher: role === "dispatcher",
  };
  const mobile = renderToStaticMarkup(<MapInfoSidebar {...props} showRail={false} />);
  assert.match(mobile, /data-testid="sidebar-navigation"[^>]*class="flex flex-col/);
  assert.match(mobile, /data-testid="sidebar-sections"/);
  assert.doesNotMatch(mobile, /grid-cols-2/);
  if (role !== "planner") assert.doesNotMatch(mobile, /data-testid="sidebar-nav-analytics"/);
  else assert.match(mobile, /data-testid="sidebar-nav-analytics"/);
  assert.match(mobile, /data-testid="sidebar-settings"/);
  // Odznaka roli przy „Menu”: pasażer bez odznaki, planista i dyspozytor
  // z własną nazwą roli (administrator i kierowcę sprawdza blok niżej).
  const expectedBadge =
    role === "planner" ? "Planista" : role === "dispatcher" ? "Dyspozytor" : null;
  if (expectedBadge) {
    assert.match(
      mobile,
      new RegExp(`data-testid="role-badge"[^>]*>${expectedBadge}<`),
      `odznaka roli: ${expectedBadge}`,
    );
  } else {
    assert.doesNotMatch(mobile, /data-testid="role-badge"/);
  }
  // Zębatka ustawień jest pierwszym elementem dolnego paska (po lewej),
  // bez odstępu-wypełniacza spycha jącego przycisk na prawo.
  assert.match(
    mobile,
    /data-testid="sidebar-bottom-actions"[^>]*>\s*<button[^>]*data-testid="sidebar-settings"/,
  );
  const settings = renderToStaticMarkup(
    <MapInfoSidebar {...props} showRail={false} view="settings" />,
  );
  assert.match(settings, /data-testid="bus-marker-settings"/);
  for (const label of ["Brygada", "Numer wozu", "Prędkość"]) assert.ok(settings.includes(label));
  assert.equal(mobile.includes('data-testid="sidebar-nav-history"'), role !== "traveler");
  assert.match(mobile, /data-testid="sidebar-nav-lines"/);
  assert.match(mobile, /data-testid="sidebar-nav-kursowki"/);
  for (const removed of [
    "Widoczność na mapie",
    "Moja lokalizacja GPS",
    "Źródła danych",
    "Widok Wałbrzycha",
  ]) {
    assert.ok(!mobile.includes(removed), `menu nie zawiera: ${removed}`);
  }
  assert.match(mobile, /data-mobile-full="false"/);
  const mobileAside = mobile.match(/<aside[^>]+>/)?.[0] ?? "";
  assert.match(mobileAside, /\bfixed\b/);
  assert.match(mobileAside, /w-\[min\(320px,86vw\)\]/);
  assert.match(mobileAside, /h-\[calc\(100dvh-12px\)\]/);
  assert.match(mobileAside, /rounded-2xl/);
  assert.match(mobile, /data-testid="map-sidebar-toggle"/);
  if (role === "planner") {
    assert.ok(
      mobile.indexOf('data-testid="sidebar-nav-analytics"') <
        mobile.indexOf('data-testid="sidebar-favorite-stops"'),
    );
  }
  const desktop = renderToStaticMarkup(<MapInfoSidebar {...props} showRail />);
  if (role !== "planner") assert.doesNotMatch(desktop, /data-testid="rail-analytics"/);
  else assert.match(desktop, /data-testid="rail-analytics"/);
  assert.match(desktop, /data-testid="rail-settings"/);
  assert.doesNotMatch(desktop, /rail-visibility/);
  const ids = (markup: string, prefix: string) =>
    [...markup.matchAll(/data-testid="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((id) => id.startsWith(prefix));
  const mobileOrder = ids(mobile, "sidebar-")
    .filter((id) => /^sidebar-(nav-|open-|favorite-stops|settings)/.test(id))
    .map((id) =>
      id
        .replace(/^sidebar-(nav-|open-)?/, "rail-")
        .replace("trip-planner", "trip")
        .replace("favorite-stops", "favorites"),
    );
  assert.deepEqual(ids(desktop, "rail-"), mobileOrder, role);
  for (const showRail of [true, false]) {
    const html = renderToStaticMarkup(
      <MapInfoSidebar {...props} showRail={showRail} view="settings" />,
    );
    assert.match(html, /Przystanki autobusowe/);
    assert.match(html, /Pokaż autobusy na mapie/);
    assert.equal(html.includes("Warstwy planisty"), role === "planner");
  }
  assert.equal(desktop.includes('data-testid="rail-history"'), role !== "traveler");
  assert.doesNotMatch(
    desktop,
    /data-testid="rail-home"|data-testid="sidebar-nav-visibility"|data-testid="sidebar-nav-location"|Widok Wałbrzycha|Źródła danych/,
  );
  assert.match(desktop, /data-testid="rail-favorites"/);
  assert.doesNotMatch(desktop, /data-testid="sidebar-navigation"|data-testid="map-info-sidebar"/);
  if (role === "traveler") {
    assert.doesNotMatch(mobile, /Kalkulator km/);
    assert.match(mobile, /data-mobile-menu="true"/);
    assert.match(mobile, /data-testid="sidebar-bottom-actions"/);
    assert.ok(
      mobile.indexOf('data-testid="sidebar-bottom-actions"') >
        mobile.indexOf('data-testid="sidebar-sections"'),
    );
    assert.doesNotMatch(desktop, /data-testid="rail-staff-login"/);
  } else {
    assert.doesNotMatch(mobile, /data-testid="sidebar-open-staff-login"/);
    assert.doesNotMatch(mobile, /data-testid="role-logout-button"/);
  }
  const accountSettings = renderToStaticMarkup(
    <MapInfoSidebar {...props} showRail={false} view="settings" />,
  );
  if (role === "traveler") {
    assert.match(accountSettings, /data-testid="settings-staff-login"/);
  } else {
    assert.match(accountSettings, /data-testid="settings-staff-logout"/);
  }
  assert.doesNotMatch(
    accountSettings,
    /rail-staff-login|sidebar-open-staff-login|role-logout-button/,
  );
  for (const [view, label] of [
    ["analytics", "Widok analityki"],
    ["history", "Widok historii"],
    ["lines", "Widok linii"],
  ] as const) {
    const detail = renderToStaticMarkup(<MapInfoSidebar {...props} showRail={false} view={view} />);
    if (
      (role !== "planner" && view === "analytics") ||
      (role === "traveler" && view === "history")
    ) {
      assert.doesNotMatch(detail, new RegExp(label));
      continue;
    }
    assert.match(detail, new RegExp(label));
    assert.doesNotMatch(detail, /data-testid="map-sidebar-back"/);
    assert.match(detail, /data-mobile-full="true"/);
    const aside = detail.match(/<aside[^>]+>/)?.[0] ?? "";
    assert.match(aside, /\bw-screen\b/);
    assert.match(aside, /h-\[100dvh\]/);
    assert.doesNotMatch(aside, /rounded-2xl/);
    assert.match(detail, /data-testid="map-sidebar-toggle"/);
    assert.doesNotMatch(aside, /w-\[min\(320px,86vw\)\]/);
    const desktopDetail = renderToStaticMarkup(<MapInfoSidebar {...props} showRail view={view} />);
    assert.match(desktopDetail, /data-mobile-full="false"/);
  }
}

// Pozostałe role: administrator i kierowca widzą własną odznakę,
// zwykły użytkownik (uzytkownik) — żadnej.
for (const [badgeRole, badgeLabel] of [
  ["administrator", "Administrator"],
  ["kierowca", "Kierowca"],
  ["uzytkownik", null],
] as const) {
  const html = renderToStaticMarkup(
    <MapInfoSidebar
      {...base}
      role={badgeRole}
      isPlanner={badgeRole === "administrator"}
      showRail={false}
    />,
  );
  if (badgeLabel) {
    assert.match(
      html,
      new RegExp(`data-testid="role-badge"[^>]*>${badgeLabel}<`),
      `odznaka roli: ${badgeLabel}`,
    );
  } else {
    assert.doesNotMatch(html, /data-testid="role-badge"/);
  }
}

console.log("OK: analityka w menu tylko dla planisty; historia dla służb");

// Sprawdzenie rzeczywistych kliknięć w telefonicznym menu, nie tylko SSR.
const { JSDOM } = await import("jsdom");
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: "https://example.test/",
});
Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
const { createRoot } = await import("react-dom/client");
const { act } = React;
const container = dom.window.document.getElementById("root")!;
const root = createRoot(container);
let lastView = "";
await act(async () => {
  root.render(
    <MapInfoSidebar
      {...base}
      role="planner"
      isPlanner
      showRail={false}
      onViewChange={(view) => {
        lastView = view;
      }}
    />,
  );
});
const nav = container.querySelector('[data-testid="sidebar-navigation"]')!;
assert.ok(nav.classList.contains("flex-col"));
const navButtons = [...nav.querySelectorAll(":scope > button")];
for (const button of navButtons) {
  assert.ok(button.firstElementChild?.querySelector("svg"), "ikona po lewej stronie");
  assert.ok(button.children[1]?.textContent?.trim(), "nazwa obok ikony");
}
assert.deepEqual(
  navButtons.slice(0, 5).map((button) => button.getAttribute("data-testid")),
  [
    "sidebar-open-trip-planner",
    "sidebar-nav-lines",
    "sidebar-nav-kursowki",
    "sidebar-nav-analytics",
    "sidebar-nav-history",
  ],
);
await act(async () => {
  (container.querySelector('[data-testid="sidebar-nav-analytics"]') as HTMLButtonElement).click();
});
assert.equal(lastView, "analytics");
const originalAnalytics = [...container.querySelectorAll("div")].find(
  (node) => node.textContent === "Widok analityki",
);
assert.ok(originalAnalytics);
const menuToggle = container.querySelector(
  '[data-testid="map-sidebar-toggle"]',
) as HTMLButtonElement;
await act(async () => menuToggle.click());
assert.equal(lastView, "analytics", "otwarcie menu nie zmienia aktywnego widoku");
assert.ok(container.querySelector('[data-testid="sidebar-menu-overlay"]'));
assert.equal(container.contains(originalAnalytics), true, "widok pozostaje zamontowany pod menu");
await act(async () => menuToggle.click());
assert.equal(lastView, "analytics");
assert.equal(container.querySelector('[data-testid="sidebar-menu-overlay"]'), null);
assert.equal(container.contains(originalAnalytics), true, "zamknięcie menu nie resetuje analityki");
await act(async () => menuToggle.click());
await act(async () =>
  dom.window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
);
assert.equal(lastView, "analytics", "Escape zamyka nakładkę, nie zmienia widoku");
assert.equal(container.querySelector('[data-testid="sidebar-menu-overlay"]'), null);
for (const [id, expected] of [
  ["sidebar-nav-history", "history"],
  ["sidebar-nav-lines", "lines"],
  ["sidebar-nav-kursowki", "kursowki"],
] as const) {
  await act(async () => menuToggle.click());
  assert.ok(container.querySelector('[data-testid="sidebar-menu-overlay"]'));
  await act(async () => {
    (container.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click();
  });
  assert.equal(lastView, expected);
  assert.equal(container.querySelector('[data-testid="sidebar-menu-overlay"]'), null);
}

let opened = false;
let closed = false;
await act(async () =>
  root.render(
    <MapInfoSidebar
      {...base}
      open={false}
      showRail={false}
      onOpenChange={(next) => {
        opened = next;
      }}
      onClose={() => {
        closed = true;
      }}
    />,
  ),
);
const toggle = container.querySelector('[data-testid="map-sidebar-toggle"]') as HTMLButtonElement;
assert.equal(toggle.getAttribute("aria-expanded"), "false");
await act(async () => toggle.click());
assert.equal(opened, true);
await act(async () =>
  root.render(
    <MapInfoSidebar
      {...base}
      open
      showRail={false}
      onClose={() => {
        closed = true;
      }}
    />,
  ),
);
assert.equal(toggle.getAttribute("aria-expanded"), "true");
await act(async () => toggle.click());
assert.equal(closed, true);
let loginClicks = 0;
await act(async () =>
  root.render(
    <MapInfoSidebar
      {...base}
      open
      showRail={false}
      view="settings"
      onOpenStaffLogin={() => {
        loginClicks++;
      }}
    />,
  ),
);
const login = container.querySelector('[data-testid="settings-staff-login"]') as HTMLButtonElement;
assert.ok(login);
assert.ok(login.closest('[data-testid="staff-account-settings"]'));
assert.doesNotMatch(container.innerHTML, /rail-staff-login|sidebar-open-staff-login/);
await act(async () => login.click());
assert.equal(loginClicks, 1);
let visibilityPatch: Partial<typeof DEFAULT_VISIBILITY> | null = null;
await act(async () =>
  root.render(
    <MapInfoSidebar
      {...base}
      showRail={false}
      view="settings"
      onVisibilityChange={(patch) => {
        visibilityPatch = patch;
      }}
    />,
  ),
);
const settingsPanel = container.querySelector('[data-testid="bus-marker-settings"]')!;
const switches = [...settingsPanel.querySelectorAll('[role="switch"]')];
assert.equal(switches.length, 5, "autobusy, brygada, numer wozu, prędkość i kierunek");
await act(async () => (switches[3] as HTMLButtonElement).click());
assert.deepEqual(visibilityPatch, { busSpeed: true });
await act(async () => (switches[4] as HTMLButtonElement).click());
assert.deepEqual(visibilityPatch, { busDirection: true });

// Desktop: one set of icons expands into labeled buttons without changing the view.
await act(async () => root.unmount());
const desktopRoot = createRoot(container);
let changes = 0;
await act(async () =>
  desktopRoot.render(
    <MapInfoSidebar
      {...base}
      isPlanner
      role="planner"
      view="history"
      showRail
      onViewChange={() => changes++}
    />,
  ),
);
const railToggle = container.querySelector(
  '[data-testid="map-sidebar-toggle"]',
) as HTMLButtonElement;
const historyButton = container.querySelector('[data-testid="rail-history"]') as HTMLButtonElement;
assert.equal(historyButton.textContent, "");
await act(async () => railToggle.click());
assert.match(historyButton.textContent ?? "", /Historia/);
assert.equal(container.querySelectorAll('[data-testid="rail-history"]').length, 1);
assert.match(container.textContent ?? "", /Widok historii/);
assert.equal(changes, 0);
await act(async () => railToggle.click());
assert.equal(historyButton.textContent, "");
await act(async () => railToggle.click());
await act(async () =>
  (container.querySelector('[data-testid="rail-lines"]') as HTMLButtonElement).click(),
);
assert.equal(changes, 1);
assert.equal(historyButton.textContent, "");
// Zamknięcie panelu (krzyżyk) musi zgłosić `onClose` — to on czyści widok
// z adresu. Wcześniej adres zostawał `/historia`, więc po F5 użytkownik wracał
// do historii i nie miał jak wrócić do czystej mapy.
let closes = 0;
const closeContainer = dom.window.document.createElement("div");
dom.window.document.body.appendChild(closeContainer);
const closeRoot = createRoot(closeContainer);
await act(async () =>
  closeRoot.render(
    <MapInfoSidebar
      {...base}
      isPlanner
      role="planner"
      showRail={false}
      view="history"
      onClose={() => closes++}
    />,
  ),
);
const closeButton = closeContainer.querySelector(
  '[data-testid="map-sidebar-close"]',
) as HTMLButtonElement;
assert.ok(closeButton, "panel historii ma przycisk zwijania");
await act(async () => closeButton.click());
assert.equal(closes, 1, "zwinięcie panelu woła onClose (czyści widok z adresu)");
await act(async () => closeRoot.unmount());
await act(async () =>
  desktopRoot.render(
    <MapInfoSidebar {...base} showRail view="planner" isPlanner onClose={() => closes++} />,
  ),
);
for (const repeat of [true, false]) {
  const escape = new dom.window.KeyboardEvent("keydown", {
    key: "Escape",
    repeat,
    cancelable: true,
  });
  await act(async () => {
    dom.window.dispatchEvent(escape);
  });
  assert.equal(escape.defaultPrevented, !repeat);
  assert.equal(
    closes,
    repeat ? 1 : 2,
    "Esc zamyka panel komputera bez przejścia do niewidocznego menu",
  );
}
await act(async () => desktopRoot.unmount());
dom.window.close();
