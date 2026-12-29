import { useEffect, useMemo, useState } from "react";
import { onRuntimeEvent } from "@/lib/core/runtimeHub";
import { formatDutyCode } from "@/lib/core/text";
import {
  listBrigadeOperatorOverrides,
  pushBrigadeOperatorOverrideRemovalToServer,
  pushBrigadeOperatorOverrideToServer,
  refreshBrigadeOperatorOverridesFromServer,
  removeBrigadeOperatorOverride,
  setBrigadeOperatorOverride,
  type BrigadeOperatorKey,
} from "@/lib/engine/brigadeOperatorOverrides";

interface Props {
  /** Wybrany dzień panelu („YYYYMMDD") — sugerowana data obowiązywania oznaczenia. */
  dateId: string;
  /** Kody brygad widoczne dla wybranego dnia (podpowiedzi do pola brygady). */
  brigadeCodes?: readonly string[];
}

const OPERATOR_LABELS: Record<BrigadeOperatorKey, string> = {
  mzuk: "MZUK",
  ska: "ŚKA",
};

function dateIdToInputValue(dateId: string): string {
  const digits = dateId.replace(/\D/g, "");
  return /^\d{8}$/.test(digits)
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
    : "";
}

/**
 * Oznaczanie „ta brygada od tej daty należy do tej firmy" (panel brygad).
 * Zapis działa od razu lokalnie, a po zalogowaniu jako planista jest też
 * udostępniany wszystkim użytkownikom (serwer Workera) — dzięki temu
 * oznaczenie i liczenie brygad są spójne między urządzeniami. Wygrywa
 * z automatycznym przypisaniem z paczek GTFS dla dni od podanej daty;
 * wcześniejsze dni zostają przy automacie. Pełna logika:
 * `brigadeOperatorOverrides.ts`.
 */
export default function BrigadeOperatorOverrideEditor({ dateId, brigadeCodes = [] }: Props) {
  const [brigade, setBrigade] = useState("");
  const [operator, setOperator] = useState<BrigadeOperatorKey>("ska");
  const [fromDate, setFromDate] = useState(() => dateIdToInputValue(dateId));
  const [notice, setNotice] = useState<string | null>(null);
  const [overrides, setOverrides] = useState(listBrigadeOperatorOverrides);

  useEffect(() => {
    setFromDate(dateIdToInputValue(dateId));
  }, [dateId]);

  // Świeże oznaczenia współdzielone przy otwarciu panelu (poza tym odświeża
  // je cyklicznie pobieranie floty w `gtfsRt.ts`).
  useEffect(() => {
    void refreshBrigadeOperatorOverridesFromServer(true);
  }, []);

  useEffect(
    () =>
      onRuntimeEvent("brigades:operator-overrides-updated", () => {
        setOverrides(listBrigadeOperatorOverrides());
      }),
    [],
  );

  const suggestions = useMemo(
    () => [...new Set(brigadeCodes.map((code) => formatDutyCode(code, "/")))].sort().slice(0, 300),
    [brigadeCodes],
  );

  const save = async () => {
    try {
      setBrigadeOperatorOverride(brigade, operator, fromDate);
      const code = formatDutyCode(brigade, "/");
      const shared = await pushBrigadeOperatorOverrideToServer({ brigade, fromDate, operator });
      setNotice(
        shared
          ? `Zapisano i udostępniono wszystkim: brygada ${code} należy do firmy ${OPERATOR_LABELS[operator]} od ${fromDate}.`
          : `Zapisano w tej przeglądarce: brygada ${code} należy do firmy ${OPERATOR_LABELS[operator]} od ${fromDate}. Aby widzieli to wszyscy, zaloguj się jako planista (Ustawienia) i zapisz ponownie.`,
      );
      setBrigade("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie udało się zapisać oznaczenia.");
    }
  };

  const remove = async (entryBrigade: string, entryFromDate: string) => {
    removeBrigadeOperatorOverride(entryBrigade, entryFromDate);
    const shared = await pushBrigadeOperatorOverrideRemovalToServer(entryBrigade, entryFromDate);
    setNotice(
      shared
        ? "Usunięto oznaczenie (także dla wszystkich użytkowników)."
        : "Usunięto oznaczenie z tej przeglądarki. Aby usunąć je wszędzie, zaloguj się jako planista i usuń ponownie.",
    );
  };

  const inputClass =
    "ctl-h-7 rounded-md border border-line bg-raised px-2 text-2sm font-semibold text-ink outline-none focus-within:border-brand/60";

  return (
    <section
      aria-label="Oznaczenie firmy brygady od dnia"
      className="shrink-0 rounded-md border border-line bg-raised p-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-2sm font-extrabold text-ink">Firma brygady od dnia</span>
        <input
          type="text"
          value={brigade}
          onChange={(event) => setBrigade(event.target.value)}
          placeholder="Brygada np. 20/01"
          aria-label="Numer brygady"
          list="brigade-operator-codes"
          autoComplete="off"
          className={`${inputClass} w-32`}
        />
        <datalist id="brigade-operator-codes">
          {suggestions.map((code) => (
            <option key={code} value={code} />
          ))}
        </datalist>
        <select
          value={operator}
          onChange={(event) => setOperator(event.target.value as BrigadeOperatorKey)}
          aria-label="Firma"
          className={`${inputClass} w-24`}
        >
          <option value="ska">ŚKA</option>
          <option value="mzuk">MZUK</option>
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(event) => setFromDate(event.target.value)}
          aria-label="Data obowiązywania od"
          className={inputClass}
        />
        <button
          type="button"
          onClick={() => void save()}
          className="ctl-h-7 inline-flex items-center justify-center rounded-md bg-brand px-2.5 text-2sm font-extrabold text-on-brand transition-opacity hover:opacity-90"
        >
          Zapisz od tej daty
        </button>
      </div>
      <p className="mt-1 text-tiny text-mute">
        Od wybranej daty ta brygada liczy się jako wybrana firma — także w liczeniu i eksporcie CSV
        (wcześniejsze dni bez zmian). Oznaczenie wygrywa z automatycznym przypisaniem z paczek GTFS
        i jest współdzielone między użytkownikami (zapis na serwerze wymaga zalogowania jako
        planista; bez niego działa tylko w tej przeglądarce).
      </p>
      {notice && (
        <p role="status" className="mt-1 text-tiny font-semibold text-brand-ink">
          {notice}
        </p>
      )}
      {overrides.length > 0 && (
        <ul className="mt-1.5 max-h-36 space-y-1 overflow-y-auto">
          {overrides.map((entry) => (
            <li
              key={`${entry.brigade}|${entry.fromDate}`}
              className="flex flex-wrap items-center gap-x-2 text-2sm text-ink-soft"
            >
              <span className="font-bold text-ink">{formatDutyCode(entry.brigade, "/")}</span>
              <span>
                {OPERATOR_LABELS[entry.operator]} od {entry.fromDate}
              </span>
              <button
                type="button"
                onClick={() => void remove(entry.brigade, entry.fromDate)}
                aria-label={`Usuń oznaczenie brygady ${formatDutyCode(entry.brigade, "/")} od ${entry.fromDate}`}
                className="ctl-h-5 inline-flex items-center justify-center rounded border border-line bg-surface px-1.5 text-tiny font-bold text-mute transition-colors hover:border-red-400/60 hover:text-red-500"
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
