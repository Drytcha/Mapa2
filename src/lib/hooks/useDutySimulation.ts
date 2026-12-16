import { useCallback, useState, useRef, useEffect } from "react";
import type { CoursePreview } from "../engine/gtfsStore";
interface Options {
  simulationComplete: boolean;
  courseNavRoute: { id: string } | null;
  courseNavMode: "gps" | "sim";
  load: (id: string, date: string) => Promise<CoursePreview | null>;
  present: (course: CoursePreview) => void;
  startCourseNavigation: (course: CoursePreview, forceSim: boolean) => void;
  stopCourseNavigation: () => void;
  showToast: (message: string) => void;
}
export function useDutySimulation({
  simulationComplete,
  courseNavRoute,
  courseNavMode,
  load,
  present,
  startCourseNavigation,
  stopCourseNavigation,
  showToast,
}: Options) {
  // Load one course at a time. Replacing the queue cancels pending fetch results.
  const [dutyRun, setDutyRun] = useState<{
    ids: string[];
    dateId: string;
    index: number;
    loading: boolean;
  } | null>(null);
  const simulateDuty = useCallback(
    (ids: string[], dateId: string) => {
      if (!ids.length) return;
      stopCourseNavigation();
      setDutyRun({ ids, dateId, index: 0, loading: true });
    },
    [stopCourseNavigation],
  );
  const presentRef = useRef(present);
  presentRef.current = present;
  const playCourseRef = useRef(startCourseNavigation);
  playCourseRef.current = startCourseNavigation;
  useEffect(() => {
    if (!dutyRun?.loading) return;
    let cancelled = false;
    const { ids, index, dateId } = dutyRun;
    void load(ids[index], dateId)
      .then((course) => {
        if (cancelled) return;
        if (!course || course.stops.length < 2) throw new Error("missing course");
        presentRef.current(course);
        setDutyRun({ ...dutyRun, loading: false });
        playCourseRef.current(course, true);
      })
      .catch(() => {
        if (!cancelled) {
          setDutyRun(null);
          showToast(`Nie można odtworzyć kursu ${index + 1} z ${ids.length}.`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dutyRun, load, showToast]);
  useEffect(() => {
    if (!dutyRun || dutyRun.loading) return;
    if (
      !courseNavRoute ||
      courseNavMode !== "sim" ||
      courseNavRoute.id !== `${dutyRun.ids[dutyRun.index]}|${dutyRun.dateId}`
    ) {
      setDutyRun(null);
      return;
    }
    if (!simulationComplete || dutyRun.index + 1 >= dutyRun.ids.length) return;
    const timer = window.setTimeout(
      () => setDutyRun({ ...dutyRun, index: dutyRun.index + 1, loading: true }),
      3000,
    );
    return () => window.clearTimeout(timer);
  }, [simulationComplete, dutyRun, courseNavRoute, courseNavMode]);

  const cancelDuty = useCallback(() => setDutyRun(null), []);
  return { dutyRun, simulateDuty, cancelDuty };
}
