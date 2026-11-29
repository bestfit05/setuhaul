import { z } from "zod";
import { DEMO_SCENARIOS } from "./scenarios";

const text = z.string().trim().min(1).max(1000);
/** A command ID makes retrying the same HTTP request safe. No client-supplied session IDs. */
export const DemoCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("send"), text }),
  z.object({ action: z.literal("select"), optionId: z.string().min(1).max(160) }),
  z.object({ action: z.literal("shipment"), shipmentId: z.string().min(1).max(40) }),
  z.object({ action: z.literal("approve"), requestId: z.string().min(1).max(40) }),
  z.object({
    action: z.literal("reject"),
    requestId: z.string().min(1).max(40),
    reason: z.string().trim().min(1).max(160),
  }),
  z.object({ action: z.literal("compete") }),
  z.object({ action: z.literal("outage") }),
  z.object({ action: z.literal("expire") }),
  z.object({ action: z.literal("takeover") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("operatorReply"), text }),
  z.object({ action: z.literal("language"), language: z.enum(["en", "hi", "hinglish"]) }),
  z.object({ action: z.literal("driver"), driverId: z.string().regex(/^DRV\d{3}$/) }),
  z.object({ action: z.literal("offerNextDay"), driverId: z.string().regex(/^DRV\d{3}$/) }),
  z.object({ action: z.literal("respondProposal"), accept: z.boolean() }),
  z.object({
    action: z.literal("reset"),
    scenarioId: z.string().refine((id) => DEMO_SCENARIOS.some((s) => s.id === id), "Unknown scenario"),
  }),
]);
export const DemoEnvelopeSchema = z.object({ id: z.uuid() }).and(DemoCommandSchema);
