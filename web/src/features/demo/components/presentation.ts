/** Presentation helpers never infer or change operational booking facts. */
export function dockTime(value: string | null | undefined): string {
  if (!value) return "Not provided";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function displayCode(value: string): string {
  return value.toLowerCase().replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

export const panelInput = "min-w-0 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#25896b] focus:outline-none focus:ring-2 focus:ring-[#d8eee6] disabled:opacity-60";

export const primaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#146c54] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#105743] disabled:cursor-not-allowed disabled:opacity-50";

export const secondaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-[#f4f8f5] disabled:cursor-not-allowed disabled:opacity-40";
