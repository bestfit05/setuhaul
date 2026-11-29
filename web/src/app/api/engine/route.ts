import { NextRequest, NextResponse } from "next/server";
import { currentStaff, publicDemoEnabled } from "@/lib/staff";
import { buildEnginePlannerView } from "@/features/engine-inspector/view";
import type { EngineInspectorQuery } from "@/features/engine-inspector/model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const PUBLIC_FIXTURE_FACILITIES = ["FAC-JAI-01", "FAC-GGN-01"] as const;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** GET-only fictional planning. Staff scope is preserved even when public preview is enabled. */
export async function GET(request: NextRequest) {
  try {
    const staff = await currentStaff();
    if (!staff && !publicDemoEnabled()) return json({ error: "Sign in to use the slot planner." }, 401);
    const query: EngineInspectorQuery = {};
    for (const key of ["shipment", "eta", "latestFinish"] as const) {
      const values = request.nextUrl.searchParams.getAll(key);
      if (values.length) query[key] = values.length === 1 ? values[0] : values;
    }
    const view = buildEnginePlannerView(query, staff?.facilities ?? PUBLIC_FIXTURE_FACILITIES);
    return json(view, view.error ? 400 : 200);
  } catch {
    // Authentication/database errors can contain sensitive connection details. Do not serialize them.
    console.error("Engine preview request failed");
    return json({ error: "The slot planner is temporarily unavailable. Please try again." }, 503);
  }
}
