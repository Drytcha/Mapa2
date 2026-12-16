import { useEffect, useState } from "react";
import { Pause, Play, Square } from "lucide-react";
import { useCoursePlayback } from "../lib/stores/coursePlayback";
import { useSidebarNavigation } from "../lib/stores/sidebarNavigation";

/** Ekran szeroki ≥1024 — panel boczny nie zakrywa wtedy mapy. */
function useIsWide() {
  const [wide, setWide] = useState(() => window.innerWidth >= 1024);
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 1024);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return wide;
}

/**
 * HUD nawigacji kursu na mapie — działa, gdy panel boczny jest zwinięty
 * (na telefonie to JEDYNY interfejs podczas jazdy): aktualny i następny
 * przystanek, postęp, sterowanie (pauza/wznów, stop, otwórz panel).
 * Duże przyciski (44 px) — obsługa kciukiem.
 */
export function CourseNavHud() {
  const meta = useCoursePlayback((s) => s.meta);
  const stops = useCoursePlayback((s) => s.stops);
  const index = useCoursePlayback((s) => s.index);
  const playing = useCoursePlayback((s) => s.playing);
  const toggle = useCoursePlayback((s) => s.toggle);
  const start = useCoursePlayback((s) => s.start);
  const stop = useCoursePlayback((s) => s.stop);
  const { step, intervalMs, setTempo } = useCoursePlayback();
  const wide = useIsWide();
  const sidebarOpen = useSidebarNavigation((s) => s.open);

  // Na telefonie przy otwartym panelu HUD zakrywałby panel — chowamy go
  // (użytkownik i tak ogląda wtedy panel kursu).
  if (index < 0 || !meta || (!wide && sidebarOpen)) return null;

  const total = stops.length;
  const current = stops[index];
  const next = stops[index + 1];
  const atEnd = index >= total - 1;
  const pct = total > 1 ? Math.round(((index + 1) / total) * 100) : 100;

  return (
    <div
      data-testid="course-nav-hud"
      className="fixed bottom-14 left-14 right-3 z-[1150] rounded-[12px] border border-white/15 bg-[#0b1220]/95 p-2.5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] backdrop-blur sm:left-auto sm:right-3 sm:w-[360px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className="shrink-0 rounded px-1.5 py-0.5 text-2xs font-extrabold text-white"
            style={{ background: meta.color }}
          >
            {meta.line}
          </span>
          <span className="truncate text-mini font-bold text-slate-200" title={meta.title}>
            {meta.title}
          </span>
        </span>
        <span className="shrink-0 text-2xs tabular-nums text-slate-400">
          {index + 1}/{total}
        </span>
      </div>

      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-label="Postęp kursu"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={index + 1}
      >
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, background: meta.color }}
        />
      </div>

      <div className="mt-1.5 flex flex-col gap-0.5">
        <p className="text-mini leading-snug">
          <span className="text-slate-400">Przystanek:</span>{" "}
          <strong className="font-bold text-slate-100">{current?.name ?? "—"}</strong>
        </p>
        <p className="text-2xs leading-snug text-slate-400">
          {next ? (
            <>
              Następny: <span className="text-slate-300">{next.name}</span>
            </>
          ) : (
            <span className="text-emerald-300">Koniec trasy — {current?.name ?? ""}</span>
          )}
        </p>
      </div>

      <div className="mt-2 flex items-center justify-between text-mini">
        <button
          className="h-11 px-2 disabled:opacity-40"
          disabled={index === 0}
          onClick={() => step(-1)}
        >
          ← Wstecz
        </button>
        <select
          aria-label="Czas na przystanek"
          className="h-11 rounded-lg bg-slate-800 px-2"
          value={intervalMs}
          onChange={(e) => setTempo(Number(e.target.value) as 1300 | 3000 | 6000)}
        >
          <option value={1300}>1,3 s</option>
          <option value={3000}>3 s</option>
          <option value={6000}>6 s</option>
        </select>
        <button className="h-11 px-2 disabled:opacity-40" disabled={atEnd} onClick={() => step(1)}>
          Dalej →
        </button>
      </div>
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          onClick={() => {
            // Na końcu trasy „Wznów” zaczyna od nowa (jak w panelu kursu).
            if (atEnd && !playing) start(meta, stops);
            else toggle();
          }}
          aria-label={playing ? "Pauza" : atEnd ? "Od nowa" : "Wznów odtwarzanie"}
          className="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-white/15 bg-white/5 text-mini font-bold text-slate-100 hover:bg-white/10 active:bg-white/15"
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
          {playing ? "Pauza" : atEnd ? "Od nowa" : "Wznów"}
        </button>
        <button
          type="button"
          onClick={stop}
          aria-label="Zakończ odtwarzanie"
          className="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-white/15 bg-white/5 text-mini font-bold text-slate-100 hover:bg-white/10 active:bg-white/15"
        >
          <Square size={16} />
          Stop
        </button>
        <button
          type="button"
          onClick={() => useSidebarNavigation.getState().openView("course")}
          aria-label="Otwórz panel kursu"
          className="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-emerald-500/40 bg-emerald-600/20 text-mini font-bold text-emerald-200 hover:bg-emerald-600/30 active:bg-emerald-600/40"
        >
          Panel
        </button>
      </div>
    </div>
  );
}
