/** Browser client for the isolated demo API (`/api/demo`). The server owns all state and decisions. */
import type { DemoCommand, DemoView } from "./types";

export class DemoConflictError extends Error {}

async function parseView(response: Response): Promise<DemoView> {
  const payload: DemoView | { error: string } = await response.json();
  if (response.status === 409)
    throw new DemoConflictError("error" in payload ? payload.error : "This session changed elsewhere.");
  if (!response.ok || "error" in payload)
    throw new Error("error" in payload ? payload.error : "The sandbox could not complete that request.");
  return payload;
}

export function fetchDemoView(signal?: AbortSignal): Promise<DemoView> {
  return fetch("/api/demo", { cache: "no-store", credentials: "same-origin", signal }).then(parseView);
}

/** Every command carries a fresh id, so a retried HTTP request is applied at most once. */
export function sendDemoCommand(command: DemoCommand, signal?: AbortSignal): Promise<DemoView> {
  return fetch("/api/demo", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: crypto.randomUUID(), ...command }),
    signal,
  }).then(parseView);
}
