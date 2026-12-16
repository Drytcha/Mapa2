/** A GPS suffix is not a brigade. Never derive a prefix from the current line. */
export function fullDutyCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,3}\/\d{2}$/.test(code)) return null;
  if (/^(PRZ|WY|ZJ)\//.test(code)) return null;
  return code;
}
