import { useState } from "react";
import { useRolePreferences, TEXT_SCALES, type TextScale } from "../../lib/stores/rolePreferences";
import type { AppRole, MapStyle } from "../../lib/types";
import { Button, FieldLabel } from "../UI";
import { APP_NAME, APP_TAGLINE, APP_VERSION } from "../../config/branding";
import { clearAllLocalData } from "../../lib/core/storage";
import {
  loadPublishConfig,
  savePublishConfig,
  clearPublishConfig,
  savePublishToken,
} from "../../lib/engine/githubPublish";
import { loadOverridesFile, saveOverridesFile } from "../../lib/engine/routeEditorCore";
import { getGtfsStore, applyShapeEdits } from "../../lib/engine/gtfsStore";
import { downloadText } from "../../lib/engine/dutyRoster";
import type { LineRouteOverridesFile } from "../../lib/types";

export function SettingsPanel({
  onRoleChange,
}: {
  onRoleChange: (r: AppRole, msg: string) => void;
}) {
  const role = useRolePreferences((s) => s.role);
  const theme = useRolePreferences((s) => s.theme);
  const mapStyle = useRolePreferences((s) => s.mapStyle);
  const textScale = useRolePreferences((s) => s.textScale);
  const visibility = useRolePreferences((s) => s.visibility);
  const setVisibility = useRolePreferences((s) => s.setVisibility);
  const setRole = useRolePreferences((s) => s.setRole);
  const setTheme = useRolePreferences((s) => s.setTheme);
  const setMapStyle = useRolePreferences((s) => s.setMapStyle);
  const setTextScale = useRolePreferences((s) => s.setTextScale);

  // Ustawienia widoku — co ma być widoczne na mapie (dawny panel „Widoczność”).
  const visibilityItems: Array<{ key: keyof typeof visibility; label: string }> = [
    { key: "stops", label: "Przystanki" },
    { key: "buses", label: "Autobusy na żywo" },
    { key: "signals", label: "Sygnalizacja świetlna" },
    { key: "turnarounds", label: "Miejsca zawracania" },
    { key: "showDuty", label: "Kursówka na markerze" },
    { key: "showVehicleNo", label: "Numer wozu na markerze" },
    { key: "showSpeed", label: "Prędkość na markerze" },
  ];

  const [ghOwner, setGhOwner] = useState(() => loadPublishConfig()?.owner ?? "");
  const [ghRepo, setGhRepo] = useState(() => loadPublishConfig()?.repo ?? "");
  const [ghBranch, setGhBranch] = useState(() => loadPublishConfig()?.branch ?? "main");
  const [ghPath, setGhPath] = useState(() => loadPublishConfig()?.path ?? "routes/overrides.json");
  const [ghToken, setGhToken] = useState("");
  const [ghMsg, setGhMsg] = useState<string | null>(null);

  const changeRole = (r: AppRole) => {
    setRole(r);
    const msg =
      r === "planner"
        ? "Zalogowano jako Planista: pełny planer tras, kalkulator km kursówek, PDF, raporty i flota."
        : r === "dispatcher"
          ? "Zalogowano jako Dyspozytor: kursówki, kalkulator kilometrów w przedziale godzin i nadzór GPS."
          : "Wylogowano. Widok użytkownika: mapa, GPS, rozkład oraz wybór startu i celu prawym na mapie.";
    onRoleChange(r, msg);
  };

  return (
    <div className="flex flex-col gap-4 p-3">
      <div>
        <p className="text-lg2 font-bold">{APP_NAME}</p>
        <p className="text-mini text-slate-400">
          {APP_TAGLINE} · v{APP_VERSION}
        </p>
        <p className="mt-1 text-tiny text-slate-500">
          Role służbowe (Planista / Dyspozytor) włącza logowanie z hasłem — kluczyk 🔑 w pasku
          bocznym lub link ?planista=1 / ?dyspozytor=1.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel>Rola</FieldLabel>
        <p className="text-mini text-slate-300">
          {role === "planner"
            ? "Zalogowano jako Planista."
            : role === "dispatcher"
              ? "Zalogowano jako Dyspozytor."
              : "Tryb użytkownika — bez logowania (mapa, przystanki, GPS i rozkład)."}
        </p>
        {role !== "traveler" && (
          <Button variant="secondary" onClick={() => changeRole("traveler")}>
            Wyloguj
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel>Motyw</FieldLabel>
        <div className="flex gap-2">
          <Button
            variant={theme === "dark" ? "primary" : "secondary"}
            onClick={() => setTheme("dark")}
          >
            Ciemny
          </Button>
          <Button
            variant={theme === "light" ? "primary" : "secondary"}
            onClick={() => setTheme("light")}
          >
            Jasny
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel>Styl mapy</FieldLabel>
        <select
          value={mapStyle}
          onChange={(e) => setMapStyle(e.target.value as MapStyle)}
          className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
          aria-label="Styl mapy"
        >
          <option value="dark">Ciemna</option>
          <option value="light">Jasna (OSM)</option>
          <option value="satellite">Satelita</option>
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel>Rozmiar tekstu</FieldLabel>
        <select
          value={textScale}
          onChange={(e) => setTextScale(e.target.value as TextScale)}
          className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
          aria-label="Rozmiar tekstu"
        >
          {TEXT_SCALES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      {/* Ustawienia widoku — widoczne dla każdego użytkownika. */}
      <div className="flex flex-col gap-2">
        <FieldLabel>Ustawienia widoku — widoczność na mapie</FieldLabel>
        {visibilityItems.map((item) => (
          <label key={item.key} className="flex items-center justify-between gap-2 text-body">
            <FieldLabel>{item.label}</FieldLabel>
            <input
              type="checkbox"
              checked={visibility[item.key]}
              onChange={(e) => setVisibility({ [item.key]: e.target.checked })}
              aria-label={item.label}
            />
          </label>
        ))}
      </div>
      <Button
        variant="secondary"
        onClick={() => {
          clearAllLocalData();
          location.reload();
        }}
      >
        Wyczyść dane lokalne
      </Button>

      {role === "planner" && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
          <FieldLabel>Publikacja nadpisań tras (GitHub)</FieldLabel>
          <div className="grid grid-cols-2 gap-2">
            <input
              value={ghOwner}
              onChange={(e) => setGhOwner(e.target.value)}
              placeholder="właściciel/repo np. Drytcha"
              aria-label="Właściciel repozytorium"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
            />
            <input
              value={ghRepo}
              onChange={(e) => setGhRepo(e.target.value)}
              placeholder="nazwa repo np. Mapa2"
              aria-label="Nazwa repozytorium"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
            />
            <input
              value={ghBranch}
              onChange={(e) => setGhBranch(e.target.value)}
              placeholder="gałąź np. main"
              aria-label="Gałąź"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
            />
            <input
              value={ghPath}
              onChange={(e) => setGhPath(e.target.value)}
              placeholder="ścieżka pliku"
              aria-label="Ścieżka pliku"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
            />
          </div>
          <input
            type="password"
            value={ghToken}
            onChange={(e) => setGhToken(e.target.value)}
            placeholder="PAT GitHub (zapis tylko w tej karcie sesji)"
            aria-label="Token GitHub"
            className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
            autoComplete="off"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                if (!ghOwner.trim() || !ghRepo.trim()) {
                  setGhMsg("Podaj właściciela i nazwę repozytorium.");
                  return;
                }
                savePublishConfig({
                  owner: ghOwner.trim(),
                  repo: ghRepo.trim(),
                  branch: ghBranch.trim() || "main",
                  path: ghPath.trim() || "routes/overrides.json",
                });
                savePublishToken(ghToken.trim());
                setGhToken("");
                setGhMsg("Zapisano konfigurację. Token trzymany wyłącznie w sessionStorage.");
              }}
            >
              Zapisz konfigurację
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                clearPublishConfig();
                savePublishToken("");
                setGhMsg("Wyczyszczono konfigurację publikacji.");
              }}
            >
              Wyczyść
            </Button>
          </div>
          {ghMsg && <p className="text-mini text-emerald-300">{ghMsg}</p>}
          <p className="text-tiny text-slate-500">
            Publikacja nadpisań: GET sha + merge → PUT (komunikaty o 401/403/409 po polsku, timeout
            15 s). Token nigdy nie trafia do repo ani do localStorage.
          </p>
        </div>
      )}

      {role === "planner" && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
          <FieldLabel>Nadpisania tras (JSON)</FieldLabel>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                const file = loadOverridesFile();
                downloadText(
                  "nadpisania-tras.json",
                  JSON.stringify(file, null, 2),
                  "application/json",
                );
              }}
            >
              Eksport JSON
            </Button>
            <label className="ctl-h-9 flex cursor-pointer items-center gap-2 rounded-[8px] border border-white/15 bg-white/5 px-3 text-mini">
              Import JSON
              <input
                type="file"
                accept="application/json,.json"
                aria-label="Import nadpisań JSON"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const parsed = JSON.parse(await f.text()) as LineRouteOverridesFile;
                    if (parsed.version !== 1 || typeof parsed.overrides !== "object") {
                      setGhMsg("Nieprawidłowy plik nadpisań (oczekiwano wersji 1).");
                      return;
                    }
                    saveOverridesFile(parsed);
                    // Zaimportowane edycje przebiegów → do store, jeśli GTFS
                    // jest już wczytany (w przeciwnym razie wstrzyknie je
                    // ensureGtfsSeeded przy starcie).
                    const store = getGtfsStore();
                    if (store) applyShapeEdits(store);
                    const edits = Object.keys(parsed.shapeEdits ?? {}).length;
                    setGhMsg(
                      `Zaimportowano ${Object.keys(parsed.overrides).length} nadpisań${
                        edits ? ` i ${edits} edycji przebiegów` : ""
                      }.`,
                    );
                  } catch {
                    setGhMsg("Nie udało się sparsować pliku JSON.");
                  }
                }}
              />
            </label>
          </div>
          <p className="text-tiny text-slate-500">
            Nadpisania geometrii linii (klucze variant:*) — eksport/import do backupu lub przeglądu
            na innym urządzeniu.
          </p>
        </div>
      )}

      <p className="text-tiny text-slate-500">
        Informacje o aplikacji dostępne dla wszystkich; logowanie służbowe osobno.
      </p>
    </div>
  );
}
