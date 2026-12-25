import type { PunctualityBreakdown } from "@/lib/analyticsHistoryStore";
import { cn } from "@/utils/cn";
import { StatCard, StatsLegend } from "./StatsKit";

/**
 * Liczbowe i procentowe podsumowanie punktualności kursów.
 *
 * Pierwsze trzy wiersze tabeli są rozłączne (przyspieszenie powyżej 1 min,
 * punktualnie, opóźnienie powyżej 3 min) i sumują się do wszystkich kursów
 * z pomiarem. Wiersze „w tym powyżej …” są kumulatywne: kurs opóźniony
 * powyżej 20 min liczy się też powyżej 3, 5, 10 i 15 min, dlatego ich
 * procentów nie wolno sumować. Pasek nad tabelą pokazuje rozłączne pasma
 * wyznaczone tymi samymi progami (4–5, 6–10, 11–15, 16–20, powyżej 20 min).
 *
 * 2026-12 (wygląd): pasek rozkładu jest cieńszy i zaokrąglony, pod nim stoi
 * legenda z udziałami procentowymi (jak w aplikacjach komunikacji miejskiej),
 * a tabela progów została pod spodem jako dokładne źródło liczb.
 */
export default function PunctualityBreakdown({
  punctuality,
}: {
  punctuality: PunctualityBreakdown;
}) {
  const { measuredTrips, unmeasuredTrips, totalTrips } = punctuality;
  const pct = (count: number) => (measuredTrips ? Math.round((count / measuredTrips) * 100) : 0);
  const formatCount = (count: number) => count.toLocaleString("pl-PL");

  // Rozłączne pasma paska, wynikające z kumulatywnych progów tabeli.
  const bands = [
    {
      key: "earlyOver1",
      label: "Przyspieszenie powyżej 1 min",
      count: punctuality.earlyOver1Min,
      bar: "bg-green-800 dark:bg-green-400",
      color: "#15803d",
    },
    {
      key: "onTime",
      label: "Punktualnie",
      count: punctuality.onTime,
      bar: "bg-emerald-500",
      color: "#10b981",
    },
    {
      key: "late4to5",
      label: "Opóźnienie 4–5 min",
      count: Math.max(0, punctuality.lateOver3Min - punctuality.lateOver5Min),
      bar: "bg-amber-400",
      color: "#fbbf24",
    },
    {
      key: "late6to10",
      label: "Opóźnienie 6–10 min",
      count: Math.max(0, punctuality.lateOver5Min - punctuality.lateOver10Min),
      bar: "bg-orange-500",
      color: "#f97316",
    },
    {
      key: "late11to15",
      label: "Opóźnienie 11–15 min",
      count: Math.max(0, punctuality.lateOver10Min - punctuality.lateOver15Min),
      bar: "bg-red-500",
      color: "#ef4444",
    },
    {
      key: "late16to20",
      label: "Opóźnienie 16–20 min",
      count: Math.max(0, punctuality.lateOver15Min - punctuality.lateOver20Min),
      bar: "bg-red-700 dark:bg-red-400",
      color: "#b91c1c",
    },
    {
      key: "lateOver20",
      label: "Opóźnienie powyżej 20 min",
      count: punctuality.lateOver20Min,
      bar: "bg-red-900 dark:bg-red-300",
      color: "#7f1d1d",
    },
  ] as const;

  const rows = [
    {
      key: "earlyOver1",
      label: "Przyspieszenie powyżej 1 min",
      count: punctuality.earlyOver1Min,
      dot: "text-green-800 dark:text-green-400",
      cumulative: false,
    },
    {
      key: "onTime",
      label: "Punktualnie",
      count: punctuality.onTime,
      dot: "text-emerald-500",
      cumulative: false,
    },
    {
      key: "lateOver3",
      label: "Opóźnienie powyżej 3 min",
      count: punctuality.lateOver3Min,
      dot: "text-amber-500 dark:text-amber-400",
      cumulative: false,
    },
    {
      key: "lateOver5",
      label: "w tym powyżej 5 min opóźnienia",
      count: punctuality.lateOver5Min,
      dot: "text-orange-500",
      cumulative: true,
    },
    {
      key: "lateOver10",
      label: "w tym powyżej 10 min opóźnienia",
      count: punctuality.lateOver10Min,
      dot: "text-orange-600 dark:text-orange-400",
      cumulative: true,
    },
    {
      key: "lateOver15",
      label: "w tym powyżej 15 min opóźnienia",
      count: punctuality.lateOver15Min,
      dot: "text-red-500",
      cumulative: true,
    },
    {
      key: "lateOver20",
      label: "w tym powyżej 20 min opóźnienia",
      count: punctuality.lateOver20Min,
      dot: "text-red-700 dark:text-red-400",
      cumulative: true,
    },
  ] as const;

  return (
    <StatCard
      testId="analytics-delay-distribution"
      title="Punktualność kursów"
      subtitle={
        measuredTrips === 0
          ? undefined
          : `Pomiar: ${formatCount(measuredTrips)}${
              unmeasuredTrips > 0 ? ` · pominięto ${formatCount(unmeasuredTrips)}` : ""
            }.`
      }
    >
      {measuredTrips === 0 ? (
        <p className="text-2sm text-mute">
          Brak pomiarów{unmeasuredTrips > 0 ? ` (${formatCount(unmeasuredTrips)} bez pomiaru)` : ""}
          .
        </p>
      ) : (
        <>
          <div
            role="img"
            aria-label={bands
              .map((band) => `${band.label}: ${band.count} (${pct(band.count)}%)`)
              .join(", ")}
            className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-raised ring-1 ring-line/60 ring-inset"
          >
            {bands.map((band) =>
              band.count > 0 ? (
                <div
                  key={band.key}
                  title={`${band.label}: ${formatCount(band.count)} (${pct(band.count)}%)`}
                  style={{ width: `${(band.count / measuredTrips) * 100}%` }}
                  className={band.bar}
                />
              ) : null,
            )}
          </div>
          <StatsLegend
            className="mt-2.5"
            entries={bands.map((band) => ({
              key: band.key,
              label: band.label,
              color: band.color,
              note: `${pct(band.count)}%`,
            }))}
          />
          <div className="mt-3 overflow-x-auto">
            <table
              data-testid="analytics-punctuality-breakdown"
              className="w-full border-collapse text-left text-tiny text-ink-soft"
            >
              <thead>
                <tr className="text-tiny font-bold uppercase tracking-wider text-mute">
                  <th scope="col" className="border-b border-line/70 py-1.5 pr-2">
                    Kategoria
                  </th>
                  <th scope="col" className="border-b border-line/70 py-1.5 pr-2 text-right">
                    Kursy
                  </th>
                  <th scope="col" className="border-b border-line/70 py-1.5 text-right">
                    Udział
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.key}
                    className={cn(
                      "border-b border-line/40 last:border-0",
                      row.cumulative && "text-mute",
                    )}
                  >
                    <td className={cn("py-1.5 pr-2", row.cumulative && "pl-4")}>
                      <b aria-hidden="true" className={row.dot}>
                        ●
                      </b>{" "}
                      {row.label}
                    </td>
                    <td className="metric py-1.5 pr-2 text-right font-bold text-ink">
                      {formatCount(row.count)}
                    </td>
                    <td className="metric py-1.5 text-right font-bold text-ink">
                      {pct(row.count)}%
                    </td>
                  </tr>
                ))}
                <tr data-testid="analytics-punctuality-total" className="font-bold">
                  <td className="py-1.5 pr-2 text-ink">Wszystkie kursy</td>
                  <td className="metric py-1.5 pr-2 text-right text-ink">
                    {formatCount(totalTrips)}
                  </td>
                  <td className="metric py-1.5 text-right text-ink">100%</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-mini leading-relaxed text-mute">
            Ocena: ostatni zapisany pomiar opóźnienia kursu (nie tylko ostatni przystanek).
            Przyspieszenie: od 2 min przed czasem. Punktualnie: od 1 min przed do 3 min opóźnienia.
            Opóźnienie: od 4 min.
          </p>
          <p className="mt-2 text-mini leading-relaxed text-mute">
            Kumulatywne · procentów nie sumujemy. Udziały kategorii: kursy z pomiarem; „Wszystkie
            kursy” obejmuje też zapisy bez pomiaru.
          </p>
        </>
      )}
    </StatCard>
  );
}
