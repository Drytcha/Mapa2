import { useEffect, useState } from "react";
import { subscribeSharedClock } from "../core/runtimeHub";

export function useSharedClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => subscribeSharedClock(setNow), []);
  return now;
}
