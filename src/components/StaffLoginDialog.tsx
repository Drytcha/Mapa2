// Logowanie służbowe (Planista / Dyspozytor) — dialog jak w starej wersji
// (2f961fc: Modals.tsx PlanistLoginDialog), przepisany na obecny system klas.
import { useEffect, useState, type FormEvent } from "react";
import { Check, KeyRound, Loader2, X } from "lucide-react";
import { authenticateStaffCredentials, type StaffRole } from "../lib/staffAuth";
import { Button } from "./UI";

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: (role: StaffRole) => void;
}

export function StaffLoginDialog({ open, onClose, onSuccess }: Props) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (open) {
      setLogin("");
      setPassword("");
      setError("");
      setChecking(false);
    }
  }, [open]);

  if (!open) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (checking) return;
    setChecking(true);
    setError("");
    // Celowe opóźnienie jak w oryginale — bez natychmiastowej odpowiedzi.
    window.setTimeout(() => {
      const matchedRole = authenticateStaffCredentials(login, password);
      if (matchedRole) {
        onSuccess(matchedRole);
      } else {
        setError("Nieprawidłowe dane logowania. Spróbuj ponownie.");
        setChecking(false);
      }
    }, 250);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Logowanie służbowe (Planista / Dyspozytor)"
      className="fixed inset-0 z-[700] grid place-items-center bg-black/60 p-4"
      data-testid="staff-login-dialog"
    >
      <form
        onSubmit={submit}
        className="w-full max-w-[400px] rounded-[14px] border border-white/10 bg-[#0b1220] p-5 shadow-2xl"
      >
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-600 text-white">
            <KeyRound className="h-4.5 w-4.5" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg2 font-extrabold tracking-[-0.02em] text-white">
              Logowanie służbowe
            </h2>
            <p className="mt-0.5 text-2sm leading-snug text-slate-400">
              Wpisz login i hasło, aby uruchomić panel Planisty lub widok Dyspozytora (kursówki,
              kalkulator km, GPS).
            </p>
          </div>
          <button
            type="button"
            aria-label="Zamknij"
            onClick={onClose}
            className="ml-auto grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          <label className="block">
            <span className="text-mini font-extrabold uppercase tracking-[0.12em] text-slate-400">
              Login
            </span>
            <input
              type="text"
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              autoFocus
              autoComplete="username"
              spellCheck={false}
              className="mt-1 ctl-h-9 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-body font-semibold text-white outline-none focus:border-emerald-500/50"
            />
          </label>
          <label className="block">
            <span className="text-mini font-extrabold uppercase tracking-[0.12em] text-slate-400">
              Hasło
            </span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              className="mt-1 ctl-h-9 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-body font-semibold text-white outline-none focus:border-emerald-500/50"
            />
          </label>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-2sm font-bold text-amber-400"
          >
            {error}
          </p>
        )}

        <div className="mt-4 flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
            Anuluj
          </Button>
          <Button
            type="submit"
            className="flex-1 justify-center"
            disabled={checking || !login.trim() || !password}
          >
            {checking ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Check size={14} strokeWidth={2.5} />
            )}
            Zaloguj się
          </Button>
        </div>
        <p className="mt-3 text-center text-tiny leading-relaxed text-slate-500">
          Bez logowania dostępny jest widok użytkownika: mapa, przystanki, GPS i rozkład.
        </p>
      </form>
    </div>
  );
}
