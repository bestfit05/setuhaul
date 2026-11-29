import { NextRequest, NextResponse } from "next/server";
import { currentStaff, publicDemoEnabled } from "@/lib/staff";
import { DemoEnvelopeSchema } from "@/features/demo/commands";
import { createDemo, mutateDemo, readDemo } from "@/features/demo/repository";
import { applyDemoCommand, demoView, DemoError } from "@/features/demo/state";
import { getDemoScenario } from "@/features/demo/scenarios";
import { interpretDriver } from "@/features/demo/interpret";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const COOKIE = "setuhaul_demo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
async function access() {
  if (!publicDemoEnabled() && !(await currentStaff())) throw new DemoError("Sign in to use the demo.", 401);
}
function sessionId(req: NextRequest) {
  const value = req.cookies.get(COOKIE)?.value;
  return value && UUID.test(value) ? value : null;
}
function failure(error: unknown) {
  if (error instanceof DemoError) return json({ error: error.message }, error.status);
  console.error("Demo request failed", error instanceof Error ? error.name : "UnknownError");
  return json({ error: "The demo is temporarily unavailable. Please try again." }, 503);
}

export async function GET(req: NextRequest) {
  try {
    await access();
    const sid = sessionId(req);
    const existing = sid ? await readDemo(sid) : null;
    const record =
      existing ?? (await createDemo(getDemoScenario(req.nextUrl.searchParams.get("scenario") ?? "delay").id));
    const response = json(demoView(record.state));
    // Site-wide path so the Planner, Shipments and Yard pages can show this sandbox; refreshed on every load.
    response.cookies.set(COOKIE, record.state.sessionId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 7200,
      path: "/",
    });
    return response;
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await access();
    // Browser commands must originate from this deployment. This route never authorizes live staff actions.
    const origin = req.headers.get("origin");
    const allowed = new Set([
      req.nextUrl.origin,
      ...(process.env.BETTER_AUTH_URL ? [new URL(process.env.BETTER_AUTH_URL).origin] : []),
    ]);
    if (!origin || !allowed.has(origin)) throw new DemoError("Request origin is not allowed.", 403);
    if (Number(req.headers.get("content-length") ?? 0) > 8192) throw new DemoError("Message is too large.", 413);
    const raw = await req.text();
    if (raw.length > 8192) throw new DemoError("Message is too large.", 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new DemoError("Invalid demo command.");
    }
    const parsed = DemoEnvelopeSchema.safeParse(body);
    if (!parsed.success) throw new DemoError("Invalid demo command or message.");
    const sid = sessionId(req);
    const record = sid ? await readDemo(sid) : null;
    if (!sid || !record) throw new DemoError("This demo session expired. Refresh to start another.", 410);
    const { id, ...command } = parsed.data;
    if (record.state.seenCommands.includes(id)) return json(demoView(record.state));
    const interpretation =
      command.action === "send" && record.state.mode === "AGENT" && record.state.shipmentId
        ? await interpretDriver(
            command.text,
            record.state.language,
            Boolean(record.state.analysis?.options.length),
            record.state.modelTurns,
          )
        : undefined;
    const updated = await mutateDemo(sid, record.revision, id, (state) =>
      applyDemoCommand(state, command, interpretation),
    );
    return json(demoView(updated));
  } catch (error) {
    return failure(error);
  }
}
