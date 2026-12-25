import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Navigation,
  RefreshCw,
  Route,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from "lucide-react";
import {
  createStaffUserApi,
  deleteStaffUserApi,
  fetchStaffUsers,
  getVerifiedStaffSession,
  updateStaffUserApi,
  type CreateStaffUserPayload,
  type StaffUserRecord,
} from "@/lib/auth";
import type { StaffRole } from "@/lib/types";
import { Dialog } from "./Modals";

export interface UserAccountsDialogProps {
  open: boolean;
  onClose: () => void;
  onShowToast?: (message: string) => void;
}

function generateRandomPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
  let pass = "";
  for (let i = 0; i < 12; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pass;
}

function getRoleBadge(role: StaffRole) {
  switch (role) {
    case "administrator":
      return {
        label: "Administrator",
        className: "bg-red-500/15 text-red-600 dark:text-red-400",
        icon: <Shield className="h-4 w-4" />,
      };
    case "planista":
    case "planner":
      return {
        label: "Planista",
        className: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
        icon: <Route className="h-4 w-4" />,
      };
    case "kierowca":
      return {
        label: "Kierowca",
        className: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
        icon: <Navigation className="h-4 w-4" />,
      };
    case "dyspozytor":
    case "dispatcher":
    default:
      return {
        label: "Dyspozytor",
        className: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
        icon: <KeyRound className="h-4 w-4" />,
      };
  }
}

export function UserAccountsDialog({ open, onClose, onShowToast }: UserAccountsDialogProps) {
  const [users, setUsers] = useState<StaffUserRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Formularz nowego użytkownika
  const [showAddForm, setShowAddForm] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newRole, setNewRole] = useState<StaffRole>("dyspozytor");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Reset hasła modal / inline
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");
  const [resetSubmitting, setResetSubmitting] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStaffUsers();
      if (res.ok && res.users) {
        setUsers(res.users);
      } else {
        setError(res.error || "Nie udało się załadować listy kont.");
      }
    } catch {
      setError("Błąd połączenia z serwerem autoryzacji.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadUsers();
      setShowAddForm(false);
      setFormError(null);
      setResetUserId(null);
    }
  }, [open, loadUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!newUsername.trim()) {
      setFormError("Wpisz login.");
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setFormError("Hasło musi mieć co najmniej 6 znaków.");
      return;
    }

    setSubmitting(true);
    const payload: CreateStaffUserPayload = {
      username: newUsername.trim(),
      email: newEmail.trim() || null,
      password: newPassword,
      role: newRole,
      displayName: newDisplayName.trim() || newUsername.trim(),
    };

    try {
      const res = await createStaffUserApi(payload);
      if (res.ok) {
        onShowToast?.(`Utworzono konto dla ${payload.displayName} (${payload.username}).`);
        setNewUsername("");
        setNewEmail("");
        setNewPassword("");
        setNewDisplayName("");
        setShowAddForm(false);
        void loadUsers();
      } else {
        setFormError(res.error || "Nie udało się utworzyć konta.");
      }
    } catch {
      setFormError("Błąd sieci podczas tworzenia konta.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (user: StaffUserRecord) => {
    const nextActive = !user.active;
    const action = nextActive ? "odblokować" : "zablokować";
    if (!window.confirm(`Czy na pewno chcesz ${action} konto ${user.username}?`)) return;

    try {
      const res = await updateStaffUserApi(user.id, { active: nextActive });
      if (res.ok) {
        onShowToast?.(
          nextActive
            ? `Odblokowano konto ${user.username}.`
            : `Zablokowano konto ${user.username}.`,
        );
        void loadUsers();
      } else {
        alert(res.error || "Wystąpił błąd.");
      }
    } catch {
      alert("Błąd połączenia z serwerem.");
    }
  };

  const handleDeleteUser = async (user: StaffUserRecord) => {
    if (
      !window.confirm(
        `Czy na pewno chcesz bezpowrotnie usunąć konto ${user.username} (${user.displayName})?`,
      )
    )
      return;

    try {
      const res = await deleteStaffUserApi(user.id);
      if (res.ok) {
        onShowToast?.(`Usunięto konto ${user.username}.`);
        void loadUsers();
      } else {
        alert(res.error || "Wystąpił błąd.");
      }
    } catch {
      alert("Błąd połączenia z serwerem.");
    }
  };

  const handleResetPassword = async (userId: string) => {
    if (!resetPasswordVal || resetPasswordVal.length < 6) {
      alert("Nowe hasło musi mieć co najmniej 6 znaków.");
      return;
    }
    setResetSubmitting(true);
    try {
      const res = await updateStaffUserApi(userId, { newPassword: resetPasswordVal });
      if (res.ok) {
        onShowToast?.("Hasło zostało pomyślnie zmienione.");
        setResetUserId(null);
        setResetPasswordVal("");
      } else {
        alert(res.error || "Wystąpił błąd podczas zmiany hasła.");
      }
    } catch {
      alert("Błąd połączenia z serwerem.");
    } finally {
      setResetSubmitting(false);
    }
  };

  const currentSession = getVerifiedStaffSession();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      label="Zarządzanie kontami służbowymi"
      className="max-w-[700px]"
    >
      <div className="flex max-h-[85vh] flex-col overflow-hidden">
        {/* Nagłówek */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-surface px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand text-on-brand shadow-sm">
              <Users className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <div>
              <h2 className="text-lg2 font-extrabold tracking-[-0.02em] text-ink">
                Konta służbowe
              </h2>
              <p className="text-2sm text-mute">
                Zarządzanie kontami dyspozytorów i planistów powiązanymi z e-mailem (Cloudflare D1).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-mute transition-colors hover:bg-soft hover:text-ink"
            aria-label="Zamknij okno zarządzania kontami"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Treść */}
        <div className="scroll-area flex-1 overflow-y-auto p-5">
          {/* Przełącznik formularza tworzenia */}
          <div className="mb-4 flex items-center justify-between">
            <span className="text-2sm font-extrabold uppercase tracking-wider text-mute">
              Lista użytkowników ({users.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setShowAddForm(!showAddForm);
                if (!showAddForm && !newPassword) setNewPassword(generateRandomPassword());
              }}
              className="ctl-h-8.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand px-3 text-2sm font-bold text-on-brand transition-opacity hover:opacity-95"
            >
              {showAddForm ? (
                <>
                  <X className="h-4 w-4" /> Anuluj
                </>
              ) : (
                <>
                  <UserPlus className="h-4 w-4" /> + Dodaj konto
                </>
              )}
            </button>
          </div>

          {/* Formularz tworzenia nowego konta */}
          {showAddForm && (
            <form
              onSubmit={handleCreateUser}
              className="mb-5 rounded-2xl border border-brand/30 bg-brand-soft/25 p-4 shadow-xs"
            >
              <h3 className="flex items-center gap-2 text-md font-extrabold text-ink">
                <UserPlus className="h-4.5 w-4.5 text-brand" />
                Utwórz nowe konto użytkownika
              </h3>
              <p className="mt-0.5 text-2sm text-mute">
                Konto zostanie bezpiecznie zapisane w bazie D1 z hashem PBKDF2.
              </p>

              {formError && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-2sm font-semibold text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-2xs font-extrabold uppercase tracking-wider text-mute">
                    Login *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="np. dyspo_janek"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="ctl-h-9 mt-1 w-full rounded-xl border border-line bg-surface px-3 text-body font-semibold text-ink placeholder:text-mute focus:border-brand focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-2xs font-extrabold uppercase tracking-wider text-mute">
                    Adres e-mail (opcjonalny)
                  </label>
                  <div className="relative mt-1">
                    <input
                      type="email"
                      placeholder="jan.kowalski@komunikacja.pl"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      className="ctl-h-9 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-body font-semibold text-ink placeholder:text-mute focus:border-brand focus:outline-none"
                    />
                    <Mail className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-mute" />
                  </div>
                </div>

                <div>
                  <label className="block text-2xs font-extrabold uppercase tracking-wider text-mute">
                    Imię i nazwisko / opis
                  </label>
                  <input
                    type="text"
                    placeholder="np. Jan Kowalski (Dyspozytor)"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    className="ctl-h-9 mt-1 w-full rounded-xl border border-line bg-surface px-3 text-body font-semibold text-ink placeholder:text-mute focus:border-brand focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-2xs font-extrabold uppercase tracking-wider text-mute">
                    Rola *
                  </label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as StaffRole)}
                    className="ctl-h-9 mt-1 w-full rounded-xl border border-line bg-surface px-3 text-body font-bold text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="administrator">
                      Administrator (pełny dostęp, zarządzanie kontami)
                    </option>
                    <option value="planista">
                      Planista (edycja linii, rozkłady, audyt, analityka)
                    </option>
                    <option value="dyspozytor">
                      Dyspozytor (kursówki, brygady, nadzór GPS, km)
                    </option>
                    <option value="kierowca">
                      Kierowca (nawigacja kursu HUD, rozkład brygady)
                    </option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-2xs font-extrabold uppercase tracking-wider text-mute">
                      Hasło początkowe * (min. 6 znaków)
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewPassword(generateRandomPassword())}
                      className="inline-flex items-center gap-1 text-tiny font-bold text-brand hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" /> Generuj silne hasło
                    </button>
                  </div>
                  <div className="relative mt-1">
                    <input
                      type={showNewPassword ? "text" : "password"}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="ctl-h-9 w-full rounded-xl border border-line bg-surface pl-3 pr-10 font-mono text-body font-bold text-ink focus:border-brand focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      className="absolute right-2.5 top-2.5 text-mute hover:text-ink"
                    >
                      {showNewPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="ctl-h-9 inline-flex items-center justify-center rounded-xl px-4 text-2sm font-bold text-mute hover:bg-soft hover:text-ink"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={submitting || !newUsername.trim() || !newPassword}
                  className="ctl-h-9 inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-5 text-2sm font-extrabold text-on-brand shadow-xs transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {submitting ? "Zapisywanie..." : "Zapisz konto w D1"}
                </button>
              </div>
            </form>
          )}

          {/* Lista kont */}
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-mute">
              <RefreshCw className="h-6 w-6 animate-spin text-brand" />
              <span className="mt-2 text-2sm font-semibold">Wczytywanie kont z D1...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center text-2sm font-semibold text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
              <button
                type="button"
                onClick={() => void loadUsers()}
                className="mt-2 block w-full text-center text-2sm font-bold underline"
              >
                Spróbuj ponownie
              </button>
            </div>
          ) : users.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line p-8 text-center text-mute">
              <Users className="mx-auto h-8 w-8 opacity-40" />
              <p className="mt-2 text-body font-semibold">Brak kont w bazie.</p>
              <p className="text-2sm">Użyj przycisku powyżej, aby utworzyć pierwsze konto.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {users.map((u) => {
                const isCurrent = currentSession?.username === u.username;
                const isResetting = resetUserId === u.id;
                const roleBadge = getRoleBadge(u.role);
                return (
                  <div
                    key={u.id}
                    className="rounded-2xl border border-line bg-surface p-3.5 shadow-xs transition-colors hover:border-line-strong"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${roleBadge.className}`}
                        >
                          {roleBadge.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-body font-extrabold text-ink">
                              {u.displayName}
                            </span>
                            <span className="font-mono text-2xs text-mute">(@{u.username})</span>
                            {isCurrent && (
                              <span className="rounded-full bg-brand-soft px-1.5 py-0.5 text-3xs font-extrabold text-brand-ink">
                                To Ty
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-2xs text-mute">
                            <span className="font-bold">{roleBadge.label}</span>
                            {u.email && (
                              <span className="inline-flex items-center gap-1 text-ink-soft">
                                <Mail className="h-2.5 w-2.5" />
                                {u.email}
                              </span>
                            )}
                            <span>
                              {u.lastLoginMs
                                ? `ostatnie logowanie: ${new Date(u.lastLoginMs).toLocaleDateString("pl-PL")}`
                                : "brak logowań"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Status badge & Akcje */}
                      <div className="flex items-center gap-1.5 ml-auto">
                        <span
                          className={`rounded-full px-2 py-0.5 text-2xs font-extrabold ${
                            u.active
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                              : "bg-red-500/15 text-red-700 dark:text-red-400"
                          }`}
                        >
                          {u.active ? "Aktywne" : "Zablokowane"}
                        </span>

                        <button
                          type="button"
                          onClick={() => {
                            if (isResetting) {
                              setResetUserId(null);
                            } else {
                              setResetUserId(u.id);
                              setResetPasswordVal(generateRandomPassword());
                            }
                          }}
                          title="Zresetuj hasło"
                          className="ctl-h-8 inline-flex items-center justify-center rounded-lg px-2 text-2sm font-bold text-ink-soft hover:bg-soft hover:text-ink"
                        >
                          <Lock className="h-3.5 w-3.5 mr-1" />
                          Hasło
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleActive(u)}
                          title={u.active ? "Zablokuj konto" : "Odblokuj konto"}
                          className={`ctl-h-8 inline-flex items-center justify-center rounded-lg px-2 text-2sm font-bold ${
                            u.active
                              ? "text-amber-600 hover:bg-amber-500/10"
                              : "text-emerald-600 hover:bg-emerald-500/10"
                          }`}
                        >
                          {u.active ? (
                            <>
                              <UserX className="h-3.5 w-3.5 mr-1" /> Blokuj
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5 mr-1" /> Odblokuj
                            </>
                          )}
                        </button>

                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u)}
                            title="Usuń konto"
                            className="ctl-h-8 inline-flex items-center justify-center rounded-lg px-2 text-2sm font-bold text-red-600 hover:bg-red-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Formularz resetu hasła */}
                    {isResetting && (
                      <div className="mt-3 rounded-xl border border-line bg-soft/60 p-3">
                        <span className="block text-2xs font-extrabold uppercase tracking-wider text-mute">
                          Nowe hasło dla @{u.username}:
                        </span>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="text"
                            value={resetPasswordVal}
                            onChange={(e) => setResetPasswordVal(e.target.value)}
                            className="ctl-h-8 flex-1 rounded-lg border border-line bg-surface px-2.5 font-mono text-2sm font-bold text-ink focus:border-brand focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setResetPasswordVal(generateRandomPassword())}
                            className="ctl-h-8 inline-flex items-center justify-center rounded-lg bg-soft px-2.5 text-2xs font-bold text-ink hover:bg-line"
                          >
                            Losowe
                          </button>
                          <button
                            type="button"
                            disabled={resetSubmitting || resetPasswordVal.length < 6}
                            onClick={() => void handleResetPassword(u.id)}
                            className="ctl-h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-brand px-3 text-2xs font-extrabold text-on-brand hover:opacity-90 disabled:opacity-40"
                          >
                            <Check className="h-3 w-3" /> Zapisz
                          </button>
                          <button
                            type="button"
                            onClick={() => setResetUserId(null)}
                            className="ctl-h-8 inline-flex items-center justify-center rounded-lg px-2 text-2xs font-bold text-mute hover:bg-soft"
                          >
                            Anuluj
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
