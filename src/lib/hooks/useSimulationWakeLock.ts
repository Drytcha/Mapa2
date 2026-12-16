import { useEffect } from "react";

/** Reacquire after tab switches; permission may be denied in battery saver mode. */
export function useSimulationWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let generation = 0;
    const release = () => {
      generation++;
      void lock?.release().catch(() => undefined);
      lock = undefined;
    };
    const sync = async () => {
      release();
      if (document.hidden) return;
      const request = generation;
      try {
        const result = await navigator.wakeLock.request("screen");
        if (generation !== request) await result.release();
        else lock = result;
      } catch {
        /* Playback must work without screen lock permission. */
      }
    };
    void sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      release();
    };
  }, [active]);
}
