import { simulationLeg, type SimMode } from "../courseSimulation";
import { useSimulationWakeLock } from "./useSimulationWakeLock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KursowkaShapeOverlay, MapHandle } from "@/components/MapView";
import {
  buildCourseNavRoute,
  projectGpsOntoCourse,
  evaluateCourseNavigation,
  type CourseNavRoute,
} from "@/lib/courseNavigation";
import type { LocationStatus, UserLocation } from "@/lib/useUserLocation";

export function useCourseNavigation({
  userLocation,
  locationStatus,
  startLocation,
  stopNavigation,
  onClearBusAndCourseTarget,
  onCollapseMobileDrawers,
  mapRef,
  showToast,
}: {
  userLocation: UserLocation | null;
  locationStatus: LocationStatus;
  startLocation: () => void;
  stopNavigation: () => void;
  onClearBusAndCourseTarget: () => void;
  onCollapseMobileDrawers: () => void;
  mapRef: React.RefObject<MapHandle | null>;
  showToast: (message: string) => void;
}) {
  const [courseNavRoute, setCourseNavRoute] = useState<CourseNavRoute | null>(null);
  const [courseNavMode, setCourseNavMode] = useState<"gps" | "sim">("gps");
  const [courseNavSimMeters, setCourseNavSimMeters] = useState(0);
  const [courseNavSimPlaying, setCourseNavSimPlaying] = useState(false);
  const [courseNavSimSpeed, setCourseNavSimSpeed] = useState(1);
  useSimulationWakeLock(Boolean(courseNavRoute && courseNavMode === "sim" && courseNavSimPlaying));
  const [courseNavStartedAt, setCourseNavStartedAt] = useState<number>(() => Date.now());
  const [courseNavPunctualityMode, setCourseNavPunctualityMode] = useState<"schedule" | "relative">(
    "schedule",
  );
  const [courseNavManualStopOffset, setCourseNavManualStopOffset] = useState(0);
  const [courseNavFollowCamera, setCourseNavFollowCamera] = useState(true);
  const [dwell, setDwell] = useState(false);
  const courseNavPrevAlongRef = useRef(0);

  const stopCourseNavigation = useCallback(() => {
    setCourseNavRoute(null);
    setCourseNavSimPlaying(false);
    setCourseNavSimMeters(0);
    setCourseNavManualStopOffset(0);
    courseNavPrevAlongRef.current = 0;
  }, []);

  const startCourseNavigation = useCallback(
    (
      source: KursowkaShapeOverlay | NonNullable<KursowkaShapeOverlay["course"]>,
      forceSim = false,
    ) => {
      setDwell(false);
      const built = buildCourseNavRoute(source);
      if (!built) {
        showToast("Brak geometrii trasy do uruchomienia nawigacji.");
        return;
      }
      stopNavigation();
      onClearBusAndCourseTarget();
      courseNavPrevAlongRef.current = 0;
      setCourseNavManualStopOffset(0);
      setCourseNavSimMeters(0);
      const now = Date.now();
      setCourseNavStartedAt(now);
      setCourseNavFollowCamera(true);

      const withinScheduleWindow =
        built.startMs !== null &&
        built.endMs !== null &&
        now >= built.startMs - 45 * 60_000 &&
        now <= built.endMs + 45 * 60_000;
      setCourseNavPunctualityMode(withinScheduleWindow ? "schedule" : "relative");

      const simulationOnly = !("tripId" in source) && source.simulationOnly === true;
      const gpsUnavailable =
        forceSim ||
        simulationOnly ||
        locationStatus === "denied" ||
        locationStatus === "unavailable";
      if (gpsUnavailable) {
        setCourseNavMode("sim");
        setCourseNavSimPlaying(true);
      } else {
        startLocation();
        setCourseNavMode("gps");
        setCourseNavSimPlaying(false);
      }

      setCourseNavRoute(built);
      onCollapseMobileDrawers();

      const startPt = built.path[0];
      if (startPt) {
        mapRef.current?.centerOn(startPt[0], startPt[1], 16);
      }
      showToast(
        gpsUnavailable
          ? `Uruchomiono symulację przejazdu: ${built.title}.`
          : `Nawigacja po trasie kursu uruchomiona: ${built.title}.`,
      );
    },
    [
      locationStatus,
      mapRef,
      onClearBusAndCourseTarget,
      onCollapseMobileDrawers,
      showToast,
      startLocation,
      stopNavigation,
    ],
  );

  const [simMode, setSimMode] = useState<SimMode>("fixed");

  const leg = useMemo(
    () => (courseNavRoute ? simulationLeg(courseNavRoute, courseNavSimMeters, simMode) : null),
    [courseNavRoute, courseNavSimMeters, simMode],
  );
  const seek = useCallback((meters: number) => {
    setDwell(false);
    courseNavPrevAlongRef.current = meters;
    setCourseNavSimMeters(meters);
  }, []);
  const seekMap = useCallback(
    (lat: number, lon: number) => {
      if (!courseNavRoute || courseNavMode !== "sim") return false;
      const projection = projectGpsOntoCourse(courseNavRoute, lat, lon, 0, false);
      if (projection.offsetMeters > 35) return false;
      seek(projection.alongMeters);
      return true;
    },
    [courseNavRoute, courseNavMode, seek],
  );
  useEffect(() => {
    if (!courseNavRoute || courseNavMode !== "sim" || !courseNavSimPlaying || !leg) return;
    if (courseNavSimMeters >= courseNavRoute.totalMeters) {
      setCourseNavSimPlaying(false);
      return;
    }
    if (dwell) {
      const timer = window.setTimeout(() => setDwell(false), 3000);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      const next =
        simMode === "stops"
          ? leg.end
          : Math.min(leg.end, courseNavSimMeters + leg.mps * 0.12 * courseNavSimSpeed);
      setCourseNavSimMeters(next);
      if (next >= courseNavRoute.totalMeters) setCourseNavSimPlaying(false);
      else if (next === leg.end) setDwell(true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    courseNavRoute,
    courseNavMode,
    courseNavSimPlaying,
    courseNavSimSpeed,
    courseNavSimMeters,
    dwell,
    leg,
    simMode,
  ]);

  // Bez 1-sekundowego zegara na poziomie głównego widoku: odświeżamy geometrię
  // wyłącznie przy faktycznej zmianie pozycji GPS / symulatora / przystanku!
  const courseNavState = useMemo(() => {
    if (!courseNavRoute) return null;
    const evaluated = evaluateCourseNavigation({
      route: courseNavRoute,
      mode: courseNavMode,
      gps: userLocation
        ? {
            lat: userLocation.lat,
            lon: userLocation.lon,
            accuracy: userLocation.accuracy,
            speedKmh: userLocation.speedKmh,
            heading: userLocation.heading,
          }
        : null,
      simMeters: courseNavSimMeters,
      prevAlongMeters: courseNavPrevAlongRef.current,
      manualStopOffset: courseNavManualStopOffset,
      nowMs: Date.now(),
      startedAtMs: courseNavStartedAt,
      punctualityMode: courseNavPunctualityMode,
    });
    courseNavPrevAlongRef.current = evaluated.alongMeters;
    return evaluated;
  }, [
    courseNavRoute,
    courseNavMode,
    userLocation,
    courseNavSimMeters,
    courseNavManualStopOffset,
    courseNavStartedAt,
    courseNavPunctualityMode,
  ]);

  const quantizedAlongM = courseNavState ? Math.round(courseNavState.alongMeters) : -1;
  const passedStopCount = courseNavState?.passedStopCount ?? 0;

  const courseNavProgressOverlay = useMemo(() => {
    if (!courseNavState || quantizedAlongM < 0) return null;
    return {
      passed: courseNavState.splitPath.passed,
      remaining: courseNavState.splitPath.remaining,
      passedStopCount,
    };
    // Kwantyzacja co 1 m zapobiega przebudowie polilinii przy mikro-szumie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseNavRoute, quantizedAlongM, passedStopCount]);

  const handleNavModeChange = useCallback(
    (nextMode: "gps" | "sim") => {
      if (nextMode === "gps" && courseNavRoute?.simulationOnly) return;
      setDwell(false);
      setCourseNavMode(nextMode);
      if (nextMode === "gps") {
        startLocation();
        setCourseNavSimPlaying(false);
      } else {
        if (courseNavState) {
          setCourseNavSimMeters(courseNavState.alongMeters);
        }
        setCourseNavSimPlaying(true);
      }
    },
    [courseNavRoute, courseNavState, startLocation],
  );

  const handleToggleSimPlay = useCallback(() => {
    setCourseNavSimPlaying((playing) => {
      if (!playing && courseNavRoute && courseNavSimMeters >= courseNavRoute.totalMeters - 5) {
        setCourseNavSimMeters(0);
        courseNavPrevAlongRef.current = 0;
      }
      return !playing;
    });
  }, [courseNavRoute, courseNavSimMeters]);

  const handleRecenterNavCamera = useCallback(() => {
    setCourseNavFollowCamera(true);
    if (courseNavState) {
      mapRef.current?.centerOn(courseNavState.position[0], courseNavState.position[1], 16);
    }
  }, [courseNavState, mapRef]);

  const handleTogglePunctualityMode = useCallback(() => {
    setCourseNavPunctualityMode((cur) => (cur === "schedule" ? "relative" : "schedule"));
  }, []);

  const handleStepNavStop = useCallback(
    (delta: -1 | 1) => {
      if (!courseNavRoute || !courseNavState) return;
      if (courseNavMode === "sim") {
        const points = courseNavRoute.stops.map((stop) => stop.alongMeters);
        const target =
          delta === 1
            ? points.find((m) => m > courseNavSimMeters + 0.1)
            : points.reverse().find((m) => m < courseNavSimMeters - 0.1);
        setCourseNavSimPlaying(false);
        seek(target ?? (delta === 1 ? courseNavRoute.totalMeters : 0));
      } else {
        setCourseNavManualStopOffset((cur) => cur + delta);
      }
    },
    [courseNavMode, courseNavRoute, courseNavState, courseNavSimMeters, seek],
  );

  const handleJumpToNavStop = useCallback(
    (stopIndex: number) => {
      if (!courseNavRoute) return;
      const stop = courseNavRoute.stops[stopIndex];
      if (!stop) return;
      if (courseNavMode === "sim") {
        setCourseNavSimPlaying(false);
        seek(stop.alongMeters);
      }
      setCourseNavFollowCamera(false);
      mapRef.current?.centerOn(stop.lat, stop.lon, 16);
    },
    [courseNavRoute, mapRef, courseNavMode, seek],
  );

  return {
    simulationComplete:
      courseNavMode === "sim" &&
      !!courseNavRoute &&
      courseNavSimMeters >= courseNavRoute.totalMeters,
    simMode,
    setSimMode,
    seekMap,
    simKmh: courseNavSimPlaying && !dwell && leg && simMode !== "stops" ? leg.mps * 3.6 : 0,
    courseNavRoute,
    courseNavMode,
    courseNavSimPlaying,
    courseNavSimSpeed,
    courseNavStartedAt,
    courseNavPunctualityMode,
    courseNavFollowCamera,
    setCourseNavFollowCamera,
    courseNavState,
    courseNavProgressOverlay,
    stopCourseNavigation,
    startCourseNavigation,
    handleNavModeChange,
    handleToggleSimPlay,
    setCourseNavSimSpeed,
    handleRecenterNavCamera,
    handleTogglePunctualityMode,
    handleStepNavStop,
    handleJumpToNavStop,
  };
}
