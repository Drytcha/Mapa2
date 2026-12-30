import { useCallback, useEffect, useState } from "react";
import { getStoredStaffSession } from "@/lib/auth";
import { formatVehicleNumber } from "@/lib/delay";
import { VEHICLE_ID_CORRECTIONS, setDynamicVehicleCorrections } from "@/lib/engine/fleetOperators";

interface VehicleNumberOverrideEntry {
  feedNumber: string;
  trueNumber: string;
  createdMs: number;
  updatedMs: number;
}

/**
 * Pobiera aktualną mapę korekt z serwera i stosuje ją od razu (ta sama
 * ścieżka, którą okresowo odświeża `gtfsRt.ts` przy pobieraniu floty).
 */
async function applyServerCorrections(): Promise<void> {
  try {
    const res = await fetch("/api/vehicle-corrections");
    if (res.ok) {
      setDynamicVehicleCorrections((await res.json()) as Record<string, unknown>);
    }
  } catch {
    // Korekty zastosują się przy następnym odświeżeniu floty.
  }
}

/**
 * Ręczne korekty numerów taborowych: numer z feedu (mapa) → prawdziwy
 * numer wozu z myBus. Zewnętrzny dostawca GPS pozamieniał nadajniki
 * między wozami, więc planista wpisuje znane zamiany tutaj; zapis trafia
 * do D1 i działa dla wszystkich użytkowników (wymaga zalogowania jako
 * planista/dyspozytor). Ręczna korekta wygrywa ze statyczną mapą w kodzie.
 */
export default function VehicleNumberOverrideEditor() {
  const [entries, setEntries] = useState<VehicleNumberOverrideEntry[]>([]);
  const [feedNumber, setFeedNumber] = useState("");
  const [trueNumber, setTrueNumber] = useState("");
  const [pair, setPair] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshList = useCallback(async () => {
    try {
      const res = await fetch("/api/vehicle-number-overrides");
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as unknown;
      const list = Array.isArray(data)
        ? data
        : ((data as { overrides?: unknown } | null)?.overrides ?? []);
      if (Array.isArray(list)) {
        setEntries(
          list.filter(
            (row): row is VehicleNumberOverrideEntry =>
              Boolean(row) &&
              typeof row === "object" &&
              typeof (row as VehicleNumberOverrideEntry).feedNumber === "string" &&
              typeof (row as VehicleNumberOverrideEntry).trueNumber === "string",
          ),
        );
      }
    } catch {
      // Lista dogra się przy następnym otwarciu panelu.
    }
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const authHeaders = (): Record<string, string> | null => {
    const session = getStoredStaffSession();
    return session ? { Authorization: `Bearer ${session.token}` } : null;
  };

  const save = async () => {
    const clean = (value: string) =>
      value
        .trim()
        .replace(/^#/, "")
        .trim()
        .replace(/^0+(?=\d)/, "");
    const feed = clean(feedNumber);
    const truth = clean(trueNumber);
    if (!feed || !truth || feed === truth) {
      setNotice("Podaj numer z feedu (mapy) i prawdziwy numer z myBus — muszą się różnić.");
      return;
    }
    const headers = authHeaders();
    if (!headers) {
      setNotice(
        "Zapis wymaga zalogowania jako planista/dyspozytor (Ustawienia) — wtedy korekta działa dla wszystkich użytkowników.",
      );
      return;
    }
    setBusy(true);
    try {
      const targets: Array<readonly [string, string]> = pair
        ? [
            [feed, truth],
            [truth, feed],
          ]
        : [[feed, truth]];
      for (const [from, to] of targets) {
        const res = await fetch("/api/vehicle-number-overrides", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ feedNumber: from, trueNumber: to }),
        });
        if (res.status === 401) {
          setNotice("Sesja wygasła — zaloguj się jako planista i spróbuj ponownie.");
          return;
        }
        if (!res.ok) {
          setNotice("Nie udało się zapisać korekty na serwerze.");
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          overrides?: VehicleNumberOverrideEntry[];
        } | null;
        if (Array.isArray(data?.overrides)) setEntries(data.overrides);
      }
      await applyServerCorrections();
      setNotice(
        pair
          ? `Zapisano zamianę numerów ${feed} ↔ ${truth} — mapa pokaże prawdziwe numery wszystkim użytkownikom.`
          : `Zapisano: wóz raportowany przez feed jako ${feed} będzie pokazywany jako prawdziwy ${truth}.`,
      );
      setFeedNumber("");
      setTrueNumber("");
    } catch {
      setNotice("Błąd sieci przy zapisie korekty.");
    } finally {
      setBusy(false);
    }
  };

  const removeEntry = async (entry: VehicleNumberOverrideEntry) => {
    const headers = authHeaders();
    if (!headers) {
      setNotice("Usunięcie wymaga zalogowania jako planista/dyspozytor (Ustawienia).");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(
        `/api/vehicle-number-overrides?feedNumber=${encodeURIComponent(entry.feedNumber)}`,
        { method: "DELETE", headers },
      );
      if (res.status === 401) {
        setNotice("Sesja wygasła — zaloguj się jako planista i spróbuj ponownie.");
        return;
      }
      if (!res.ok) {
        setNotice("Nie udało się usunąć korekty na serwerze.");
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        overrides?: VehicleNumberOverrideEntry[];
      } | null;
      if (Array.isArray(data?.overrides)) setEntries(data.overrides);
      else await refreshList();
      await applyServerCorrections();
      setNotice(
        `Usunięto korektę: numer z feedu ${entry.feedNumber} znów pokazuje ${entry.feedNumber}.`,
      );
    } catch {
      setNotice("Błąd sieci przy usuwaniu korekty.");
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    "ctl-h-7 w-full rounded-md border border-line bg-raised px-2 text-2sm font-semibold text-ink outline-none focus-within:border-brand/60";

  // Edytor widzą tylko zalogowani planiści/dyspozytorzy (jak oznaczenia
  // brygad); same korekty działają dla wszystkich użytkowników.
  if (!getStoredStaffSession()) return null;

  return (
    <section aria-label="Korekty numerów taborowych (feed → myBus)">
      <div className="text-2sm font-extrabold text-ink">Korekty numerów: feed → myBus</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <input
          type="text"
          value={feedNumber}
          onChange={(event) => setFeedNumber(event.target.value)}
          placeholder="Z feedu/mapy np. 27"
          aria-label="Numer raportowany przez feed (mapę)"
          autoComplete="off"
          inputMode="numeric"
          className={`${inputClass} w-36`}
        />
        <span aria-hidden="true" className="font-bold text-mute">
          →
        </span>
        <input
          type="text"
          value={trueNumber}
          onChange={(event) => setTrueNumber(event.target.value)}
          placeholder="Prawdziwy (myBus) np. 352"
          aria-label="Prawdziwy numer fizycznego wozu z myBus"
          autoComplete="off"
          inputMode="numeric"
          className={`${inputClass} w-40`}
        />
        <label className="inline-flex items-center gap-1 text-tiny font-semibold text-ink-soft">
          <input
            type="checkbox"
            checked={pair}
            onChange={(event) => setPair(event.target.checked)}
            className="ctl-h-4 w-4 accent-brand"
          />
          Para zamieniona (obie strony)
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void save()}
          className="ctl-h-7 inline-flex items-center justify-center rounded-md bg-brand px-2.5 text-2sm font-extrabold text-on-brand transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          Zapisz korektę
        </button>
      </div>
      <p className="mt-1 text-tiny leading-snug text-mute">
        Numer z feedu zostanie zamieniony na prawdziwy numer wozu z myBus we wszystkich widokach i
        dla wszystkich użytkowników. Korekta wygrywa ze statyczną mapą w kodzie. Zapis wymaga
        zalogowania jako planista/dyspozytor (Ustawienia).
      </p>
      {notice && (
        <p role="status" className="mt-1 text-tiny font-semibold text-brand-ink">
          {notice}
        </p>
      )}
      {entries.length > 0 && (
        <ul className="mt-1.5 max-h-36 space-y-1 overflow-y-auto">
          {entries.map((entry) => (
            <li
              key={entry.feedNumber}
              className="flex flex-wrap items-center gap-x-2 text-2sm text-ink-soft"
            >
              <span className="font-bold text-ink">
                {formatVehicleNumber(entry.feedNumber) || entry.feedNumber}
              </span>
              <span>
                naprawdę {formatVehicleNumber(entry.trueNumber) || entry.trueNumber}
                {VEHICLE_ID_CORRECTIONS[entry.feedNumber] ? " (nadpisuje statyczną)" : ""}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void removeEntry(entry)}
                aria-label={`Usuń korektę numeru ${entry.feedNumber} (prawdziwy ${entry.trueNumber})`}
                className="ctl-h-5 inline-flex items-center justify-center rounded border border-line bg-surface px-1.5 text-tiny font-bold text-mute transition-colors hover:border-red-400/60 hover:text-red-500 disabled:opacity-50"
              >
                Usuń
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
