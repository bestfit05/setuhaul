import { maintainSlotCalendar, tick } from "@/jobs/worker";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Wakeup for background work. Called by Vercel Cron (Authorization: Bearer CRON_SECRET) or manually. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("Unauthorized", { status: 401 });
  const work = await tick();
  const slotsAdded = await maintainSlotCalendar();
  return Response.json({ ...work, slotsAdded });
}
