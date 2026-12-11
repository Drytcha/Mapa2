import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../config/classMerge";
import { CONTROL_FOCUS, CONTROL_RADIUS } from "../config/ui";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "highlight";
  loading?: boolean;
  children: ReactNode;
}

export function Button({
  variant = "secondary",
  loading,
  children,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  const styles: Record<string, string> = {
    primary: "bg-emerald-600 text-white hover:bg-emerald-500",
    secondary: "border border-white/15 bg-white/5 text-slate-100 hover:bg-white/10",
    ghost: "text-slate-300 hover:bg-white/5",
    highlight: "bg-amber-500 text-black hover:bg-amber-400",
  };
  return (
    <button
      type={type}
      className={cn(
        CONTROL_RADIUS,
        CONTROL_FOCUS,
        "ctl-h-9 inline-flex items-center justify-center gap-2 px-3 text-body font-medium disabled:opacity-50",
        styles[variant],
        className,
      )}
      {...rest}
    >
      {loading ? "Ładowanie…" : children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        CONTROL_RADIUS,
        CONTROL_FOCUS,
        "inline-flex items-center justify-center p-2 text-slate-200 hover:bg-white/10",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-tiny",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Logo({
  compact = false,
  showName = true,
}: {
  compact?: boolean;
  showName?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] bg-emerald-600 text-white text-body font-bold">
        M2
      </span>
      {showName && !compact && <span className="text-body font-semibold">Mapa2</span>}
    </span>
  );
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <span className="block text-tiny uppercase tracking-wider text-slate-400">{children}</span>
  );
}

export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[4000] -translate-x-1/2 rounded-[10px] border border-white/15 bg-[#0b1220] px-4 py-2 text-body shadow-xl"
    >
      <span>{message}</span>{" "}
      <button
        type="button"
        onClick={onClose}
        aria-label="Zamknij powiadomienie"
        className="ml-2 underline"
      >
        X
      </button>
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <p className="text-body font-medium">{title}</p>
      {hint && <p className="text-mini text-slate-400">{hint}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <p className="text-body font-medium text-red-300">Błąd</p>
      <p className="text-mini text-slate-400">{message}</p>
      {onRetry && <Button onClick={onRetry}>Spróbuj ponownie</Button>}
    </div>
  );
}
