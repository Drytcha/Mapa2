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
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border border-line bg-surface px-3 py-2 shadow-[0_12px_34px_rgba(0,0,0,0.18)]">
        <span className="grid h-4 w-4 place-items-center rounded-full bg-brand-soft text-brand-ink">
          <Check className="h-2.5 w-2.5" strokeWidth={3} />
        </span>
        <span className="min-w-0 text-[10.5px] font-bold leading-snug text-ink">{message}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij"
          className="ml-1 text-mute hover:text-ink"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
