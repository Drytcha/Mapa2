import { useEffect, useRef } from "react";
import { majorUpdate } from "../config/majorUpdate";
import { historyApiBase } from "../lib/analyticsHistoryStore";
import { verifyStaffSession } from "../lib/auth";
import { isStaffRole, loadRole, useRole } from "../lib/stores/rolePreferences";

// StrictMode may mount twice. Share the claim for the lifetime of this page.
let claim: Promise<boolean> | undefined;
export function WhatsNew() {
  const dialog = useRef<HTMLDialogElement>(null);
  const role = useRole();

  useEffect(() => {
    if (isStaffRole(role)) dialog.current?.close();
  }, [role]);

  useEffect(() => {
    const base = historyApiBase();
    if (!base || location.search.match(/[?&](planista|dyspozytor|dyspo)=1/)) return;
    let active = true;
    function check() {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", check);
      claim ??= fetch(`${base}/release/${majorUpdate.id}`, {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(8000),
      })
        .then(async (r) => r.ok && (await r.json()).show === true)
        .catch(() => false);
      void claim.then((show) => {
        if (show && active && !isStaffRole(loadRole()) && dialog.current && !dialog.current.open) {
          dialog.current.showModal();
        }
      });
    }
    const start = () => {
      if (!active || isStaffRole(loadRole())) return;
      document.addEventListener("visibilitychange", check);
      check();
    };
    // Nie pokazujemy informacji dla pasażera przed rozstrzygnięciem sesji;
    // weryfikacja jest współdzielona z MapPlanerApp.
    void verifyStaffSession().then(start).catch(start);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="news-title"
      className="m-auto max-h-[85dvh] w-[min(400px,92vw)] overflow-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/55"
    >
      <h2 id="news-title" className="text-xl2 font-extrabold">
        Co nowego w Mapa2?
      </h2>
      {majorUpdate.changes.map(([title, body]) => (
        <section key={title} className="mt-4">
          <h3 className="text-body font-bold text-brand-ink">{title}</h3>
          <p className="mt-1 text-sm2 text-ink-soft">{body}</p>
        </section>
      ))}
      <form method="dialog">
        <button className="mt-5 flex ctl-h-11 w-full items-center justify-center rounded-xl bg-brand text-body font-bold text-on-brand">
          Przejdź do mapy
        </button>
      </form>
    </dialog>
  );
}
