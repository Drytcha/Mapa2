/*  Planista / Dyspozytor login — jak w starej wersji (2f961fc: Modals.tsx). */
/* -------------------------------------------------------------------------- */

export type StaffRole = "planner" | "dispatcher";

const PLANIST_LOGIN = "admin";
const PLANIST_PASSWORD = "mzk007#";

const DISPATCHER_LOGIN = "dyspo";
const DISPATCHER_PASSWORD = "mzkdysp20";

export function authenticateStaffCredentials(login: string, password: string): StaffRole | null {
  const normalizedLogin = login.trim();
  if (normalizedLogin === PLANIST_LOGIN && password === PLANIST_PASSWORD) {
    return "planner";
  }
  if (normalizedLogin === DISPATCHER_LOGIN && password === DISPATCHER_PASSWORD) {
    return "dispatcher";
  }
  return null;
}
