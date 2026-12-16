export type OperatorSelection = { mzuk: boolean; ska: boolean };
export const DEFAULT_OPERATORS: Readonly<OperatorSelection> = { mzuk: true, ska: true };
export function isOperatorSelection(value: unknown): value is OperatorSelection {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.mzuk === "boolean" && typeof candidate.ska === "boolean";
}
