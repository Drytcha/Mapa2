import { createPortal } from "react-dom";
import { BusFront, Info } from "lucide-react";
import type { LiveBusVehicle } from "@/lib/types";
import { formatSpeed, formatVehicleNumber } from "@/lib/delay";
import { formatWarsawClock, formatWarsawShortDate } from "@/lib/core/time";
import { Dialog, ModalHeader } from "./Modals";

/**
 * Szczegółowe informacje o wybranym pojeździe.
 *
 * Okno jest osobnym widokiem, a nie kolejną zakładką karty kursu: pasażer
 * może sprawdzić dane taborowe bez utraty kontekstu przebiegu kursu.
 */
export default function BusInfoDialog({
  open,
  bus,
  destination,
  duty,
  delayDescription,
  onClose,
}: {
  open: boolean;
  bus: LiveBusVehicle;
  destination: string;
  duty: string;
  delayDescription: string;
  onClose: () => void;
}) {
  const vehicleNumber = formatVehicleNumber(bus.vehicleId);
  const lastGps =
    Number.isFinite(bus.timestamp) && bus.timestamp > 0
      ? `${formatWarsawShortDate(bus.timestamp)}, ${formatWarsawClock(bus.timestamp)}`
      : "Brak danych";
  const rows: Array<[string, string]> = [
    ["Numer taborowy", vehicleNumber || "Brak danych"],
    ["Model", bus.model?.trim() || "Brak danych"],
    ["Przewoźnik", bus.operatorName?.trim() || "Brak danych"],
    ["Linia", bus.routeName?.trim() || "Brak danych"],
    ["Brygada / kursówka", duty || "Brak danych"],
    ["Kierunek", destination || "Brak danych"],
    [
      "Prędkość",
      typeof bus.speedKmh === "number" && Number.isFinite(bus.speedKmh)
        ? formatSpeed(bus.speedKmh)
        : "Brak danych",
    ],
    ["Punktualność", delayDescription || "Brak danych"],
    ["Ostatnia pozycja GPS", lastGps],
  ];

  const dialog = (
    <Dialog
      open={open}
      onClose={onClose}
      label={`Informacje o autobusie ${vehicleNumber || bus.vehicleId}`}
      className="max-w-[540px]"
    >
      <ModalHeader
        eyebrow="GPS na żywo"
        title="Informacje o autobusie"
        subtitle={vehicleNumber ? `Autobus ${vehicleNumber}` : "Wybrany pojazd"}
        onClose={onClose}
        icon={<BusFront className="h-4 w-4" strokeWidth={2.1} />}
      />
      <div data-testid="bus-info-panel" className="scroll-area max-h-[70dvh] overflow-y-auto p-4">
        <div className="mb-3 flex items-start gap-2 rounded-lg bg-brand-soft/70 px-3 py-2 text-tiny leading-snug text-brand-ink">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <p>Dane pojazdu i ostatnia znana pozycja GPS. Godziny są podane w czasie polskim.</p>
        </div>
        <dl className="grid gap-2 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="rounded-lg border border-line bg-raised/60 px-3 py-2">
              <dt className="text-tiny font-extrabold uppercase tracking-[0.12em] text-mute">
                {label}
              </dt>
              <dd className="mt-1 break-words text-2sm font-bold leading-snug text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
  if (!open) return null;
  // Karta autobusu ma animację i overflow-hidden. Portal zapewnia, że modal
  // jest względem viewportu, a nie względem dolnej szuflady na telefonie.
  if (typeof document === "undefined") return dialog;
  return createPortal(dialog, document.body);
}
