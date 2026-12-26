import assert from "node:assert/strict";
import React from "react";
import { DateTime } from "luxon";
import { renderToStaticMarkup } from "react-dom/server";
import DutyMileageCalculator from "../src/components/DutyMileageCalculator";
import MapInfoSidebar from "../src/components/MapInfoSidebar";
import { authenticateStaffCredentials, PlanistLoginDialog } from "../src/components/Modals";
import { summariseBrigade } from "../src/lib/brigadeMetrics";
import { WARSAW_ZONE } from "../src/lib/core/time";
import {
  calculateDutyWindowMileage,
  parseDutyWindowClock,
  resolveDutyWindowTimestamps,
} from "../src/lib/dutyWindowMileage";
import type { BrigadeItem, BrigadeTripView } from "../src/lib/engine/brigades";
import type { TripProgressProfile } from "../src/lib/engine/gtfsStore";
import { DEFAULT_VISIBILITY } from "../src/lib/visibility";

// 1. Uwierzytelnianie ról: Planista (admin / mzk007#) oraz Dyspozytor (dyspo / mzkdysp20)
assert.equal(
  authenticateStaffCredentials("admin", "mzk007#"),
  "planner",
  "konto admin loguje jako Planista",
);
assert.equal(
  authenticateStaffCredentials(" dyspo ", "mzkdysp20"),
  "dispatcher",
  "konto dyspo loguje jako Dyspozytor",
);
assert.equal(
  authenticateStaffCredentials("dyspo", "mzk007#"),
  null,
  "błędne hasło dyspozytora jest odrzucane",
);
assert.equal(
  authenticateStaffCredentials("admin", "mzkdysp20"),
  null,
  "krzyżowe hasła nie przechodzą",
);
assert.equal(authenticateStaffCredentials("traveler", ""), null, "puste dane są odrzucane");

// 2. Parsowanie godzin i doba komunikacyjna (w tym kursy po północy)
assert.equal(parseDutyWindowClock("06:30"), 390);
assert.equal(parseDutyWindowClock("0:05"), 5);
assert.equal(parseDutyWindowClock("24:45"), 1485);
assert.equal(parseDutyWindowClock("99:00"), null);
assert.equal(parseDutyWindowClock("12:60"), null);

const DATE_ID = "20261201";
const dayStartMs = DateTime.fromFormat(DATE_ID, "yyyyLLdd", {
  zone: WARSAW_ZONE,
})
  .startOf("day")
  .toMillis();

const minToMs = (minutes: number) => dayStartMs + minutes * 60_000;

const sampleTrips: BrigadeTripView[] = [
  {
    id: "trip-1",
    lineId: "2",
    destination: "Piaskowa Góra",
    length: 10_000, // 10,00 km
    startMs: minToMs(6 * 60), // 06:00
    endMs: minToMs(6 * 60 + 40), // 06:40
    firstStop: { id: "s1", name: "Sobięcin", lat: 50.758, lon: 16.245 },
    lastStop: { id: "s3", name: "Piaskowa Góra", lat: 50.808, lon: 16.28 },
    operatorKey: "mzuk",
    operatorLabel: "MZUK",
  },
  {
    id: "trip-2",
    lineId: "2",
    destination: "Sobięcin",
    length: 10_000, // 10,00 km
    startMs: minToMs(7 * 60), // 07:00
    endMs: minToMs(7 * 60 + 40), // 07:40
    firstStop: { id: "s3", name: "Piaskowa Góra", lat: 50.808, lon: 16.28 },
    lastStop: { id: "s1", name: "Sobięcin", lat: 50.758, lon: 16.245 },
    operatorKey: "mzuk",
    operatorLabel: "MZUK",
  },
  {
    id: "trip-night",
    lineId: "ZJAZD",
    destination: "Zajezdnia Ludowa",
    length: 4_000, // 4,00 km techniczny po północy (24:10 -> 24:30)
    startMs: minToMs(24 * 60 + 10),
    endMs: minToMs(24 * 60 + 30),
    firstStop: { id: "s1", name: "Sobięcin", lat: 50.758, lon: 16.245 },
    lastStop: { id: "s9", name: "Zajezdnia", lat: 50.79, lon: 16.275 },
    operatorKey: "mzuk",
    operatorLabel: "MZUK",
  },
];

// Profil przystankowy dla trip-1 (nierównomierne odcinki: 3 km w pierwsze 20 min, 7 km w kolejne 20 min)
const profiles = new Map<string, TripProgressProfile>([
  [
    "trip-1",
    {
      tripId: "trip-1",
      totalMeters: 10_000,
      stops: [
        {
          id: "s1",
          name: "Sobięcin",
          sequence: 1,
          arrivalMs: minToMs(360),
          departureMs: minToMs(360),
          cumulativeMeters: 0,
        },
        {
          id: "s2",
          name: "Plac Grunwaldzki",
          sequence: 2,
          arrivalMs: minToMs(380),
          departureMs: minToMs(380),
          cumulativeMeters: 3_000,
        },
        {
          id: "s3",
          name: "Piaskowa Góra",
          sequence: 3,
          arrivalMs: minToMs(400),
          departureMs: minToMs(400),
          cumulativeMeters: 10_000,
        },
      ],
    },
  ],
]);

// 3. Pełne okno dzienne 05:30 -> 08:00 (2 pełne kursy po 10 km = 20 km)
const morningFull = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "05:30",
  toClock: "08:00",
  trips: sampleTrips,
  profiles,
});
assert.ok(morningFull);
assert.equal(morningFull.revenueMeters, 20_000);
assert.equal(morningFull.technicalMeters, 0);
assert.equal(morningFull.totalMeters, 20_000);
assert.equal(morningFull.fullTripCount, 2);
assert.equal(morningFull.partialTripCount, 0);
assert.equal(morningFull.drivingMinutes, 80);

// 4. Częściowy wycinek po profilu przystanków: 06:00 -> 06:20 to dokładnie przystanek Plac Grunwaldzki = 3,00 km (a nie 5,00 km liniowo po czasie!)
const firstHalfByStopProfile = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "06:00",
  toClock: "06:20",
  trips: sampleTrips,
  profiles,
});
assert.ok(firstHalfByStopProfile);
assert.equal(firstHalfByStopProfile.totalMeters, 3_000);
assert.equal(firstHalfByStopProfile.partialTripCount, 1);
assert.equal(firstHalfByStopProfile.trips[0]?.toStopName, "Plac Grunwaldzki");

// 5. Interpolacja wewnątrz odcinka między przystankami: 06:20 -> 06:30 (połowa odcinka Plac Grunwaldzki -> Piaskowa Góra = 3500 m) + brak kolejnych kursów
const midSegment = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "06:20",
  toClock: "06:30",
  trips: sampleTrips,
  profiles,
});
assert.ok(midSegment);
assert.equal(midSegment.totalMeters, 3_500);

// 6. Przejście przez północ: 23:50 -> 00:40 obejmuje zjazd techniczny o 00:10-00:30 (24:10-24:30 doby komunikacyjnej) = 4,00 km technicznych
const crossMidnight = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "23:50",
  toClock: "00:40",
  trips: sampleTrips,
  profiles,
});
assert.ok(crossMidnight);
assert.equal(crossMidnight.crossesMidnight, true);
assert.equal(crossMidnight.technicalMeters, 4_000);
assert.equal(crossMidnight.revenueMeters, 0);
assert.equal(crossMidnight.totalMeters, 4_000);

// 7. Okno wpisane bezpośrednio po północy (00:10 -> 00:20) dla tej samej kursówki — połowa zjazdu nocnego = 2,00 km
const postMidnightSlice = resolveDutyWindowTimestamps(DATE_ID, "00:10", "00:20", sampleTrips);
assert.ok(postMidnightSlice);
assert.equal(postMidnightSlice.crossesMidnight, true);
const postMidnightCalc = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "00:10",
  toClock: "00:20",
  trips: sampleTrips,
  profiles,
});
assert.ok(postMidnightCalc);
assert.equal(postMidnightCalc.totalMeters, 2_000);

// 8. Okno w przerwie między kursami (06:45 -> 06:55) zwraca 0,00 km
const layoverOnly = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "06:45",
  toClock: "06:55",
  trips: sampleTrips,
  profiles,
});
assert.ok(layoverOnly);
assert.equal(layoverOnly.totalMeters, 0);
assert.equal(layoverOnly.trips.length, 0);

// 9. Renderowanie SSR widoku Dyspozytora, Planisty i Pasażera oraz samego Kalkulatora km
const noop = () => undefined;
const sampleDuty: BrigadeItem = {
  blockId: "2-01",
  number: "2-01",
  primaryLine: "2",
  lineIds: ["2"],
  tripCount: 3,
  firstDepartureMs: sampleTrips[0].startMs,
  lastArrivalMs: sampleTrips[2].endMs,
  firstStopName: "Sobięcin",
  lastStopName: "Zajezdnia",
  operatorKey: "mzuk",
  operatorLabel: "MZUK",
  metrics: summariseBrigade(sampleTrips),
  workSpans: ["06:00–24:30"],
  trips: sampleTrips,
};

const calculatorHtml = renderToStaticMarkup(
  <DutyMileageCalculator
    controlledDateId={DATE_ID}
    preloadedBrigades={[sampleDuty]}
    selectedBrigade={sampleDuty}
  />,
);
assert.match(calculatorHtml, /data-testid="duty-mileage-calculator"/);
assert.match(calculatorHtml, /data-testid="duty-mileage-select"/);
assert.match(calculatorHtml, /data-testid="duty-mileage-from"/);
assert.match(calculatorHtml, /data-testid="duty-mileage-to"/);
assert.match(calculatorHtml, /Brygada 2\/01/);

const baseSidebarProps = {
  open: true,
  showRail: true,
  onClose: noop,
  kursowkiOpen: false,
  linesOpen: false,
  onOpenKursowki: noop,
  onOpenLines: noop,
  onOpenPlanner: noop,
  onOpenMileage: noop,
  onOpenStaffLogin: noop,
  onRoleChange: noop,
  mapStopCount: 120,
  busLoading: false,
  onRefreshBusStops: noop,
  visibility: DEFAULT_VISIBILITY,
  onVisibilityChange: noop,
  signalCount: 0,
  turnaroundCount: 0,
  onFit: noop,
  locationStatus: "idle" as const,
  userLocation: null,
  followingUser: false,
  onLocate: noop,
  onRetryLocation: noop,
  onOpenTripPlanner: noop,
};

// Widok Dyspozytora: posiada odznakę Dyspozytor, Kalkulator km kursówki, Kursówki, przycisk wylogowania, ale NIE posiada Planera tras
const dispatcherHomeHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    role="dispatcher"
    isPlanner={false}
    isDispatcher={true}
    view="home"
  />,
);
assert.match(dispatcherHomeHtml, /data-testid="rail-mileage"/);
assert.match(dispatcherHomeHtml, /Kalkulator kilometrów kursówki/);
assert.match(dispatcherHomeHtml, /Dyspozytor · Wyloguj/);
assert.doesNotMatch(dispatcherHomeHtml, /data-testid="rail-planner"/);

// Widok pasażera: wiersz logowania służbowego MUSI być — w zainstalowanej
// aplikacji (PWA) nie ma paska adresu, więc `?planista=1` to ślepa uliczka.
const passengerHomeHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    role="passenger"
    isPlanner={false}
    isDispatcher={false}
    view="home"
  />,
);
assert.match(
  passengerHomeHtml,
  /data-testid="rail-staff-login"/,
  "pasażer widzi wejście do logowania służbowego",
);
assert.match(
  passengerHomeHtml,
  /aria-label="Logowanie służbowe \(Planista \/ Dyspozytor\)"/,
  "wejście ma nazwę dostępną (sama ikona bez etykiety byłaby nieczytelna)",
);
assert.doesNotMatch(
  passengerHomeHtml,
  /hasło|admin|mzk007/i,
  "wejście nie zdradza danych logowania",
);

// Otwarty widok kalkulatora w roli Dyspozytora
const dispatcherMileageHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    role="dispatcher"
    isPlanner={false}
    isDispatcher={true}
    view="mileage"
    mileageContent={
      <DutyMileageCalculator controlledDateId={DATE_ID} preloadedBrigades={[sampleDuty]} />
    }
  />,
);
assert.match(dispatcherMileageHtml, /data-view="mileage"/);
assert.match(dispatcherMileageHtml, /data-testid="duty-mileage-calculator"/);

// Widok Planisty: również posiada rail-mileage oraz skrót „Kalkulator km” w modułach planisty
const plannerHomeHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    role="planner"
    isPlanner={true}
    isDispatcher={false}
    view="home"
  />,
);
assert.match(plannerHomeHtml, /data-testid="rail-planner"/);
assert.match(plannerHomeHtml, /data-testid="rail-mileage"/);
assert.match(plannerHomeHtml, /Kalkulator kilometrów/);

// Widok Pasażera (Traveler): pełna izolacja — brak jakichkolwiek wzmianek o Planiście, Dyspozytorze, Kalkulatorze km czy logowaniu
const travelerHomeHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    role="traveler"
    isPlanner={false}
    isDispatcher={false}
    view="home"
  />,
);
// Pasażer nie widzi MODUŁÓW planisty. Samo wejście do logowania służbowego
// jest wyjątkiem: w PWA nie ma paska adresu, więc bez niego planista nie może
// się zalogować (decyzja z 2026-12-01, zgłoszenie użytkownika). Etykietę
// wejścia usuwamy przed sprawdzeniem, żeby nie myliła się z treścią panelu.
assert.match(travelerHomeHtml, /data-testid="rail-staff-login"/);
const travelerWithoutLoginLabel = travelerHomeHtml.replace(
  /(aria-label|title)="Logowanie służbowe[^"]*"/g,
  "",
);
assert.doesNotMatch(
  travelerWithoutLoginLabel,
  /Planista|Planer|Dyspozytor|Kalkulator km|Podróżny/i,
  "poza etykietą logowania pasażer nie widzi nic o planiście",
);
assert.doesNotMatch(travelerHomeHtml, /data-testid="rail-mileage"/);

// Okno logowania służbowego renderuje się poprawnie
const loginDialogHtml = renderToStaticMarkup(
  <PlanistLoginDialog open={true} onClose={noop} onSuccess={noop} />,
);
assert.match(loginDialogHtml, /Logowanie służbowe/);

console.log("dispatcher & duty window mileage tests passed");

const adjusted = calculateDutyWindowMileage({
  dateId: DATE_ID,
  fromClock: "06:00",
  toClock: "08:00",
  trips: sampleTrips,
  excluded: new Set(["trip-1"]),
});
assert.equal(adjusted?.totalMeters, 10000);
assert.deepEqual(
  adjusted?.trips.map((t) => t.tripId),
  ["trip-2"],
);
assert.equal(
  calculateDutyWindowMileage({
    dateId: DATE_ID,
    fromClock: "06:00",
    toClock: "08:00",
    trips: sampleTrips,
    excluded: new Set(["trip-1", "trip-2"]),
  })?.totalMeters,
  0,
);
const shortened = (fromClock: string) =>
  calculateDutyWindowMileage({
    dateId: DATE_ID,
    fromClock,
    toClock: "06:40",
    trips: sampleTrips,
    profiles,
    cutoffs: new Map([["trip-1", 2]]),
  });
assert.equal(shortened("06:00")?.totalMeters, 3000);
assert.equal(shortened("06:00")?.trips[0].toStopName, "Plac Grunwaldzki");
assert.equal(shortened("06:25")?.totalMeters, 0);
