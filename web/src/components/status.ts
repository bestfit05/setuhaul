/**
 * One vocabulary for every status shown to people: plain-language label, tone and icon.
 * Rules (GOV.UK tag, Carbon status pattern): never colour alone, one colour per meaning, adjectives not verbs,
 * sentence case, and as few distinct statuses as possible.
 */
export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "accent";
export type IconName =
  "clock" | "check" | "x" | "alert" | "send" | "user" | "bot" | "pause" | "dot" | "flag" | "truck" | "ban";

export const STATUS: Record<string, { label: string; tone: Tone; icon: IconName }> = {
  // booking requests
  PENDING_APPROVAL: { label: "Awaiting approval", tone: "warning", icon: "clock" },
  PROPOSED_TO_DRIVER: { label: "Waiting for driver", tone: "accent", icon: "send" },
  APPROVED: { label: "Approved", tone: "success", icon: "check" },
  REJECTED: { label: "Rejected", tone: "danger", icon: "x" },
  CONFLICT: { label: "No longer available", tone: "danger", icon: "alert" },
  EXPIRED: { label: "Expired", tone: "neutral", icon: "clock" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral", icon: "ban" },
  // appointments
  CONFIRMED: { label: "Confirmed", tone: "success", icon: "check" },
  PENDING_CONFIRMATION: { label: "Awaiting warehouse", tone: "warning", icon: "clock" },
  IN_PROGRESS: { label: "Unloading", tone: "info", icon: "truck" },
  COMPLETED: { label: "Completed", tone: "neutral", icon: "check" },
  CANCELLED: { label: "Cancelled", tone: "neutral", icon: "ban" },
  NO_SHOW: { label: "No-show", tone: "danger", icon: "x" },
  // shipments
  PLANNED: { label: "Planned", tone: "neutral", icon: "dot" },
  ASSIGNED: { label: "Assigned", tone: "neutral", icon: "dot" },
  IN_TRANSIT: { label: "On the road", tone: "info", icon: "truck" },
  AT_GATE: { label: "At the gate", tone: "info", icon: "truck" },
  WAITING: { label: "In the yard", tone: "warning", icon: "clock" },
  IN_DOCK: { label: "On a dock", tone: "info", icon: "truck" },
  // yard queue
  WAITING_EARLY: { label: "Early, waiting", tone: "info", icon: "clock" },
  WAITING_LATE: { label: "Late, waiting", tone: "warning", icon: "clock" },
  WAITING_DOCK_UNAVAILABLE: { label: "Dock unavailable", tone: "danger", icon: "alert" },
  CALLED_TO_DOCK: { label: "Called to dock", tone: "info", icon: "send" },
  // messages
  PENDING: { label: "Queued", tone: "neutral", icon: "clock" },
  SENDING: { label: "Sending", tone: "neutral", icon: "send" },
  SENT: { label: "Sent", tone: "info", icon: "send" },
  DELIVERED: { label: "Delivered", tone: "success", icon: "check" },
  READ: { label: "Read", tone: "success", icon: "check" },
  FAILED: { label: "Not delivered", tone: "danger", icon: "alert" },
  BLOCKED: { label: "Blocked", tone: "danger", icon: "ban" },
  UNCERTAIN: { label: "Unknown, check", tone: "danger", icon: "alert" },
  // conversations and cases
  AGENT: { label: "Assistant", tone: "neutral", icon: "bot" },
  HUMAN: { label: "Coordinator", tone: "accent", icon: "user" },
  OPEN: { label: "Open", tone: "warning", icon: "dot" },
  RESOLVED: { label: "Resolved", tone: "success", icon: "check" },
  ESCALATED: { label: "With coordinator", tone: "danger", icon: "flag" },
  WAITING_FOR_DRIVER: { label: "Waiting for driver", tone: "accent", icon: "clock" },
  WAITING_FOR_WAREHOUSE: { label: "Waiting for planner", tone: "warning", icon: "clock" },
  CLOSED: { label: "Closed", tone: "neutral", icon: "dot" },
  // priority / urgency
  CRITICAL: { label: "Critical", tone: "danger", icon: "flag" },
  HIGH: { label: "High", tone: "warning", icon: "flag" },
  NORMAL: { label: "Normal", tone: "neutral", icon: "dot" },
  LOW: { label: "Low", tone: "neutral", icon: "dot" },
  MEDIUM: { label: "Medium", tone: "neutral", icon: "dot" },
  // channels
  SIMULATOR: { label: "Simulator", tone: "accent", icon: "bot" },
  WHATSAPP: { label: "WhatsApp", tone: "success", icon: "send" },
};

export function statusOf(code: string) {
  return (
    STATUS[code] ?? {
      label: code
        .toLowerCase()
        .replaceAll("_", " ")
        .replace(/^./, (c) => c.toUpperCase()),
      tone: "neutral" as Tone,
      icon: "dot" as IconName,
    }
  );
}

export const REASON_LABEL: Record<string, string> = {
  NO_FEASIBLE_SLOT: "No workable slot",
  AFTER_HOURS_APPROVAL: "After-hours approval",
  SAFETY: "Safety issue",
  PENALTY_OR_COMMITMENT: "Penalty or commitment",
  CONTRADICTORY_DATA: "Conflicting information",
  UNRESOLVED_AMBIGUITY: "Unclear request",
  DRIVER_ASKED_FOR_PERSON: "Driver asked for a person",
  AFFECTED_BY_OUTAGE: "Affected by dock outage",
  NOTIFICATION_FAILED: "Message not delivered",
  UNKNOWN_SENDER: "Unknown sender",
  AGENT_UNAVAILABLE: "Assistant unavailable",
  OUT_OF_SCOPE: "Other request",
};

export const ACTION_LABEL: Record<string, string> = {
  MESSAGE_HANDLED: "Driver message answered",
  REQUEST_CREATED: "Slot requested",
  REQUEST_APPROVED: "Request approved",
  REQUEST_REJECTED: "Request rejected",
  REQUEST_EXPIRED: "Request expired",
  REQUEST_WITHDRAWN: "Request withdrawn",
  APPROVAL_CONFLICT: "Approval blocked by a change",
  DECISION_AFTER_EXPIRY: "Decision after expiry",
  ALTERNATIVE_PROPOSED: "Alternative proposed",
  CANCEL_REQUESTED: "Cancellation requested",
  APPOINTMENT_CANCELLED: "Appointment cancelled",
  ESCALATE: "Escalated to coordinator",
  TAKEOVER: "Coordinator took over",
  RESUME_AUTOMATION: "Assistant resumed",
  HUMAN_REPLY: "Coordinator replied",
  OUTBOUND_RESEND: "Message resent",
  DOCK_EVENT: "Dock event logged",
  SEED_IMPORT: "Snapshot imported",
  SETTINGS_SAVED: "Settings changed",
  DEMO_CLOCK_SET: "Demo clock changed",
  ENROLL_WHATSAPP: "WhatsApp number enrolled",
  DISABLE_IDENTITY: "WhatsApp number disabled",
  CHECKIN_GATE_IN: "Gate-in recorded",
  CHECKIN_DOCK_IN: "Dock-in recorded",
  CHECKIN_UNLOAD_DONE: "Unloading completed",
  CASE_ASSIGN: "Case assigned",
  CASE_REASSIGN: "Case reassigned",
  CASE_RESOLVE: "Case resolved",
};

export function actionLabel(a: string) {
  if (a.startsWith("TOOL:"))
    return `Assistant used ${a
      .slice(5)
      .replace(/([A-Z])/g, " $1")
      .toLowerCase()
      .trim()}`;
  return ACTION_LABEL[a] ?? statusOf(a).label;
}
