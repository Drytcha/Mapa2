/**
 * Czytelność na telefonie: rozmiar tekstu nie może rozsadzać układu.
 *
 * Zgłoszenie z Android/Chrome (2026-12-01, 20:18): godziny odjazdów nachodziły
 * na siebie w widoku „Cały dzień”. Dwie przyczyny, obie naprawione tutaj:
 *
 * 1. Chrome na Androidzie ma mechanizm „font boostingu” — gdy uzna, że strona
 *    jest za mała do czytania, sam powiększa tekst, ignorując CSS. Ten
 *    interfejs jest celowo gęsty (11 px), więc boost rozdymał godziny do
 *    ~19 px. Blokuje go `text-size-adjust: 100%` na `<html>`.
 * 2. Kolumna siatki godzin miała szerokość w pikselach (`minmax(38px,1fr)`).
 *    Nawet legalne powiększenie czcionki (ustawienia dostępności) wychodziło
 *    poza kolumnę, bo szerokość była oderwana od rozmiaru tekstu. Teraz jest
 *    w `em`, więc rośnie razem z czcionką i siatka po prostu zawija do
 *    mniejszej liczby kolumn.
 *
 * Test pilnuje obu rzeczy, bo obie psują się „po cichu”: nikt nie zauważy
 * regresu, dopóki nie otworzy aplikacji na telefonie z powiększonym tekstem.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. Font boosting zablokowany ─────────────────────────────────────────
{
  const css = await read("src/app/globals.css");
  assert.match(
    css,
    /-webkit-text-size-adjust:\s*100%/,
    "Safari/Chrome: text-size-adjust musi być ustawiony na 100%",
  );
  assert.match(css, /[^-]text-size-adjust:\s*100%/, "standardowa własność też jest potrzebna");
}

// ── 2. Siatka godzin liczona z rozmiaru tekstu ───────────────────────────
{
  const source = await read("src/components/GtfsSchedule.tsx");
  assert.match(
    source,
    /grid-cols-\[repeat\(auto-fill,minmax\(4\.4em,1fr\)\)\]/,
    "kolumna godzin ma szerokość w `em`, nie w px — inaczej powiększona czcionka nachodzi",
  );
  // Rozmiar godzin siedzi na KONTENERZE siatki, nie na przycisku: dzięki temu
  // można je zmniejszyć punktowo (zdjęcie „Cały dzień”) bez rozsypywania siatki.
  assert.match(
    source,
    /minmax\(4\.4em,1fr\)\)\] gap-x-0 gap-y-0 text-sm2"/,
    "rozmiar godzin ustawia kontener siatki (text-sm2), a przycisk go dziedziczy",
  );
  // Uwaga: sam komentarz w kodzie cytuje starą wartość, żeby wyjaśnić powód
  // zmiany. Asercja patrzy wyłącznie na klasy, nie na komentarze.
  const classNames = [...source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)]
    .map((match) => match[1] ?? match[2] ?? "")
    .join("\n");
  assert.doesNotMatch(
    classNames,
    /minmax\(38px/,
    "nie wracamy do stałej szerokości 38 px (za mała przy powiększonej czcionce)",
  );
  // Przycisk godziny dziedziczy rozmiar z siatki (`text-sm2` na kontenerze),
  // a nie ustawia własny — inaczej punktowa zmiana rozmiaru godzin rozjechałaby
  // szerokość kolumn. Szerokość musi być płynna (`min-w-0`), bez `w-[Npx]`.
  assert.match(
    source,
    /min-w-0 rounded px-0\.5 text-center font-mono font-semibold tabular-nums/,
    "przycisk godziny nie ma sztywnej szerokości ani własnego rozmiaru",
  );
}

// ── 3. Godziny nie mogą się nakładać: brak ucięcia wysokości ─────────────
{
  const source = await read("src/components/GtfsSchedule.tsx");
  // `h-5` obcinało tekst wyższy od 20 px (badge linii). Od 2026-12 badge ma
  // `ctl-h-5`: ta sama baza 20 px, ale wysokość rośnie z „A+” — sam
  // `min-h-5` (stałe 20 px) nie wystarczał przy skali 1,5×.
  const badges = [...source.matchAll(/className="metric[^"]*h-5 min-w-5[^"]*"/g)].map(
    (match) => match[0],
  );
  assert.ok(badges.length > 0, "badge linii istnieją w rozkładzie");
  for (const badge of badges) {
    assert.match(
      badge,
      /(min-h-5|ctl-h-5)/,
      `badge linii musi mieć skalowaną wysokość (ctl-h-5), żeby nie uciąć powiększonej cyfry: ${badge}`,
    );
  }
}

// ── 3b. Lista przystanków kursu trzyma się małych stopni ─────────────────
// Zdjęcie „Przebieg kursu”: nazwy przystanków łamały się na dwie linie i lista
// uciekała poza ekran. To najgęstsza lista w aplikacji (48 przystanków), więc
// punktowo zostaje na `2xs` — o stopień niżej niż reszta panelu.
{
  const card = await read("src/components/CoursePreviewCard.tsx");
  const names = [...card.matchAll(/className=\{cn\(\s*"([^"]*text-[a-z0-9]+[^"]*)"/g)].map(
    (match) => match[1],
  );
  const departureNames = names.filter((cls) => cls.includes("flex-1") && cls.includes("leading-"));
  assert.ok(departureNames.length > 0, "lista przystanków istnieje");
  for (const cls of departureNames) {
    assert.match(cls, /text-2xs/, `nazwa przystanku na małym stopniu: ${cls}`);
    // Bez `leading-tight` wysokość linii (1.5× stopnia) jest większa niż sam
    // tekst i wiersze listy rozciągają się — lista ucieka z ekranu.
    assert.match(cls, /leading-tight/, `nazwa ciasno w wierszu: ${cls}`);
  }
  // Numer w kółku: `leading-none`, bo przy `font-black` linia wyższa od kółka
  // przycina cyfrę. Kółko ma 15 px, stopień 2xs = 7 px.
  assert.match(
    card,
    /rounded-full border border-white text-2xs font-black leading-none/,
    "cyfra w kółku bez przycinania (leading-none) i w stopniu 2xs",
  );
  // Szerokość godziny w `em`, żeby rosła z tekstem zamiast ucinać „06:05+1”.
  assert.match(
    card,
    /w-\[2\.9em\] shrink-0 pt-px text-2xs/,
    "kolumna godziny ma szerokość w `em` (37px ucinało godzinę przy większej skali)",
  );
}

// ── 4. Logowanie służbowe ma wejście w UI (nie tylko `?planista=1`) ──────
{
  const sidebar = await read("src/components/MapInfoSidebar.tsx");
  assert.match(sidebar, /onOpenStaffLogin\?:/, "panel pasażera przyjmuje akcję otwarcia logowania");
  assert.match(
    sidebar,
    /testId="rail-staff-login"/,
    "wejście logowania jest w szynie (PWA nie ma paska adresu, więc `?planista=1` nie wystarcza)",
  );
  const app = await read("src/components/MapPlanerApp.tsx");
  // Handler jest wyodrębniony do `useCallback` (stabilna tożsamość dla
  // `memo` sidebara), więc sprawdzamy i podłączenie, i ciało funkcji.
  assert.match(
    app,
    /onOpenStaffLogin=\{openStaffLogin\}/,
    "MapPlanerApp podłącza wiersz menu do okna logowania",
  );
  assert.match(
    app,
    /const openStaffLogin = useCallback\(\(\) => \{[\s\S]{0,300}setPlannerLoginOpen\(true\)/,
    "handler otwiera okno logowania planisty",
  );
  // W PWA panel boczny i modal nie mogą walczyć o miejsce na wąskim ekranie.
  assert.match(
    app,
    /const openStaffLogin[\s\S]{0,200}sidebarActions\.setOpen\(false\)/,
    "menu zamyka się przed otwarciem okna logowania",
  );
}

console.log("OK: telefon — bez font boostingu, siatka godzin w `em`, logowanie dostępne z menu");
