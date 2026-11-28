/**
 * Traceability to the supplied Google Doc, reviewed 28 November 2026.
 * A tested core path is local automated evidence, not a live-channel certification.
 * Isolated sandbox regressions do not certify the separate production conversation route.
 * Update the acceptance gap when implementation and its focused regression are complete.
 */
import type { DemoScenario } from "@/features/demo/scenarios";

export const REQUIREMENTS_SOURCE = "https://docs.google.com/document/d/1tBV_rwVpd8VGlocox6sPAE8vzwVxx4DaSd7Fq9vUpe4/edit";
export const COVERAGE_REVIEWED_AT = "2026-11-28";
export const COVERAGE_STATUSES = ["tested", "partial", "missing"] as const;
export type CoverageStatus = typeof COVERAGE_STATUSES[number];
export const STORY_IDS = ["US-1.1", "US-1.2", "US-1.3", "US-1.4", "US-2.1", "US-2.2", "US-2.3", "US-3.1", "US-3.2", "US-3.3", "US-3.4", "US-3.5", "US-4.1", "US-4.2", "US-4.3", "US-5.1", "US-5.2", "US-5.3", "US-6.1"] as const;
export type StoryId = typeof STORY_IDS[number];
export type DemoScenarioId = DemoScenario["id"];

export interface StoryCoverage {
  id: StoryId;
  epic: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  status: CoverageStatus;
  acceptance: string;
  evidence: readonly { suite: string; checks: readonly string[] }[];
  remaining: readonly string[];
  demoIds: readonly DemoScenarioId[];
  fixtures: readonly string[];
}

export const STORY_EPICS = [
  {
    "id": 1,
    "title": "Report a delay",
    "optional": false
  },
  {
    "id": 2,
    "title": "Explore options",
    "optional": false
  },
  {
    "id": 3,
    "title": "Book safely under contention",
    "optional": false
  },
  {
    "id": 4,
    "title": "Handle messy reality",
    "optional": false
  },
  {
    "id": 5,
    "title": "Escalate to a human",
    "optional": false
  },
  {
    "id": 6,
    "title": "Facility scheduling tool",
    "optional": true
  }
] as const;

export const STORY_COVERAGE = [
  {
    "id": "US-1.1",
    "epic": 1,
    "title": "Report a delay naturally",
    "status": "partial",
    "acceptance": "Extract the cause, delay and uncertainty from a driver message, and record an exception.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Hinglish delay → disambiguation → options → request → approval",
          "Hindi replies and persisted language switch"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: Hindi ETA and finish constraints are preserved"
        ]
      }
    ],
    "remaining": [
      "Production cause/delay/confidence extraction still needs focused acceptance tests; the production guided fallback recognizes a narrower set of expressions."
    ],
    "demoIds": [
      "delay",
      "hindi",
      "hinglish"
    ],
    "fixtures": [
      "SHP1006",
      "THR001"
    ]
  },
  {
    "id": "US-1.2",
    "epic": 1,
    "title": "Resolve the right shipment",
    "status": "partial",
    "acceptance": "Link a single active assignment automatically; ask exactly one distinguishing question for two assignments.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Disambiguation in the Hinglish journey",
          "Unknown sender cannot access shipment information"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: two assigned shipments require driver selection; unassigned shipments are rejected"
        ]
      }
    ],
    "remaining": [
      "The sandbox tests two-assignment selection. The production DRV004 / THR010 conversation still needs a dedicated exactly-one-question acceptance test."
    ],
    "demoIds": [
      "ambiguous"
    ],
    "fixtures": [
      "DRV004",
      "THR010"
    ]
  },
  {
    "id": "US-1.3",
    "epic": 1,
    "title": "Ask only for missing facts",
    "status": "partial",
    "acceptance": "Reuse backend appointment, dock and priority facts; clarify repair time, total delay and finish constraints.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Guided fallback and model failure recovery"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: uncertain repair duration is not converted to a gate ETA"
        ]
      }
    ],
    "remaining": [
      "Sandbox repair-time clarification is tested. Production tests still need to prove that backend-known facts are not re-asked and repair duration is distinguished from arrival delay."
    ],
    "demoIds": [
      "uncertain"
    ],
    "fixtures": [
      "SHP1013"
    ]
  },
  {
    "id": "US-1.4",
    "epic": 1,
    "title": "Store ETA confidence and source",
    "status": "partial",
    "acceptance": "Persist the ETA source and confidence; treat vague estimates as low confidence and flag ranges for review.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "An older message cannot override a newer ETA"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: uncertain repair duration remains LOW confidence and creates UNCERTAIN_ETA review"
        ]
      }
    ],
    "remaining": [
      "The sandbox conservatively flags uncertain repair timing. Production ETA metadata is stored, but vague wording is not consistently LOW in its fallback and ranges do not consistently create a review flag."
    ],
    "demoIds": [
      "uncertain",
      "hinglish"
    ],
    "fixtures": [
      "SHP1013"
    ]
  },
  {
    "id": "US-2.1",
    "epic": 2,
    "title": "Explore without reserving",
    "status": "tested",
    "acceptance": "Offer available options without creating a hold, and tell the driver they are not held yet.",
    "evidence": [
      {
        "suite": "booking.test.ts",
        "checks": [
          "Showing options never creates holds"
        ]
      },
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Persisted options are resolved when the driver later selects one"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: options create no claims; session approval leaves operational appointments unchanged"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "ask-only"
    ],
    "fixtures": [
      "THR011"
    ]
  },
  {
    "id": "US-2.2",
    "epic": 2,
    "title": "Offer only feasible intervals",
    "status": "tested",
    "acceptance": "Check compatible dock type, weight, ETA, hours, outages and enough continuous time for the full unload.",
    "evidence": [
      {
        "suite": "feasibility.test.ts",
        "checks": [
          "Reefer SHP1010 and heavy SHP1016 compatibility",
          "ETA buffer, driver finish limit, RULE005 and D3 breakdown",
          "75-minute continuous unload and physical dock overrun"
        ]
      },
      {
        "suite": "booking.test.ts",
        "checks": [
          "Full service interval reserved; database rejects overlaps"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "delay",
      "heavy",
      "no-slot"
    ],
    "fixtures": [
      "SHP1010",
      "SHP1016",
      "SHP1009",
      "RULE005",
      "DEVT001"
    ]
  },
  {
    "id": "US-2.3",
    "epic": 2,
    "title": "Choose in a continuing conversation",
    "status": "partial",
    "acceptance": "Compare two or three options, resolve “the second one”, and apply a newly stated latest finish.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "'the second one' resolves against the persisted options actually shown"
        ]
      },
      {
        "suite": "feasibility.test.ts",
        "checks": [
          "Driver latest-finish constraint is respected"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: a finish deadline added with the second-option choice is rechecked",
          "Isolated sandbox: ambiguous finish times require clarification"
        ]
      }
    ],
    "remaining": [
      "The combined ordinal-plus-finish constraint is tested in the isolated sandbox. The production conversation route still needs the same focused regression."
    ],
    "demoIds": [
      "delay",
      "hindi"
    ],
    "fixtures": []
  },
  {
    "id": "US-3.1",
    "epic": 3,
    "title": "Hold and expire a selection",
    "status": "tested",
    "acceptance": "A chosen interval receives an expiring hold; expired holds release capacity and cannot be approved.",
    "evidence": [
      {
        "suite": "booking.test.ts",
        "checks": [
          "Requested interval blocks another truck",
          "Expired request no longer blocks before cleanup; late approval fails"
        ]
      },
      {
        "suite": "concurrency.test.ts",
        "checks": [
          "Approval racing expiry has one consistent outcome"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: hold expiry releases the claim and preserves the original booking"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "delay"
    ],
    "fixtures": []
  },
  {
    "id": "US-3.2",
    "epic": 3,
    "title": "Keep one winner under contention",
    "status": "tested",
    "acceptance": "Ten simultaneous requests for one interval produce one winner and offer alternatives to the others.",
    "evidence": [
      {
        "suite": "concurrency.test.ts",
        "checks": [
          "10 drivers request the same slot at once: exactly one wins",
          "Separate database connections are used"
        ]
      },
      {
        "suite": "booking.test.ts",
        "checks": [
          "Database refuses overlapping active intervals"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "competition"
    ],
    "fixtures": []
  },
  {
    "id": "US-3.3",
    "epic": 3,
    "title": "Recheck before committing",
    "status": "tested",
    "acceptance": "Revalidate a selection at confirmation, explain conflicts, and provide refreshed options.",
    "evidence": [
      {
        "suite": "booking.test.ts",
        "checks": [
          "Outage after request makes approval a CONFLICT"
        ]
      },
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Stale selection is refreshed, not booked"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: a stale option is refreshed after competition; outage before approval conflicts"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "competition",
      "outage"
    ],
    "fixtures": []
  },
  {
    "id": "US-3.4",
    "epic": 3,
    "title": "Make priority allocation defensible",
    "status": "partial",
    "acceptance": "Apply a stated priority policy to competing critical, normal and low-priority loads, with an auditable decision.",
    "evidence": [
      {
        "suite": "concurrency.test.ts",
        "checks": [
          "First successful request wins without overlap"
        ]
      }
    ],
    "remaining": [
      "The planner queue is ordered by priority. Capacity allocation remains first successful commit; priority-based allocation and the SHP1009 comparison lack an acceptance test."
    ],
    "demoIds": [
      "competition"
    ],
    "fixtures": [
      "SHP1009"
    ]
  },
  {
    "id": "US-3.5",
    "epic": 3,
    "title": "Confirm only after warehouse approval",
    "status": "partial",
    "acceptance": "Keep requested and confirmed states distinct; a failed warehouse confirmation email is not proof of approval.",
    "evidence": [
      {
        "suite": "booking.test.ts",
        "checks": [
          "Request → planner approval replaces the appointment and keeps history"
        ]
      },
      {
        "suite": "notifications.test.ts",
        "checks": [
          "Failed driver notification does not duplicate a booking",
          "Unconfigured WhatsApp is BLOCKED, never sent"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: original appointment is retained until planner approval"
        ]
      }
    ],
    "remaining": [
      "Local planner approval is implemented. The OM004 failed warehouse-email workflow and a live WhatsApp confirmation journey are not verified."
    ],
    "demoIds": [
      "delay"
    ],
    "fixtures": [
      "OM004"
    ]
  },
  {
    "id": "US-4.1",
    "epic": 4,
    "title": "Handle duplicate messages safely",
    "status": "partial",
    "acceptance": "Network retries must not create duplicate exceptions or bookings, including the supplied duplicate threads.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Duplicate provider message ID is processed once"
        ]
      },
      {
        "suite": "booking.test.ts",
        "checks": [
          "Idempotency key returns the same request on retry"
        ]
      },
      {
        "suite": "twilio.test.ts",
        "checks": [
          "Stubbed webhook round trip deduplicates retries"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: persisted command retries deduplicate; stale revisions are rejected; visitor state is isolated"
        ]
      }
    ],
    "remaining": [
      "Sandbox command retries and stale-write recovery are tested. Production interruption after inbound-message storage but before reply queuing can still leave a retry without a completed reply."
    ],
    "demoIds": [
      "delay"
    ],
    "fixtures": [
      "THR001",
      "THR009"
    ]
  },
  {
    "id": "US-4.2",
    "epic": 4,
    "title": "Respect cancelled movements",
    "status": "tested",
    "acceptance": "Answer accurately for SHP1019 and never offer new capacity for a cancelled shipment.",
    "evidence": [
      {
        "suite": "feasibility.test.ts",
        "checks": [
          "SHP1019 cancelled shipment gets nothing"
        ]
      },
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Cancelled shipment SHP1019 / DRV008 offers nothing"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: cancelled shipments receive no replacement capacity"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "cancelled"
    ],
    "fixtures": [
      "SHP1019",
      "THR012"
    ]
  },
  {
    "id": "US-4.3",
    "epic": 4,
    "title": "Reflect outages and released capacity",
    "status": "tested",
    "acceptance": "Recompute availability after a dock breakdown or cancellation using the current operational state.",
    "evidence": [
      {
        "suite": "feasibility.test.ts",
        "checks": [
          "D3 excluded during breakdown",
          "APT1008 cancellation frees D2 for waiting SHP1004"
        ]
      },
      {
        "suite": "booking.test.ts",
        "checks": [
          "Outage before approval rejects unsafe commitment"
        ]
      },
      {
        "suite": "checkin.test.ts",
        "checks": [
          "Actual dock-in reserves full unload; completion releases capacity"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: dock outage revalidation rejects an unsafe held interval"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "outage"
    ],
    "fixtures": [
      "SHP1005",
      "APT1008",
      "DEVT001"
    ]
  },
  {
    "id": "US-5.1",
    "epic": 5,
    "title": "Escalate when no safe slot exists",
    "status": "tested",
    "acceptance": "Explain why the reefer movement has no feasible same-day slot and hand it to a coordinator.",
    "evidence": [
      {
        "suite": "feasibility.test.ts",
        "checks": [
          "SHP1015 has no feasible interval during reefer maintenance"
        ]
      },
      {
        "suite": "conversation.test.ts",
        "checks": [
          "No feasible slot creates an escalation case"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: no-slot outcome creates a coordinator handoff"
        ]
      }
    ],
    "remaining": [],
    "demoIds": [
      "no-slot"
    ],
    "fixtures": [
      "SHP1015"
    ]
  },
  {
    "id": "US-5.2",
    "epic": 5,
    "title": "Give the coordinator a full handoff",
    "status": "partial",
    "acceptance": "Include shipment, driver, ETA and confidence, appointment, options tried, failure reasons, constraints and escalation reason.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "No-feasible-slot path creates a case with shipment context"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: no-slot handoff includes arrival constraints and actual rejected rules"
        ]
      }
    ],
    "remaining": [
      "The sandbox tests constraints and rejected rules in its handoff. Production automatic no-slot escalation does not consistently pass saved constraints and options considered; field-by-field production acceptance remains needed."
    ],
    "demoIds": [
      "no-slot",
      "human"
    ],
    "fixtures": [
      "SHP1015"
    ]
  },
  {
    "id": "US-5.3",
    "epic": 5,
    "title": "Route sensitive decisions to a person",
    "status": "partial",
    "acceptance": "Always escalate safety, penalties, compensation, no-slot situations, contradictory data, regulated loads and emergencies.",
    "evidence": [
      {
        "suite": "conversation.test.ts",
        "checks": [
          "Human takeover silences the bot",
          "No-feasible-slot path escalates"
        ]
      },
      {
        "suite": "demo-simulator.test.ts",
        "checks": [
          "Isolated sandbox: coordinator takeover pauses automatic replies"
        ]
      }
    ],
    "remaining": [
      "Sandbox takeover and general production handoff exist. Deterministic production classification and dedicated tests for every mandatory category, including regulated loads and emergencies, remain incomplete."
    ],
    "demoIds": [
      "human"
    ],
    "fixtures": []
  },
  {
    "id": "US-6.1",
    "epic": 6,
    "title": "Re-sequence a whole facility",
    "status": "missing",
    "acceptance": "After ETA or gate changes, propose a facility-wide plan that keeps unloading trucks fixed and minimizes communicated changes.",
    "evidence": [
      {
        "suite": "checkin.test.ts",
        "checks": [
          "In-progress work cannot be rescheduled or cancelled"
        ]
      }
    ],
    "remaining": [
      "Optional facility-wide optimization is not implemented in the web application. Individual safe slot search is not a global re-sequencing tool."
    ],
    "demoIds": [],
    "fixtures": []
  }
] as const satisfies readonly StoryCoverage[];

export function coverageCounts() {
  return {
    tested: STORY_COVERAGE.filter((story) => story.status === "tested").length,
    partial: STORY_COVERAGE.filter((story) => story.status === "partial").length,
    missing: STORY_COVERAGE.filter((story) => story.status === "missing").length,
    total: STORY_COVERAGE.length,
  };
}
