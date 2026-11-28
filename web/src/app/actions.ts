"use server";
/**
 * Server actions. Every action re-checks the session, role and facility scope on the server, calls a domain
 * service, schedules job processing, and redirects back with a visible outcome.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { newId, one, q, withTx } from "@/lib/db";
import { assertFacility, assertRequestScope, assertShipmentScope, assertThreadScope, Forbidden, requireStaff, type Role } from "@/lib/staff";
import { upsertStaffUser } from "@/lib/staff-admin";
import { approveCancellation, approveRequest, DomainError, proposeAlternative, rejectRequest } from "@/domain/booking";
import { audit } from "@/domain/audit";
import { demoNow, setDemoClock } from "@/domain/clock";
import { createEscalation } from "@/domain/escalation";
import { t } from "@/domain/i18n";
import { enqueueMessage, threadLanguage } from "@/domain/outbox";
import { getSetting, setSetting } from "@/domain/settings";
import { handleInbound } from "@/channels/conversation";
import { resendOutbound, tick } from "@/jobs/worker";

function back(path: string, kind: "ok" | "error", msg: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(msg)}`);
}

async function guarded(path: string, fn: () => Promise<string>) {
  let msg: string;
  try {
    msg = await fn();
  } catch (e) {
    if (e instanceof Forbidden) back(path, "error", "You don't have access to that facility.");
    if (e instanceof DomainError) back(path, "error", e.message);
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    console.error(e);
    back(path, "error", `Something went wrong: ${(e as Error).message}`);
  }
  after(async () => { await tick().catch(() => {}); });
  revalidatePath(path.split("?")[0]);
  back(path, "ok", msg);
}

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function signOut() {
  await auth.api.signOut({ headers: await headers() });
  redirect("/dashboard");
}

// ---------- planner ----------
export async function approveAction(f: FormData) {
  const staff = await requireStaff(["PLANNER", "ADMIN"]);
  const id = s(f, "request_id"), path = s(f, "back") || "/approvals";
  await guarded(path, async () => {
    await assertRequestScope(staff, id);
    const type = (await one(`SELECT request_type FROM booking_requests WHERE request_id = $1`, [id]))?.request_type;
    const r = type === "CANCEL" ? await approveCancellation(id, `planner:${staff.userId}`) : await approveRequest(id, `planner:${staff.userId}`);
    if (r.status === "APPROVED") return `Approved ${id}${r.appointment_id ? ` → ${r.appointment_id}` : ""}. Driver notified.`;
    if (r.status === "CONFLICT") throw new DomainError("CONFLICT", `Not booked: ${r.reasons?.join("; ")}. The driver was told and keeps their old booking.`);
    if (r.status === "EXPIRED") throw new DomainError("EXPIRED", "The request expired before approval. The driver was told.");
    throw new DomainError(r.status, `Request is ${r.status.replace("ALREADY_", "already ").toLowerCase()}.`);
  });
}

export async function rejectAction(f: FormData) {
  const staff = await requireStaff(["PLANNER", "ADMIN"]);
  const id = s(f, "request_id"), reason = s(f, "reason"), path = s(f, "back") || "/approvals";
  await guarded(path, async () => {
    await assertRequestScope(staff, id);
    const r = await rejectRequest(id, `planner:${staff.userId}`, reason);
    if (r.status !== "REJECTED") throw new DomainError(r.status, `Request is ${r.status}`);
    return `Rejected ${id}. Driver notified with your reason.`;
  });
}

export async function proposeAction(f: FormData) {
  const staff = await requireStaff(["PLANNER", "ADMIN"]);
  const shipmentId = s(f, "shipment_id"), slotId = s(f, "slot_id"), path = s(f, "back") || "/approvals";
  await guarded(path, async () => {
    await assertShipmentScope(staff, shipmentId);
    const r = await proposeAlternative({ shipmentId, slotId, actor: staff.userId, note: s(f, "note") || undefined });
    if (r.status !== "PROPOSED_TO_DRIVER") throw new DomainError(r.status, `Could not propose: ${(r as { reasons?: string[] }).reasons?.join("; ")}`);
    return `Proposed ${r.dock} ${r.start}-${r.end} to the driver${"notified" in r && !r.notified ? " (no conversation linked: contact the driver directly)" : ""}. Waiting for their consent.`;
  });
}

export async function recordCheckinAction(f: FormData) {
  const staff = await requireStaff(["PLANNER", "ADMIN"]);
  const shipmentId = s(f, "shipment_id"), event = s(f, "event"), dockId = s(f, "dock_id") || null, path = s(f, "back") || "/yard";
  await guarded(path, async () => {
    await assertShipmentScope(staff, shipmentId);
    const now = await demoNow();
    await withTx(async (tx) => {
      const ship = (await one(`SELECT destination_facility_id FROM shipments WHERE shipment_id = $1`, [shipmentId], tx))!;
      const before = await one(`SELECT * FROM facility_checkins WHERE shipment_id = $1`, [shipmentId], tx);
      if (event === "GATE_IN") {
        await q(`INSERT INTO facility_checkins(checkin_id, shipment_id, facility_id, gate_in_ts, yard_queue_enter_ts, arrival_state, queue_state, updated_at)
                 VALUES ($1,$2,$3,$4,$4,'LATE','WAITING_LATE',$4)
                 ON CONFLICT (shipment_id) DO UPDATE SET gate_in_ts = EXCLUDED.gate_in_ts, yard_queue_enter_ts = EXCLUDED.gate_in_ts,
                   queue_state = 'WAITING_LATE', updated_at = EXCLUDED.updated_at`, [newId("CHK"), shipmentId, ship.destination_facility_id, now], tx);
        await q(`UPDATE shipments SET current_status = 'WAITING', updated_at = $2 WHERE shipment_id = $1`, [shipmentId, now], tx);
      } else if (event === "DOCK_IN") {
        if (!dockId) throw new DomainError("DOCK_REQUIRED", "Choose the dock");
        await q(`UPDATE facility_checkins SET dock_in_ts = $2, unload_start_ts = $2, actual_dock_id = $3, queue_state = 'IN_DOCK', updated_at = $2 WHERE shipment_id = $1`, [shipmentId, now, dockId], tx);
        await q(`UPDATE shipments SET current_status = 'IN_DOCK', updated_at = $2 WHERE shipment_id = $1`, [shipmentId, now], tx);
        await q(`UPDATE appointments SET appointment_status = 'IN_PROGRESS', updated_at = now() WHERE shipment_id = $1 AND is_current AND appointment_status = 'CONFIRMED'`, [shipmentId], tx);
      } else if (event === "UNLOAD_DONE") {
        await q(`UPDATE facility_checkins SET unload_end_ts = $2, gate_out_ts = $2, queue_state = 'COMPLETED', updated_at = $2 WHERE shipment_id = $1`, [shipmentId, now], tx);
        await q(`UPDATE shipments SET current_status = 'COMPLETED', updated_at = $2 WHERE shipment_id = $1`, [shipmentId, now], tx);
        await q(`UPDATE appointments SET appointment_status = 'COMPLETED', updated_at = now() WHERE shipment_id = $1 AND is_current AND appointment_status IN ('CONFIRMED','IN_PROGRESS')`, [shipmentId], tx);
        await q(`UPDATE reservations SET status = 'RELEASED', released_at = now() WHERE shipment_id = $1 AND status = 'ACTIVE' AND kind = 'BOOKING'`, [shipmentId], tx);
      } else throw new DomainError("BAD_EVENT", "Unknown event");
      await audit(tx, { actor: `planner:${staff.userId}`, action: `CHECKIN_${event}`, entityType: "shipment", entityId: shipmentId, before, after: { event, dockId, at: now } });
    });
    return `Recorded ${event.replace("_", " ").toLowerCase()} for ${shipmentId}.`;
  });
}

export async function dockEventAction(f: FormData) {
  const staff = await requireStaff(["PLANNER", "ADMIN"]);
  const dockId = s(f, "dock_id"), type = s(f, "event_type"), path = s(f, "back") || "/yard";
  await guarded(path, async () => {
    const dock = await one(`SELECT facility_id, dock_code FROM docks WHERE dock_id = $1`, [dockId]);
    assertFacility(staff, dock?.facility_id);
    const now = await demoNow();
    const day = now.toISOString().slice(0, 10);
    const start = new Date(`${s(f, "start_date") || day}T${s(f, "start")}:00+05:30`);
    const end = s(f, "end") ? new Date(`${s(f, "start_date") || day}T${s(f, "end")}:00+05:30`) : null;
    const reason = s(f, "reason");
    if (!reason) throw new DomainError("REASON_REQUIRED", "Give a reason");
    const affected = await withTx(async (tx) => {
      const id = newId("DEVT");
      await q(`INSERT INTO dock_status_events VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, dockId, type, start, end, reason, now], tx);
      await audit(tx, { actor: `planner:${staff.userId}`, action: "DOCK_EVENT", entityType: "dock", entityId: dockId, reason, after: { type, start, end } });
      if (!["BREAKDOWN", "MAINTENANCE", "MANUAL_BLOCK"].includes(type)) return 0;
      // Future commitments the outage now breaks become review tasks; nothing is silently moved.
      const hits = await q(`SELECT r.shipment_id, r.kind, r.request_id, r.appointment_id FROM reservations r
                             WHERE r.dock_id = $1 AND r.status = 'ACTIVE' AND r.during && tstzrange($2, COALESCE($3, 'infinity'::timestamptz))`,
        [dockId, start, end], tx);
      for (const h of hits) {
        const thread = (await one(`SELECT thread_id FROM chat_threads WHERE shipment_id = $1 ORDER BY opened_at DESC LIMIT 1`, [h.shipment_id], tx))?.thread_id ?? null;
        await createEscalation(tx, { reasonCode: "AFFECTED_BY_OUTAGE", shipmentId: h.shipment_id, threadId: thread, actor: `planner:${staff.userId}`,
          summary: `${type} on ${dock!.dock_code} ${start.toISOString()} affects ${h.kind.toLowerCase()} ${h.appointment_id ?? h.request_id}. Re-plan with the driver.` });
      }
      return hits.length;
    });
    return `Logged ${type.toLowerCase()} on ${dock!.dock_code}. ${affected} affected commitment(s) sent to Exceptions.`;
  });
}

// ---------- coordinator ----------
export async function takeoverAction(f: FormData) {
  const staff = await requireStaff(["COORDINATOR", "ADMIN", "PLANNER"]);
  const threadId = s(f, "thread_id"), path = `/inbox/${threadId}`;
  await guarded(path, async () => {
    await assertThreadScope(staff, threadId);
    await withTx(async (tx) => {
      await q(`UPDATE conversation_state SET mode = 'HUMAN', assigned_to = $2, updated_at = now() WHERE thread_id = $1`, [threadId, staff.userId], tx);
      await enqueueMessage(tx, { threadId, body: t("human_joined", await threadLanguage(tx, threadId)), causedBy: `takeover:${staff.userId}` });
      await audit(tx, { actor: `coordinator:${staff.userId}`, action: "TAKEOVER", entityType: "chat_thread", entityId: threadId });
    });
    return "You're now handling this conversation. Automated replies are paused.";
  });
}

export async function resumeAction(f: FormData) {
  const staff = await requireStaff(["COORDINATOR", "ADMIN", "PLANNER"]);
  const threadId = s(f, "thread_id"), path = `/inbox/${threadId}`;
  await guarded(path, async () => {
    await assertThreadScope(staff, threadId);
    await withTx(async (tx) => {
      // Fresh model context after a human segment; the transcript stays in chat_messages.
      await q(`UPDATE conversation_state SET mode = 'AGENT', assigned_to = NULL, agent_messages = '[]'::jsonb, fallback_step = NULL, updated_at = now() WHERE thread_id = $1`, [threadId], tx);
      await enqueueMessage(tx, { threadId, body: t("automation_resumed", await threadLanguage(tx, threadId)), causedBy: `resume:${staff.userId}` });
      await audit(tx, { actor: `coordinator:${staff.userId}`, action: "RESUME_AUTOMATION", entityType: "chat_thread", entityId: threadId, reason: s(f, "note") || null });
    });
    return "Automation resumed.";
  });
}

export async function replyAction(f: FormData) {
  const staff = await requireStaff(["COORDINATOR", "ADMIN", "PLANNER"]);
  const threadId = s(f, "thread_id"), body = s(f, "body"), path = `/inbox/${threadId}`;
  await guarded(path, async () => {
    await assertThreadScope(staff, threadId);
    if (!body) throw new DomainError("EMPTY", "Write a message first");
    const mode = (await one(`SELECT mode FROM conversation_state WHERE thread_id = $1`, [threadId]))?.mode;
    if (mode !== "HUMAN") throw new DomainError("NOT_TAKEN_OVER", "Take over the conversation before replying, so the bot doesn't answer at the same time.");
    await withTx(async (tx) => {
      await enqueueMessage(tx, { threadId, body, causedBy: `coordinator:${staff.userId}` });
      await audit(tx, { actor: `coordinator:${staff.userId}`, action: "HUMAN_REPLY", entityType: "chat_thread", entityId: threadId });
    });
    return "Reply queued.";
  });
}

export async function resendAction(f: FormData) {
  const staff = await requireStaff(["COORDINATOR", "ADMIN", "PLANNER"]);
  const id = s(f, "outbound_id"), path = s(f, "back") || "/inbox";
  await guarded(path, async () => {
    const r = await one(`SELECT thread_id FROM outbound_messages WHERE outbound_id = $1`, [id]);
    if (r?.thread_id) await assertThreadScope(staff, r.thread_id);
    const ok = await resendOutbound(id, `staff:${staff.userId}`);
    if (!ok) throw new DomainError("NOT_RESENDABLE", "Only failed, blocked or uncertain messages can be resent.");
    return "Message re-queued. The booking itself was not changed.";
  });
}

export async function caseAction(f: FormData) {
  const staff = await requireStaff(["COORDINATOR", "ADMIN", "PLANNER"]);
  const id = s(f, "case_id"), op = s(f, "op"), path = s(f, "back") || "/exceptions";
  await guarded(path, async () => {
    const c = await one(`SELECT facility_id, status FROM escalation_cases WHERE case_id = $1`, [id]);
    if (c?.facility_id) assertFacility(staff, c.facility_id);
    if (op === "assign") {
      await q(`UPDATE escalation_cases SET owner_user_id = $2, status = 'IN_PROGRESS', updated_at = now() WHERE case_id = $1`, [id, staff.userId]);
    } else if (op === "reassign") {
      const to = s(f, "owner");
      await q(`UPDATE escalation_cases SET owner_user_id = $2, updated_at = now(), next_action = COALESCE(NULLIF($3,''), next_action) WHERE case_id = $1`, [id, to, s(f, "next_action")]);
    } else if (op === "resolve") {
      const resolution = s(f, "resolution");
      if (!resolution) throw new DomainError("REASON_REQUIRED", "Record how it was resolved");
      await q(`UPDATE escalation_cases SET status = 'RESOLVED', resolution = $2, next_action = NULLIF($3,''), resolved_at = now(), updated_at = now() WHERE case_id = $1`,
        [id, resolution, s(f, "next_action")]);
    }
    await audit((await import("@/lib/db")).getPool(), { actor: `staff:${staff.userId}`, action: `CASE_${op.toUpperCase()}`, entityType: "escalation_case", entityId: id, reason: s(f, "resolution") || null, before: { status: c?.status } });
    return `Case ${id} ${op === "resolve" ? "resolved" : "updated"}.`;
  });
}

// ---------- admin ----------
export async function saveStaffAction(f: FormData) {
  await requireStaff(["ADMIN"]);
  await guarded("/admin", async () => {
    const role = s(f, "role") as Role;
    if (!["ADMIN", "PLANNER", "COORDINATOR"].includes(role)) throw new DomainError("BAD_ROLE", "Pick a role");
    await upsertStaffUser({ email: s(f, "email"), name: s(f, "name"), password: s(f, "password") || undefined, role, facilities: f.getAll("facilities").map(String) });
    return `Saved ${s(f, "email")}.`;
  });
}

export async function enrollDriverAction(f: FormData) {
  const staff = await requireStaff(["ADMIN"]);
  await guarded("/admin", async () => {
    const driverId = s(f, "driver_id");
    const digits = s(f, "wa_id").replace(/\D/g, "");
    if (digits.length < 10) throw new DomainError("BAD_NUMBER", "Enter the full WhatsApp number with country code");
    if (s(f, "consent") !== "yes") throw new DomainError("CONSENT", "Confirm the driver agreed to receive messages on this number");
    await q(`INSERT INTO channel_identities(identity_id, driver_id, channel, external_id, phone_e164, environment, enrolled_by, opted_in_at)
             VALUES ($1,$2,'WHATSAPP',$3,$4,$5,$6, now())
             ON CONFLICT (channel, external_id) DO UPDATE SET driver_id = EXCLUDED.driver_id, active = TRUE, environment = EXCLUDED.environment`,
      [newId("CID"), driverId, digits, `+${digits}`, s(f, "environment") || "TEST", staff.userId]);
    await audit((await import("@/lib/db")).getPool(), { actor: `admin:${staff.userId}`, action: "ENROLL_WHATSAPP", entityType: "driver", entityId: driverId, after: { number: `••••${digits.slice(-4)}` } });
    return `Enrolled WhatsApp ••••${digits.slice(-4)} for ${driverId}.`;
  });
}

export async function disableIdentityAction(f: FormData) {
  const staff = await requireStaff(["ADMIN"]);
  await guarded("/admin", async () => {
    await q(`UPDATE channel_identities SET active = FALSE WHERE identity_id = $1`, [s(f, "identity_id")]);
    await audit((await import("@/lib/db")).getPool(), { actor: `admin:${staff.userId}`, action: "DISABLE_IDENTITY", entityType: "channel_identity", entityId: s(f, "identity_id") });
    return "Identity disabled.";
  });
}

export async function saveSettingsAction(f: FormData) {
  const staff = await requireStaff(["ADMIN"]);
  await guarded("/admin", async () => {
    const policy = await getSetting("booking_policy");
    const cost = await getSetting("cost_controls");
    const num = (k: string, d: number) => { const v = Number(s(f, k)); return Number.isFinite(v) && v > 0 ? v : d; };
    await setSetting("booking_policy", { ...policy, request_ttl_min: num("request_ttl_min", policy.request_ttl_min),
      proposal_ttl_min: num("proposal_ttl_min", policy.proposal_ttl_min), auto_confirm: false }, staff.userId);
    await setSetting("cost_controls", { ...cost, zero_cost_mode: f.get("zero_cost_mode") === "on",
      daily_model_calls: num("daily_model_calls", cost.daily_model_calls),
      monthly_model_budget_usd: s(f, "monthly_model_budget_usd") !== "" && Number.isFinite(Number(s(f, "monthly_model_budget_usd")))
        ? Math.max(0, Number(s(f, "monthly_model_budget_usd"))) : cost.monthly_model_budget_usd,
      daily_whatsapp_sends: num("daily_whatsapp_sends", cost.daily_whatsapp_sends),
      allow_template_sends: f.get("allow_template_sends") === "on" }, staff.userId);
    await q(`INSERT INTO app_settings(key, value, updated_by) VALUES ('fault_injection', $1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify({ fail_simulator_sends: Math.max(0, Number(s(f, "fail_simulator_sends")) || 0) }), staff.userId]);
    await audit((await import("@/lib/db")).getPool(), { actor: `admin:${staff.userId}`, action: "SETTINGS_SAVED", entityType: "app_settings" });
    return "Settings saved.";
  });
}

export async function demoClockAction(f: FormData) {
  const staff = await requireStaff(["ADMIN", "PLANNER"]);
  const path = s(f, "back") || "/admin";
  await guarded(path, async () => {
    const iso = `${s(f, "date") || "2026-08-04"}T${s(f, "time")}:00+05:30`;
    await setDemoClock(iso, f.get("running") === "on" ? "running" : "frozen", staff.userId);
    await audit((await import("@/lib/db")).getPool(), { actor: `staff:${staff.userId}`, action: "DEMO_CLOCK_SET", entityType: "app_settings", after: { iso } });
    return `Demo clock set to ${s(f, "time")}.`;
  });
}

export async function runJobsAction(f: FormData) {
  await requireStaff();
  const path = s(f, "back") || "/admin";
  let r: Awaited<ReturnType<typeof tick>>;
  try { r = await tick(); } catch (e) { back(path, "error", (e as Error).message); }
  revalidatePath(path);
  back(path, "ok", `Jobs run: ${r!.expired} expired, ${r!.inbound} inbound processed, ${r!.outbound} sent.`);
}

// ---------- simulator ----------
export async function simulatorSendAction(f: FormData) {
  const staff = await requireStaff();
  const driverId = s(f, "driver_id"), text = s(f, "text"), path = `/simulator?driver=${driverId}`;
  if (!text) back(path, "error", "Type a message");
  const ship = await one(`SELECT destination_facility_id FROM shipments WHERE driver_id = $1 LIMIT 1`, [driverId]);
  try { assertFacility(staff, ship?.destination_facility_id); } catch { back(path, "error", "That driver is outside your facility scope."); }
  const id = `sim-${crypto.randomUUID()}`;
  await q(`INSERT INTO inbound_events(event_id, channel, event_kind, external_sender, provider_ts, payload, correlation_id, status)
           VALUES ($1,'SIMULATOR','MESSAGE',$2, now(), $3, $4, 'DONE')`, [`msg:${id}`, `sim-${driverId}`, JSON.stringify({ id, text: { body: text } }), id]);
  const r = await handleInbound({ channel: "SIMULATOR", externalSender: `sim-${driverId}`, text, providerMessageId: id, providerTs: new Date(), correlationId: id });
  await tick().catch(() => {});
  revalidatePath("/simulator");
  back(path, "ok",
    r.status === "REPLIED" ? (r.engine === "model" ? "Answered by the AI agent." : `Answered by the guided fallback (${r.fallbackReason}).`) : r.status);
}
