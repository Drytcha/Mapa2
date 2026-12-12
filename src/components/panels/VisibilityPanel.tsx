import { useRolePreferences } from "../../lib/stores/rolePreferences";
import { FieldLabel } from "../UI";

export function VisibilityPanel() {
  const visibility = useRolePreferences((s) => s.visibility);
  const setVisibility = useRolePreferences((s) => s.setVisibility);
  const items: Array<{ key: keyof typeof visibility; label: string }> = [
    { key: "stops", label: "Przystanki" },
    { key: "buses", label: "Autobusy na żywo" },
    { key: "signals", label: "Sygnalizacja świetlna" },
    { key: "turnarounds", label: "Miejsca zawracania" },
    { key: "showDuty", label: "Kursówka na markerze" },
    { key: "showVehicleNo", label: "Numer wozu na markerze" },
    { key: "showSpeed", label: "Prędkość na markerze" },
  ];
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Widoczność na mapie</p>
      {items.map((item) => (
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
  );
}
