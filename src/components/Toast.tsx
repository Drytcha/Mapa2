import { useEffect } from "react";
import { Check, X } from "lucide-react";
import { LAYERS } from "@/config/ui";

export function Toast({
  message,
  onClose,
}: {
  message: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 3400);
    return () => window.clearTimeout(timer);
  }, [message, onClose]);

  return (
    <div
      // `bottom-5` + wewnętrzny `pb` zamiast `calc(…+env())`: jeśli przeglądarka
      // nie zna `env(safe-area-inset-bottom)`, zostaje samo `bottom-5` i toast
      // nadal jest widoczny (deklaracja z `env()` jest wtedy po prostu pomijana).
      className="pointer-events-none fixed inset-x-3 bottom-5 flex justify-center pb-[env(safe-area-inset-bottom)] animate-rise-in sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2"
      style={{ zIndex: LAYERS.toast }}
      role="status"
      aria-live="polite"
    >
      <div className="pointer-events-auto flex w-auto max-w-[min(560px,calc(100vw-24px))] items-start gap-2.5 rounded-2xl border border-line bg-surface/98 px-3.5 py-2.5 shadow-[0_14px_38px_rgba(15,23,42,0.18)]">
        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-ink">
          <Check className="h-3 w-3" strokeWidth={2.8} />
        </span>
        <span className="min-w-0 flex-1 whitespace-normal break-words text-[12px] font-semibold leading-snug text-ink">
          {message}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij"
          className="-mr-1 mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-lg text-mute transition-colors hover:bg-soft hover:text-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
