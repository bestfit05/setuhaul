/**
 * Chooses where a board's data comes from and builds it.
 * - Live: the operational database. Staff see this by default.
 * - Sandbox: the visitor's own Demo studio session. A demo visitor who has used the simulator sees this by
 *   default, so every simulated booking appears on the Planner, Shipments and Yard boards.
 * `?source=live|sandbox` switches explicitly; sandbox needs an existing session.
 */
import "server-only";
import { cookies } from "next/headers";
import { q } from "@/lib/db";
import type { WorkspaceAccess } from "@/lib/staff";
import { isDayKey } from "@/engine";
import { readDemo } from "@/features/demo/repository";
import { buildBoard, type Board, type BoardSource } from "./board";
import { liveBoardInputs } from "./board-live";
import { sandboxBoardInputs, sandboxFacilities } from "./board-sandbox";

export const DEMO_COOKIE = "setuhaul_demo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface LoadedBoard {
  board: Board;
  /** Whether this browser has a Demo studio session, so the source switch can be offered. */
  hasSandbox: boolean;
}

type Params = Record<string, string | string[] | undefined>;
const param = (sp: Params, key: string) => (typeof sp[key] === "string" ? (sp[key] as string) : undefined);

export async function loadBoard(viewer: WorkspaceAccess, sp: Params): Promise<LoadedBoard> {
  const sessionId = (await cookies()).get(DEMO_COOKIE)?.value;
  const session = sessionId && UUID.test(sessionId) ? await readDemo(sessionId) : null;
  const requested = param(sp, "source") as BoardSource | undefined;
  const source: BoardSource =
    session && (requested === "sandbox" || (!requested && viewer.isDemo)) ? "sandbox" : "live";
  const dayParam = param(sp, "date");
  const day = isDayKey(dayParam) ? dayParam : undefined;

  if (source === "sandbox" && session) {
    const facilities = sandboxFacilities().filter((f) => viewer.facilities.includes(f.id));
    const facilityId = facilities.find((f) => f.id === param(sp, "facility"))?.id ?? facilities[0].id;
    return { board: buildBoard(sandboxBoardInputs(session.state, facilityId, day)), hasSandbox: true };
  }

  const facilities = (
    await q<{ facility_id: string; facility_name: string }>(
      `SELECT facility_id, facility_name FROM facilities WHERE facility_id = ANY($1) ORDER BY facility_id DESC`,
      [viewer.facilities],
    )
  ).map((f) => ({ id: f.facility_id, name: f.facility_name }));
  const facilityId = facilities.find((f) => f.id === param(sp, "facility"))?.id ?? facilities[0]?.id;
  if (!facilityId) throw new Error("No facility in scope");
  const inputs = await liveBoardInputs({ facilityId, facilities, day, canWrite: !viewer.isDemo });
  return { board: buildBoard(inputs), hasSandbox: !!session };
}
