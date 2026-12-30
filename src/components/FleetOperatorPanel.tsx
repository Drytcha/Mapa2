import { useMemo, useState } from "react";
import { BusFront, RotateCcw, Search } from "lucide-react";
import type { LiveBusVehicle, WalbrzychOperatorKey } from "@/lib/types";
import { OPERATOR_NAMES } from "@/lib/engine/fleetOperators";
import { OPERATOR_STYLES } from "@/lib/transit";
import { cn } from "@/utils/cn";
import { formatVehicleNumber } from "@/lib/delay";
import { CollapseToggle, FieldLabel, Pill } from "./UI";
import VehicleNumberOverrideEditor from "./VehicleNumberOverrideEditor";

/**
 * Przewoźnicy, których planista może przypisać ręcznie do wozu.
 * „Inny” celowo pominięty — ręczna zmiana ma sens tylko między dwiema
 * faktycznymi firmami; „Inny” zostaje jako wynik klasyfikacji automatycznej.
 */
const OPERATOR_OPTIONS: Array<{ key: WalbrzychOperatorKey; label: string; hint: string }> = [
  { key: "mzuk", label: "MZUK", hint: "numery 1–45, 201–204" },
  { key: "ska", label: "ŚKA", hint: "numery 3xx–5xx" },
];

interface FleetOperatorPanelProps {
  buses: LiveBusVehicle[];
  /** Uchwyt planisty — bez niego panel tylko pokazuje przypisania. */
  onSetOperator?: (vehicleId: string, key: WalbrzychOperatorKey | null) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

/**
 * Przewoźnik floty (MZUK / ŚKA) ustawiany z panelu planisty.
 *
 * Powód istnienia: do tej pory przewoźnika dało się zmienić **tylko** w karcie
 * autobusu na żywo, czyli po kliknięciu konkretnego wozu na mapie. Gdy lista
 * GPS jest pusta (albo karta jest zamknięta) planista nie miał żadnej drogi do
 * tej decyzji. Tutaj przypisanie jest zawsze pod ręką i widać wszystkie wozy
 * z ręcznym przypisaniem naraz.
 */
export default function FleetOperatorPanel({
  buses,
  onSetOperator,
  collapsed,
  onToggleCollapse,
}: FleetOperatorPanelProps) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  const manualCount = useMemo(
    () => buses.filter((bus) => bus.operatorSource === "manual").length,
    [buses],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return buses;
    return buses.filter((bus) => {
      const number = formatVehicleNumber(bus.vehicleId) || bus.vehicleId;
      return (
        number.toLowerCase().includes(needle) ||
        bus.vehicleId.toLowerCase().includes(needle) ||
        (bus.routeName ?? "").toLowerCase().includes(needle)
      );
    });
  }, [buses, query]);

  // Domyślnie lista pokazuje ręczne przypisania (to one wymagają uwagi) oraz
  // pierwsze wozy z GPS, żeby panel nie był pusty tuż po otwarciu.
  const visible = useMemo(() => {
    if (query.trim() || showAll) return filtered.slice(0, 40);
    const manual = filtered.filter((bus) => bus.operatorSource === "manual");
    const rest = filtered.filter((bus) => bus.operatorSource !== "manual");
    return [...manual, ...rest].slice(0, 8);
  }, [filtered, query, showAll]);

  const hiddenCount = Math.max(0, filtered.length - visible.length);

  return (
    <section
      className="overflow-hidden rounded-[16px] border border-line bg-surface shadow-[0_1px_2px_rgba(16,40,27,0.04)]"
      data-testid="fleet-operator-panel"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-brand-soft text-brand-ink">
            <BusFront className="h-3 w-3" strokeWidth={2.2} />
          </span>
          <h2 className="truncate text-body font-extrabold tracking-[-0.01em] text-ink">
            Przewoźnik wozów
          </h2>
          <Pill
            tone={manualCount ? "amber" : "neutral"}
            className="max-w-[150px] truncate text-tiny"
          >
            {manualCount ? `${manualCount} ręcznie` : `${buses.length} z GPS`}
          </Pill>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <CollapseToggle
            collapsed={collapsed}
            onToggle={onToggleCollapse}
            sectionName="Przewoźnik wozów"
          />
        </div>
      </div>

      {!collapsed && (
        <div className="px-3.5 pb-3 pt-2.5">
          <div className="flex items-start justify-between gap-2">
            <FieldLabel>Przypisanie firmy do numeru wozu</FieldLabel>
            {manualCount > 0 && onSetOperator && (
              <button
                type="button"
                onClick={() => {
                  for (const bus of buses) {
                    if (bus.operatorSource === "manual") onSetOperator(bus.vehicleId, null);
                  }
                }}
                className="flex shrink-0 items-center gap-1 text-tiny font-bold text-mute transition-colors hover:text-brand-ink"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Przywróć auto ({manualCount})
              </button>
            )}
          </div>

          {buses.length === 0 ? (
            <p className="mt-1.5 rounded-lg border border-dashed border-line bg-raised/60 px-2.5 py-2 text-tiny leading-snug text-mute">
              Brak wozów z GPS.
            </p>
          ) : (
            <>
              {buses.length > 8 && (
                <div className="relative mt-1.5">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-mute" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    aria-label="Szukaj wozu po numerze taborowym lub linii"
                    placeholder="Numer wozu lub linia…"
                    className="ctl-h-7 w-full rounded-lg border border-line bg-raised py-1 pl-7 pr-2 text-mini font-semibold text-ink placeholder:text-mute focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
                  />
                </div>
              )}

              {visible.length === 0 ? (
                <p className="mt-1.5 text-tiny font-semibold text-mute">
                  Żaden wóz nie pasuje do „{query.trim()}”.
                </p>
              ) : (
                <ul className="mt-1.5 flex flex-col gap-1">
                  {visible.map((bus) => (
                    <OperatorRow key={bus.vehicleId} bus={bus} onSetOperator={onSetOperator} />
                  ))}
                </ul>
              )}

              {(hiddenCount > 0 || showAll) && (
                <button
                  type="button"
                  onClick={() => setShowAll((value) => !value)}
                  className="mt-1.5 text-tiny font-bold text-brand-ink underline underline-offset-2"
                >
                  {showAll ? "Pokaż mniej" : `Pokaż wszystkie (${filtered.length})`}
                </button>
              )}
            </>
          )}

          <div className="mt-3 border-t border-line pt-2.5">
            <VehicleNumberOverrideEditor />
          </div>
        </div>
      )}
    </section>
  );
}

function OperatorRow({
  bus,
  onSetOperator,
}: {
  bus: LiveBusVehicle;
  onSetOperator?: (vehicleId: string, key: WalbrzychOperatorKey | null) => void;
}) {
  const number = formatVehicleNumber(bus.vehicleId) || bus.vehicleId;
  const line = bus.routeName?.trim();

  return (
    <li
      className="flex items-center gap-2 rounded-lg border border-line/70 bg-raised/50 px-2 py-1"
      data-testid={`operator-row-${bus.vehicleId}`}
    >
      <span className="metric grid ctl-h-6 min-w-[26px] shrink-0 place-items-center rounded bg-surface px-1 py-0.5 text-mini font-extrabold leading-tight text-ink ring-1 ring-line">
        {number}
      </span>
      <span className="min-w-0 flex-1 truncate text-tiny font-semibold text-mute">
        {line ? `linia ${line}` : "linia —"}
        {bus.operatorSource === "manual" && (
          <span className="ml-1 font-extrabold text-warning">· ręcznie</span>
        )}
      </span>
      <div className="flex shrink-0 items-center gap-0.5">
        {OPERATOR_OPTIONS.map((option) => {
          const active = bus.operatorKey === option.key;
          return (
            <button
              key={option.key}
              type="button"
              disabled={!onSetOperator}
              onClick={() => onSetOperator?.(bus.vehicleId, option.key)}
              aria-pressed={active}
              aria-label={`Ustaw ${OPERATOR_NAMES[option.key]} dla wozu ${number} (${option.hint})`}
              title={option.hint}
              style={
                active
                  ? {
                      background: OPERATOR_STYLES[option.key].bg,
                      color: OPERATOR_STYLES[option.key].fg,
                    }
                  : undefined
              }
              className={cn(
                "ctl-h-6 items-center rounded-md border px-1.5 py-0.5 text-mini font-extrabold leading-tight transition-colors disabled:opacity-50",
                active
                  ? "border-transparent"
                  : "border-line bg-surface text-ink-soft hover:bg-soft hover:text-ink",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </li>
  );
}
