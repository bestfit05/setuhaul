import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";
import { one, q } from "./db";

export type Role = "ADMIN" | "PLANNER" | "COORDINATOR";
export interface Staff {
  userId: string;
  email: string;
  name: string;
  role: Role;
  facilities: string[];
  isDemo: false;
}

/** Read-only page access is deliberately separate from an authenticated staff identity. */
export interface DemoViewer {
  name: string;
  role: "VIEWER";
  facilities: string[];
  isDemo: true;
}
export type WorkspaceAccess = Staff | DemoViewer;
type FacilityScope = Pick<Staff, "facilities">;

export function publicDemoEnabled(): boolean {
  return process.env.PUBLIC_DEMO_MODE === "true";
}

/** Only explicitly public page readers may use this; never use it to authorize a mutation. */
export async function requireWorkspaceAccess(): Promise<WorkspaceAccess> {
  const staff = await currentStaff();
  if (staff) return staff;
  if (!publicDemoEnabled()) redirect("/staff/sign-in");
  return { name: "Demo visitor", role: "VIEWER", facilities: ["FAC-JAI-01", "FAC-GGN-01"], isDemo: true };
}

export async function currentStaff(): Promise<Staff | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const r = await one<{ role: Role; display_name: string; active: boolean }>(
    `SELECT role, display_name, active FROM staff_roles WHERE user_id = $1`,
    [session.user.id],
  );
  if (!r?.active) return null;
  const facilities =
    r.role === "ADMIN"
      ? (await q<{ facility_id: string }>(`SELECT facility_id FROM facilities`)).map((f) => f.facility_id)
      : (
          await q<{ facility_id: string }>(`SELECT facility_id FROM staff_facility_scopes WHERE user_id = $1`, [
            session.user.id,
          ])
        ).map((f) => f.facility_id);
  return {
    userId: session.user.id,
    email: session.user.email,
    name: r.display_name,
    role: r.role,
    facilities,
    isDemo: false,
  };
}

/** Server-side gate for pages and actions. Never trust the client for role or facility. */
export async function requireStaff(roles?: Role[]): Promise<Staff> {
  const s = await currentStaff();
  if (!s) redirect("/staff/sign-in");
  if (roles && !roles.includes(s.role)) redirect("/dashboard?denied=1");
  return s;
}

export class Forbidden extends Error {}

export function assertFacility(s: FacilityScope, facilityId: string | null | undefined) {
  if (!facilityId || !s.facilities.includes(facilityId)) throw new Forbidden("Outside your facility scope");
}

export async function assertShipmentScope(s: FacilityScope, shipmentId: string) {
  const r = await one<{ f: string }>(`SELECT destination_facility_id AS f FROM shipments WHERE shipment_id = $1`, [
    shipmentId,
  ]);
  assertFacility(s, r?.f);
}

export async function assertRequestScope(s: Staff, requestId: string) {
  const r = await one<{ f: string }>(
    `SELECT s.destination_facility_id AS f FROM booking_requests br JOIN shipments s USING(shipment_id) WHERE br.request_id = $1`,
    [requestId],
  );
  assertFacility(s, r?.f);
}

export async function assertThreadScope(s: Staff, threadId: string) {
  const r = await one<{ f: string | null }>(
    `SELECT COALESCE(sh.destination_facility_id,
       (SELECT destination_facility_id FROM shipments WHERE driver_id = t.driver_id ORDER BY latest_eta_ts LIMIT 1)) AS f
       FROM chat_threads t LEFT JOIN shipments sh ON sh.shipment_id = t.shipment_id WHERE t.thread_id = $1`,
    [threadId],
  );
  assertFacility(s, r?.f);
}
