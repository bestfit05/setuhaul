import { beforeEach, describe, expect, it } from "vitest";
import { handleInbound } from "@/channels/conversation";
import { approveRequest } from "@/domain/booking";
import { resendOutbound, tick } from "@/jobs/worker";
import { one, q } from "@/lib/db";
import { resetDb } from "./helpers";

let n = 0;
const msg = (driver: string, text: string) =>
  handleInbound({
    channel: "SIMULATOR",
    externalSender: `sim-${driver}`,
    text,
    providerMessageId: `n-${++n}-${Date.now()}`,
    providerTs: new Date(),
    correlationId: "notif",
  });

describe("failed notification recovery", () => {
  beforeEach(resetDb);

  it("a failed confirmation message does not roll back or duplicate the booking; resend re-queues text only", async () => {
    await msg("DRV012", "reaching 11:10");
    await msg("DRV012", "1");
    await tick(); // deliver the conversation replies so far
    const req = (await one(
      `SELECT request_id FROM booking_requests WHERE shipment_id='SHP1012' AND status='PENDING_APPROVAL'`,
    ))!;
    await q(`INSERT INTO app_settings(key, value) VALUES ('fault_injection', '{"fail_simulator_sends":1}')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    const res = await approveRequest(req.request_id, "planner");
    await tick();
    const out = (await one(`SELECT outbound_id, status FROM outbound_messages WHERE caused_by = $1`, [
      req.request_id,
    ]))!;
    expect(out.status).toBe("FAILED");
    expect(
      await one(`SELECT reason_code FROM escalation_cases WHERE reason_code = 'NOTIFICATION_FAILED'`),
    ).toBeTruthy();
    const appt = (await one(`SELECT appointment_status, is_current FROM appointments WHERE appointment_id = $1`, [
      res.appointment_id,
    ]))!;
    expect(appt).toEqual({ appointment_status: "CONFIRMED", is_current: true });

    expect(await resendOutbound(out.outbound_id, "coordinator")).toBe(true);
    await tick();
    expect((await one(`SELECT status FROM outbound_messages WHERE outbound_id = $1`, [out.outbound_id]))!.status).toBe(
      "DELIVERED",
    );
    const active = (await one(`SELECT COUNT(*)::int n FROM appointments WHERE shipment_id = 'SHP1012'
                                AND appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')`))!.n;
    expect(active).toBe(1); // exactly one active booking: the resend did not re-run the booking
    const history = (await one(
      `SELECT COUNT(*)::int n FROM appointments WHERE shipment_id = 'SHP1012' AND appointment_id = 'APT1012A'`,
    ))!.n;
    expect(history).toBe(1); // seeded cancelled history preserved
  });

  it("WhatsApp send without configuration is BLOCKED, never reported as sent", async () => {
    await q(
      `INSERT INTO channel_identities(identity_id, driver_id, channel, external_id, environment) VALUES ('CID-T','DRV013','WHATSAPP','919000000013','TEST')`,
    );
    const r = await handleInbound({
      channel: "WHATSAPP",
      externalSender: "919000000013",
      text: "late",
      providerMessageId: "wamid.T1",
      providerTs: new Date(),
      correlationId: "t",
    });
    expect(r.status).toBe("REPLIED");
    await tick();
    const out = (await one(`SELECT status, last_error FROM outbound_messages WHERE thread_id = $1`, [r.threadId]))!;
    expect(out.status).toBe("BLOCKED");
    expect(out.last_error).toMatch(/not configured/);
  });
});
