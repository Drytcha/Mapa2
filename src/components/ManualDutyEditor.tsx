import { useMemo, useState } from "react";
import { suggestDutyWindows, type DutyConnection } from "@/lib/engine/dutySuggestions";
import { formatBrigadeClock, type BrigadeItem, type BrigadeTripView } from "@/lib/engine/brigades";
import {
  applyManualAssignments,
  manualAssignment,
  type ManualDutyAssignment,
} from "@/lib/engine/manualDutyAssignments";

function ConnectionDetail({
  connection: c,
  side,
}: {
  connection: DutyConnection;
  side: "Przed" | "Po";
}) {
  const minutes = Math.floor(c.gapMs / 60_000);
  const location = c.sameStop
    ? "ten sam przystanek"
    : `${c.from.id && c.to.id ? "różne przystanki" : "nieustalona zgodność przystanków"}: ${c.from.name}${c.from.id ? ` (${c.from.id})` : ""} → ${c.to.name}${c.to.id ? ` (${c.to.id})` : ""}`;
  return (
    <p className="text-tiny text-mute">
      {side}: {c.neighbor.lineId} {formatBrigadeClock(c.neighbor.startMs)}–
      {formatBrigadeClock(c.neighbor.endMs)} · przerwa {minutes} min · {location}
      {!c.sameStop && c.distanceMeters !== null
        ? ` (~${(c.distanceMeters / 1000).toFixed(1)} km w linii prostej)`
        : ""}
    </p>
  );
}

export default function ManualDutyEditor({
  items,
  assignments,
  onSave,
}: {
  items: BrigadeItem[];
  assignments: ManualDutyAssignment[];
  onSave: (next: ManualDutyAssignment[]) => boolean;
}) {
  const [targetNumber, setTargetNumber] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [suggestedTripKey, setSuggestedTripKey] = useState("");
  const resolved = useMemo(() => applyManualAssignments(items, assignments), [items, assignments]);
  const duties = useMemo(() => resolved.items.filter((item) => !item.unassigned), [resolved]);
  const target = duties.find((item) => item.number === targetNumber);
  const loose = resolved.items
    .flatMap((item) => (item.unassigned ? item.trips : []))
    .filter((trip) =>
      `${trip.lineId} ${trip.firstStop.name} ${trip.lastStop.name} ${formatBrigadeClock(trip.startMs)}`
        .toLocaleLowerCase("pl")
        .includes(query.toLocaleLowerCase("pl").trim()),
    );

  const suggestedTrip = loose.find((trip) => `${trip.id}|${trip.startMs}` === suggestedTripKey);
  const suggestions = useMemo(
    () => (suggestedTrip ? suggestDutyWindows(suggestedTrip, duties) : []),
    [suggestedTrip, duties],
  );

  const assign = (trip: BrigadeTripView, dutyNumber: string) => {
    if (!dutyNumber) {
      setError("Najpierw wybierz brygadę.");
      return;
    }
    const next = [...assignments, manualAssignment(trip, dutyNumber)];
    const check = applyManualAssignments(items, next);
    if (check.rejected.some((entry) => entry === next[next.length - 1])) {
      setError(
        "Nie można przypisać kursu: nachodzi na inny kurs tej brygady albo dane kursu są niejednoznaczne.",
      );
      return;
    }
    if (!onSave(next)) {
      setError("Nie udało się zapisać szkicu w tej przeglądarce.");
      return;
    }
    setError("");
  };

  return (
    <section
      data-testid="manual-duty-editor"
      className="m-2 max-h-[50dvh] shrink-0 overflow-y-auto rounded-xl border border-brand/30 bg-surface p-3 text-2sm"
    >
      <h3 className="font-extrabold text-ink">Ręczne przypisywanie kursów</h3>
      <p className="mt-1 text-tiny leading-relaxed text-mute">
        Szkic planisty jest zapisywany tylko w tej przeglądarce, dla wybranej daty. Nie zmienia
        oficjalnego GTFS, danych GPS, widoku pasażera ani eksportów PDF. Kursy zachowują godziny i
        są sortowane automatycznie.
      </p>
      {error && (
        <p role="alert" className="mt-2 rounded bg-warning-soft p-2 text-warning">
          {error}
        </p>
      )}
      {resolved.rejected.length > 0 && (
        <p role="status" className="mt-2 text-warning">
          Nie zastosowano {resolved.rejected.length} zapisanych zmian: kurs lub brygada zmieniły się
          albo występuje konflikt. Usuń je lub sprawdź rozkład.
        </p>
      )}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <h4 className="font-bold text-ink">Kursy bez brygady ({loose.length})</h4>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtruj linię, godzinę lub przystanek"
            aria-label="Filtruj nieprzypisane kursy"
            className="mt-1 w-full rounded border border-line bg-raised p-2 text-ink"
          />
          <div className="mt-2 max-h-80 overflow-y-auto rounded border border-line">
            {loose.length === 0 && <p className="p-2 text-mute">Brak kursów dla tego filtra.</p>}
            {loose.map((trip) => (
              <div
                key={`${trip.id}|${trip.startMs}`}
                draggable
                onDragStart={(event) => {
                  setSuggestedTripKey(`${trip.id}|${trip.startMs}`);
                  event.dataTransfer.setData("text/plain", trip.id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                className="flex flex-wrap items-center gap-2 border-b border-line p-2 last:border-0"
                data-testid="unassigned-course"
              >
                <span className="min-w-0 flex-1">
                  <strong>
                    {trip.lineId} · {formatBrigadeClock(trip.startMs)}–
                    {formatBrigadeClock(trip.endMs)}
                  </strong>
                  <span className="block text-tiny text-mute">
                    {trip.firstStop.name} → {trip.lastStop.name}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSuggestedTripKey(`${trip.id}|${trip.startMs}`);
                    setError("");
                  }}
                  aria-pressed={suggestedTripKey === `${trip.id}|${trip.startMs}`}
                  className="rounded border border-brand/30 bg-brand-soft px-2 py-1 font-bold text-brand-ink"
                >
                  Podpowiedzi
                </button>
                <button
                  type="button"
                  onClick={() => assign(trip, targetNumber)}
                  className="rounded bg-brand px-2 py-1 font-bold text-on-brand"
                  aria-label={`Przypisz kurs ${trip.lineId} ${formatBrigadeClock(trip.startMs)} do wybranej brygady`}
                >
                  Przypisz →
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0">
          {suggestedTrip && (
            <div
              className="mb-3 rounded border border-brand/30 bg-brand-soft/30 p-2"
              data-testid="duty-suggestions"
            >
              <h4 className="font-extrabold text-ink">
                Możliwe okna: {suggestedTrip.lineId} · {formatBrigadeClock(suggestedTrip.startMs)}–
                {formatBrigadeClock(suggestedTrip.endMs)}
              </h4>
              <p className="mt-1 text-tiny text-mute">
                Tylko brak nakładania się w czasie, nie potwierdzenie brygady. Kolejność: okno
                między kursami, zgodne przystanki, krótsze przerwy. Sprawdź dojazd, postoje i
                przewoźnika — odległość nie jest czasem przejazdu.
              </p>
              <div className="mt-2 max-h-60 overflow-y-auto">
                {suggestions.length === 0 && (
                  <p className="text-tiny text-mute">Brak możliwego okna w dostępnych brygadach.</p>
                )}
                {suggestions.map((suggestion) => (
                  <div key={suggestion.duty.blockId} className="border-t border-line py-2">
                    <div className="flex items-center gap-2">
                      <strong className="flex-1 text-ink">
                        {suggestion.duty.number.replace("-", "/")} · {suggestion.duty.operatorLabel}{" "}
                        ·{" "}
                        {suggestion.before && suggestion.after
                          ? "między kursami"
                          : suggestion.before
                            ? "po ostatnim kursie"
                            : "przed pierwszym kursem"}
                      </strong>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetNumber(suggestion.duty.number);
                          setError("");
                        }}
                        className="rounded border border-brand/30 px-2 py-1 text-tiny font-bold text-brand-ink"
                      >
                        Wybierz
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetNumber(suggestion.duty.number);
                          assign(suggestedTrip, suggestion.duty.number);
                        }}
                        className="rounded bg-brand px-2 py-1 text-tiny font-bold text-on-brand"
                      >
                        Przypisz
                      </button>
                    </div>
                    {suggestion.before && (
                      <ConnectionDetail connection={suggestion.before} side="Przed" />
                    )}
                    {suggestion.after && (
                      <ConnectionDetail connection={suggestion.after} side="Po" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <label className="block font-bold text-ink" htmlFor="manual-duty-target">
            Brygada docelowa
          </label>
          <select
            id="manual-duty-target"
            value={targetNumber}
            onChange={(event) => {
              setTargetNumber(event.target.value);
              setError("");
            }}
            className="mt-1 w-full rounded border border-line bg-raised p-2 text-ink"
          >
            <option value="">Wybierz brygadę</option>
            {duties.map((item) => (
              <option key={item.blockId} value={item.number}>
                {item.number.replace("-", "/")} · {item.operatorLabel}
              </option>
            ))}
          </select>
          <div
            data-testid="manual-duty-drop-zone"
            onDragOver={(event) => {
              if (target) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDragging(true);
              }
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const id = event.dataTransfer.getData("text/plain");
              const matches = loose.filter((trip) => trip.id === id);
              if (matches.length === 1) assign(matches[0], targetNumber);
              else setError("Nie można jednoznacznie ustalić kursu.");
            }}
            className={`mt-2 max-h-80 overflow-y-auto rounded border border-dashed p-2 ${dragging ? "border-brand bg-brand-soft" : "border-line"}`}
          >
            <p className="text-tiny text-mute">
              {target
                ? "Przeciągnij tutaj kurs lub użyj przycisku Przypisz. Godziny nie zmienią się."
                : "Wybierz brygadę, aby zobaczyć jej kursy."}
            </p>
            {target?.trips.map((trip) => (
              <div
                key={`${trip.id}|${trip.startMs}`}
                className="border-b border-line py-1.5 last:border-0"
              >
                <strong>
                  {formatBrigadeClock(trip.startMs)}–{formatBrigadeClock(trip.endMs)} ·{" "}
                  {trip.lineId}
                </strong>{" "}
                <span className="text-mute">
                  {trip.firstStop.name} → {trip.lastStop.name}
                </span>
                {trip.manualAssignment && (
                  <span className="ml-1 font-bold text-brand-ink">ręcznie</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {assignments.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <h4 className="font-bold text-ink">Zapisane zmiany</h4>
          {assignments.map((entry, index) => (
            <div
              key={`${entry.tripId}|${index}`}
              className="flex items-center gap-2 py-1 text-tiny"
            >
              <span className="flex-1">
                {entry.lineId} · {formatBrigadeClock(entry.startMs)} →{" "}
                {entry.duty.replace("-", "/")}{" "}
                {resolved.rejected.includes(entry) ? "· nie zastosowano" : "· ręcznie"}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (!onSave(assignments.filter((_, i) => i !== index)))
                    setError("Nie udało się zapisać zmiany.");
                  else setError("");
                }}
                className="font-bold text-brand-ink underline"
              >
                Cofnij
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
