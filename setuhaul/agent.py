"""Conversation agent: Claude reads the driver's message, asks only for missing facts, and calls tools.

Code, not the model, owns: driver identity (from phone number), de-duplication of retried messages, every
capacity decision, and the persisted conversation history.
"""
from __future__ import annotations

import json
from dataclasses import dataclass

from . import chat_store, config, escalation
from .clock import Clock, fmt_ts, hhmm, parse_ts
from .db import row, write_txn
from .tools import TOOL_DEFINITIONS, ToolContext, run_tool, tool_result_json

SYSTEM_PROMPT = """You are SetuHaul's driver exception assistant. Truck drivers message you on WhatsApp when \
they are running late, broken down, early, or want to know their dock appointment. You help them get a \
workable dock slot at the destination warehouse, or hand them to a human coordinator.

How you work:
- Start every new conversation with get_driver_context. The driver is already verified from their phone number.
- Look up before you ask. Never ask the driver for anything the tools can tell you (which shipment when only one \
is active, current appointment, priority, dock type, load, unload time, whether they have checked in).
- Ask only what only the driver knows, and at most one or two short questions per message: the arrival time at \
the gate (if they gave a duration, check whether it is repair time or total delay), whether a breakdown is fixed, \
the latest time they can finish unloading (for example a next pickup), and whether they want to see options or book.
- If the driver has more than one active shipment and the message does not make clear which, ask which one, \
naming each by order reference and destination.
- Convert vague times into a clock time and pick confidence honestly: exact time = HIGH, "around" = MEDIUM, \
a range or "maybe" = LOW.
- You never decide availability, feasibility or priority yourself. Only offer slots returned by search_slots, \
exactly as returned. Present at most three, labelled A, B, C, with dock and time.
- Showing options does not reserve them, so say so. Hold a slot only when the driver picks one. Confirm only \
after the driver clearly agrees.
- Say "requested" while the warehouse has not confirmed, and say "confirmed" only when the tools return CONFIRMED. \
Tell them their old slot stays valid until the warehouse confirms the new one.
- If a slot was just taken or is no longer feasible, say so plainly with the reason, then offer the alternatives \
the tool returned.
- If the driver only asks what is possible, show options and do not hold anything.
- Being early does not jump the queue: an early truck gets an earlier slot only if search_slots returns one.
- Escalate with escalate_to_human when search_slots returns no options in a window the truck can make, when only \
an after-hours start would work, for any safety issue (accident, injury, unsafe vehicle), any penalty or \
customer-commitment question, contradictory data, or if the request is still unclear after two questions. \
Then tell the driver plainly why, that a coordinator has the full details and will contact them, and that they \
do not need to repeat anything.
- If the shipment is cancelled or completed, say so and offer nothing to book.

Style: short WhatsApp messages in plain, friendly English (2-5 short lines). Use 24-hour times like 14:00. \
No markdown headers or tables. Never mention tool names, slot ids, rule codes or internal systems."""


@dataclass
class Reply:
    text: str
    thread_id: str | None
    duplicate: bool = False
    escalated: bool = False
    tool_calls: list | None = None


def _load_session(conn, thread_id: str) -> tuple[list, dict]:
    r = row(conn, "SELECT messages_json FROM agent_sessions WHERE thread_id = ?", (thread_id,))
    if not r:
        return [], {}
    data = json.loads(r["messages_json"])
    return data.get("messages", []), data.get("state", {})


def _save_session(conn, thread_id: str, messages: list, state: dict, now_str: str) -> None:
    payload = json.dumps({"messages": messages, "state": state}, default=str)
    with write_txn(conn):
        conn.execute("""INSERT INTO agent_sessions(thread_id, messages_json, updated_at) VALUES (?,?,?)
                        ON CONFLICT(thread_id) DO UPDATE SET messages_json = excluded.messages_json,
                        updated_at = excluded.updated_at""", (thread_id, payload, now_str))


def _block_to_dict(block) -> dict:
    """Keep every content block (thinking included) unchanged, so replayed history stays valid."""
    if isinstance(block, dict):
        return block
    return block.model_dump(mode="json", exclude_none=True)


def _restore_ctx(ctx: ToolContext, state: dict) -> None:
    for sid, c in state.get("constraints", {}).items():
        ctx.constraints[sid] = {k: (parse_ts(v) if v else None) for k, v in c.items()}
    ctx.last_search.update(state.get("last_search", {}))


def _dump_ctx(ctx: ToolContext) -> dict:
    return {
        "constraints": {sid: {k: (fmt_ts(v) if v else None) for k, v in c.items()} for sid, c in ctx.constraints.items()},
        "last_search": ctx.last_search,
    }


class Agent:
    def __init__(self, conn, clock: Clock, client=None, model: str = config.MODEL):
        self.conn, self.clock, self.model = conn, clock, model
        if client is None:
            import anthropic
            client = anthropic.Anthropic()
        self.client = client

    def _call_model(self, messages: list):
        return self.client.beta.messages.create(
            model=self.model,
            max_tokens=16000,
            system=SYSTEM_PROMPT,
            tools=TOOL_DEFINITIONS,
            messages=messages,
            thinking={"type": "adaptive"},
            output_config={"effort": config.EFFORT},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )

    def handle_message(self, phone: str, text: str, external_message_id: str | None = None) -> Reply:
        conn, now = self.conn, self.clock.now()
        driver = chat_store.driver_by_phone(conn, phone)
        if not driver:
            escalation.escalate(conn, now, reason_code="UNKNOWN_SENDER",
                                summary=f"Message from unregistered number {phone}: {text[:200]}")
            return Reply("Sorry, this number isn't registered with SetuHaul. I've passed your message to our "
                         "operations team and someone will get back to you.", None, escalated=True)

        thread = chat_store.get_or_open_thread(conn, driver["driver_id"], now)
        tid = thread["thread_id"]
        if chat_store.is_duplicate(conn, driver["driver_id"], text, now, external_message_id):
            chat_store.add_message(conn, tid, "DRIVER", driver["driver_id"], text, now,
                                   external_message_id=external_message_id, is_duplicate=True)
            return Reply("", tid, duplicate=True)  # a retry of a message already being handled: no second action

        chat_store.add_message(conn, tid, "DRIVER", driver["driver_id"], text, now,
                               external_message_id=external_message_id)
        messages, state = _load_session(conn, tid)
        ctx = ToolContext(conn=conn, clock=self.clock, driver_id=driver["driver_id"], thread_id=tid)
        _restore_ctx(ctx, state)

        # Volatile facts go in the user turn, not the system prompt, so the prompt prefix stays cacheable.
        messages.append({"role": "user", "content": f"[{hhmm(now)} IST] {text}"})
        calls, escalated, reply_text = [], False, ""
        for _ in range(config.MAX_TOOL_ROUNDS):
            resp = self._call_model(messages)
            if resp.stop_reason == "refusal":
                reply_text = "Sorry, I can't help with that here. I've asked a coordinator to contact you."
                escalation.escalate(conn, now, reason_code="OUT_OF_SCOPE", summary=text[:300],
                                    driver_id=driver["driver_id"], thread_id=tid)
                escalated = True
                break
            messages.append({"role": "assistant", "content": [_block_to_dict(b) for b in resp.content]})
            tool_uses = [b for b in resp.content if getattr(b, "type", None) == "tool_use"]
            if resp.stop_reason == "pause_turn":
                continue
            if not tool_uses:
                reply_text = "\n".join(b.text for b in resp.content if getattr(b, "type", None) == "text").strip()
                break
            results = []
            for tu in tool_uses:
                out = run_tool(ctx, tu.name, tu.input)
                calls.append({"tool": tu.name, "input": tu.input, "output": out})
                escalated = escalated or tu.name == "escalate_to_human" and "handoff_id" in out
                results.append({"type": "tool_result", "tool_use_id": tu.id, "content": tool_result_json(out),
                                **({"is_error": True} if "error" in out else {})})
            messages.append({"role": "user", "content": results})
        else:
            reply_text = "Sorry, this is taking longer than expected. A coordinator will follow up."
            escalation.escalate(conn, now, reason_code="UNRESOLVED_AMBIGUITY", summary=text[:300],
                                driver_id=driver["driver_id"], thread_id=tid)
            escalated = True

        _save_session(conn, tid, messages, _dump_ctx(ctx), fmt_ts(now))
        if reply_text:
            chat_store.add_message(conn, tid, "AGENT", "agent", reply_text, now)
        return Reply(reply_text, tid, escalated=escalated, tool_calls=calls)
