import { useEffect, useRef, useState } from "react";
import { planJourneysFromBase } from "../../lib/engine/journeyPlannerCore";
import { ensureGtfsSeeded, getGtfsStore } from "../../lib/engine/gtfsStore";
import { geocode, reverseGeocode } from "../../lib/engine/geo";
import { serviceDateId, formatClock } from "../../lib/core/time";
import type { Journey, JourneyBusLeg } from "../../lib/types";
import { Button, EmptyState, FieldLabel } from "../UI";
import { MapPin, LocateFixed } from "lucide-react";

export function TripPlannerPanel({
  onPickOnMap,
  onShowJourney,
  userPos,
  pickedFromMap,
  onPickedApplied,
}: {
  onPickOnMap: (target: "from" | "to") => void;
  onShowJourney: (j: Journey) => void;
  /** Pozycja z automatycznego pytania o lokalizację przy starcie aplikacji. */
  userPos: { lat: number; lon: number } | null;
  /** Punkt kliknięty na mapie (Wybierz start/cel na mapie) — dopóki nieobsłużony. */
  pickedFromMap: { target: "from" | "to"; lat: number; lon: number; label?: string } | null;
  /** Po użyciu klikniętego punktu — wyczyść go w workspace. */
  onPickedApplied: () => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [fromCoord, setFromCoord] = useState<[number, number] | null>(null);
  const [toCoord, setToCoord] = useState<[number, number] | null>(null);
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Start „zablokowany" przez użytkownika (pisanie / wybór z mapy) —
  // auto-uzupełnienie lokalizacją już go nie nadpisuje.
  const startLockedRef = useRef(false);

  // Auto-start: aplikacja pyta o lokalizację przy starcie — gdy pozycja jest
  // znana, Start dojazdu wypełnia się sam (reverse geocode, przy braku sieci
  // etykieta „Moja lokalizacja”). Wyłącznie przy pustym, nieedytowanym polu.
  useEffect(() => {
    if (startLockedRef.current || !userPos || from || fromCoord) return;
    // Ref już przy starcie — przy StrictMode (dev) drugi bieg efektu nie
    // uruchamia drugiego reverse-geocode; pierwszy `.then` i tak zastosuje
    // wynik (setState po unmount to w React 18 bezpieczny no-op).
    startLockedRef.current = true;
    const { lat, lon } = userPos;
    void reverseGeocode(lat, lon)
      .catch(() => "Moja lokalizacja")
      .then((label) => {
        setFrom(label);
        setFromCoord([lat, lon]);
      });
  }, [userPos, from, fromCoord]);

  // Punkt wybrany na mapie (start/cel) — uzupełnij pole: przystanek niesie
  // własną nazwę (jak stara wersja), dla kliknięcia w samą mapę etykietę
  // odzyskujemy z reverse geocoding (przy padnięciu API zostają „lat, lon”).
  useEffect(() => {
    if (!pickedFromMap) return;
    const { target, lat, lon, label } = pickedFromMap;
    if (target === "from") startLockedRef.current = true;
    const fill = (text: string) => {
      if (target === "from") {
        setFrom(text);
        setFromCoord([lat, lon]);
      } else {
        setTo(text);
        setToCoord([lat, lon]);
      }
    };
    if (label) {
      fill(label);
    } else {
      void reverseGeocode(lat, lon)
        .catch(() => `${lat.toFixed(5)}, ${lon.toFixed(5)}`)
        .then(fill);
    }
    onPickedApplied();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onPickedApplied niestabilne (inline w App)
  }, [pickedFromMap]);

  const search = async () => {
    setLoading(true);
    setError(null);
    try {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store) {
        setError("Brak rozkładu GTFS.");
        setLoading(false);
        return;
      }
      let f = fromCoord;
      let t = toCoord;
      if (!f && from) {
        const r = await geocode(from);
        if (r[0]) f = [r[0].lat, r[0].lon];
      }
      if (!t && to) {
        const r = await geocode(to);
        if (r[0]) t = [r[0].lat, r[0].lon];
      }
      if (!f || !t) {
        setError("Nie znaleziono startu lub celu. Użyj wyszukiwarki lub kliknij na mapie.");
        setLoading(false);
        return;
      }
      const plan = planJourneysFromBase(store, {
        fromLat: f[0],
        fromLon: f[1],
        toLat: t[0],
        toLon: t[1],
        departMs: Date.now(),
        serviceDate: serviceDateId(Date.now()),
      });
      setJourneys(plan.journeys);
      if (plan.journeys.length === 0)
        setError("Brak połączeń w oknie 4 godzin. Spróbuj innej godziny.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Błąd planowania podróży.");
    } finally {
      setLoading(false);
    }
  };

  const pickMyLocation = (target: "from" | "to") => {
    if (!navigator.geolocation) return;
    const applyPos = async (lat: number, lon: number) => {
      const label = await reverseGeocode(lat, lon).catch(() => "Moja lokalizacja");
      if (target === "from") {
        setFrom(label);
        setFromCoord([lat, lon]);
      } else {
        setTo(label);
        setToCoord([lat, lon]);
      }
    };
    // maximumAge pozwala użyć ostatniego fixa z watchPosition; twardy timeout
    // + fallback do userPos — bez tego przy zawodnym GPS przycisk milczy.
    navigator.geolocation.getCurrentPosition(
      (pos) => void applyPos(pos.coords.latitude, pos.coords.longitude),
      () => {
        if (userPos) void applyPos(userPos.lat, userPos.lon);
      },
      { enableHighAccuracy: false, maximumAge: 30_000, timeout: 8_000 },
    );
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Wyznacz dojazd</p>
      <label className="flex flex-col gap-1">
        <FieldLabel>Start</FieldLabel>
        <div className="flex gap-1">
          <input
            value={from}
            onChange={(e) => {
              // Ręczna edycja kasuje koordynaty (inaczej tekst byłby
              // ignorowany na rzecz wcześniejszego wyboru/lokalizacji).
              startLockedRef.current = true;
              setFrom(e.target.value);
              setFromCoord(null);
            }}
            placeholder="np. Rynek"
            className="ctl-h-9 flex-1 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
            aria-label="Start podróży"
          />
          <Button
            variant="secondary"
            onClick={() => onPickOnMap("from")}
            aria-label="Wybierz start na mapie"
          >
            <MapPin size={16} />
          </Button>
          <Button
            variant="secondary"
            onClick={() => void pickMyLocation("from")}
            aria-label="Moja lokalizacja jako start"
          >
            <LocateFixed size={16} />
          </Button>
        </div>
      </label>
      <label className="flex flex-col gap-1">
        <FieldLabel>Cel</FieldLabel>
        <div className="flex gap-1">
          <input
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setToCoord(null);
            }}
            placeholder="np. Biały Kamień"
            className="ctl-h-9 flex-1 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
            aria-label="Cel podróży"
          />
          <Button
            variant="secondary"
            onClick={() => onPickOnMap("to")}
            aria-label="Wybierz cel na mapie"
          >
            <MapPin size={16} />
          </Button>
          <Button
            variant="secondary"
            onClick={() => void pickMyLocation("to")}
            aria-label="Moja lokalizacja jako cel"
          >
            <LocateFixed size={16} />
          </Button>
        </div>
      </label>
      <Button variant="primary" onClick={() => void search()} loading={loading}>
        Szukaj połączeń
      </Button>
      {error && <p className="text-mini text-amber-300">{error}</p>}
      {journeys.length === 0 && !error ? (
        <EmptyState
          title="Brak propozycji"
          hint="Wpisz start i cel, albo kliknij na mapie (Esc anuluje wybór)."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {journeys.map((j, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => onShowJourney(j)}
                className="w-full rounded-[10px] border border-white/10 bg-white/5 p-3 text-left hover:bg-white/10"
              >
                <p className="text-body font-semibold">
                  {formatClock(j.departMs)} → {formatClock(j.arriveMs)}
                </p>
                <p className="text-mini text-slate-400">
                  {j.legs
                    .filter((l): l is JourneyBusLeg => l.type === "bus")
                    .map((l) => l.line)
                    .join(" + ") || "pieszo"}{" "}
                  · {j.walkM} m chodzenia · {j.transfers} przesiadek
                </p>
                <p className="text-mini text-slate-300">
                  {j.legs.map((l) => `${l.from} → ${l.to}`).join(" · ")}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-tiny text-slate-500">
        Dojście piesze po sieci (OSRM foot), przesiadki ≤ 2, okno 4 h. Lista odświeża się co 30 s w
        pełnej wersji.
      </p>
    </div>
  );
}
