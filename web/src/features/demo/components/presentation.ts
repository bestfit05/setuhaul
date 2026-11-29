/** Display helpers for the demo. They format facts; they never infer or change booking state. */

export function dockTime(value: string | null | undefined): string {
  if (!value) return "Not provided";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** "REPORT_DELAY" → "Report delay". */
export function displayCode(value: string): string {
  return value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

// Shared class names, built on the global design tokens in app/globals.css.
export const panelInput = "app-input";
export const primaryButton = "app-btn app-btn-primary";
export const secondaryButton = "app-btn app-btn-ghost";
export const successButton = "app-btn app-btn-success";
