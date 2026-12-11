import { useRolePreferences, TEXT_SCALES, type TextScale } from "../../lib/stores/rolePreferences";
import type { AppRole, MapStyle } from "../../lib/types";
import { Button, FieldLabel } from "../UI";
import { APP_NAME, APP_TAGLINE, APP_VERSION } from "../../config/branding";
import { clearAllLocalData } from "../../lib/core/storage";

export function SettingsPanel({
  onRoleChange,
}: {
  onRoleChange: (r: AppRole, msg: string) => void;
}) {
  const role = useRolePreferences((s) => s.role);
  const theme = useRolePreferences((s) => s.theme);
  const mapStyle = useRolePreferences((s) => s.mapStyle);
  const textScale = useRolePreferences((s) => s.textScale);
  const setRole = useRolePreferences((s) => s.setRole);
  const setTheme = useRolePreferences((s) => s.setTheme);
  const setMapStyle = useRolePreferences((s) => s.setMapStyle);
  const setTextScale = useRolePreferences((s) => s.setTextScale);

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
          Tryb demonstracyjny ról — bez prawdziwych haseł w kodzie. W wersji produkcyjnej role
          potwierdza Worker.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <FieldLabel>Rola</FieldLabel>
        <div className="flex gap-2">
          <Button
            variant={role === "traveler" ? "primary" : "secondary"}
            onClick={() => changeRole("traveler")}
          >
            Pasażer
          </Button>
          <Button
            variant={role === "dispatcher" ? "primary" : "secondary"}
            onClick={() => changeRole("dispatcher")}
          >
            Dyspozytor
          </Button>
          <Button
            variant={role === "planner" ? "primary" : "secondary"}
            onClick={() => changeRole("planner")}
          >
            Planista
          </Button>
        </div>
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
      <Button
        variant="secondary"
        onClick={() => {
          clearAllLocalData();
          location.reload();
        }}
      >
        Wyczyść dane lokalne
      </Button>
      <p className="text-tiny text-slate-500">
        Informacje o aplikacji dostępne dla wszystkich; logowanie służbowe osobno.
      </p>
    </div>
  );
}
