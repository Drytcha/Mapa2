import clsx, { type ClassValue } from "clsx";

// Własny merge bez tailwind-merge: każda klasa -> grupa konfliktów, wygrywa późniejsza.
const TEXT_SCALE = new Set([
  "text-3xs",
  "text-2xs",
  "text-tiny",
  "text-mini",
  "text-2sm",
  "text-sm2",
  "text-body",
  "text-md",
  "text-lg2",
  "text-xl2",
  "text-2xl2",
  "text-3xl2",
  "text-4xl2",
  "text-xs",
  "text-sm",
  "text-base",
  "text-lg",
  "text-xl",
  "text-2xl",
  "text-3xl",
  "text-4xl",
]);
const THEME_COLORS = new Set([
  "text-slate-100",
  "text-slate-200",
  "text-slate-300",
  "text-slate-400",
  "text-slate-500",
  "text-white",
  "text-black",
  "text-emerald-300",
  "text-emerald-400",
  "text-red-300",
  "text-red-400",
  "text-amber-300",
  "text-sky-300",
  "text-mute",
  "text-brand",
]);

function groupOf(cls: string): string {
  const base = cls.split(":").pop() || cls;
  if (TEXT_SCALE.has(base)) return `text-scale:${cls.includes(":") ? cls.split(":")[0] : ""}`;
  if (THEME_COLORS.has(base)) return `text-color:${cls.includes(":") ? cls.split(":")[0] : ""}`;
  if (base.startsWith("bg-")) return `bg:${cls.includes(":") ? cls.split(":")[0] : ""}`;
  if (base.startsWith("p-") || base.startsWith("px-") || base.startsWith("py-"))
    return base.split("-")[0];
  return cls;
}

export function cn(...inputs: ClassValue[]): string {
  const flat = clsx(inputs).split(/\s+/).filter(Boolean);
  const seen = new Map<string, string>();
  for (const c of flat) seen.set(groupOf(c), c);
  // zachowaj kolejność ostatnich wystąpień
  const ordered = flat.filter((c) => seen.get(groupOf(c)) === c);
  return ordered.join(" ");
}
