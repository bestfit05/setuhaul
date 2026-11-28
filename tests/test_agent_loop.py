"""Agent plumbing tested with a scripted fake model (no API key needed): identity, dedupe, tool loop, persistence."""
from setuhaul.agent import Agent
from setuhaul.db import row, rows


class Block:
    def __init__(self, **kw):
        self.__dict__.update(kw)

    def model_dump(self, **_):
        return {k: v for k, v in self.__dict__.items()}


class Resp:
    def __init__(self, blocks, stop):
        self.content, self.stop_reason = blocks, stop


class FakeMessages:
    def __init__(self, script):
        self.script, self.calls = list(script), []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        return self.script.pop(0)


class FakeClient:
    def __init__(self, script):
        self.beta = type("B", (), {})()
        self.beta.messages = FakeMessages(script)


def tool(id_, name, inp):
    return Block(type="tool_use", id=id_, name=name, input=inp)


def text(t):
    return Block(type="text", text=t)


def test_delay_flow_calls_tools_and_persists(conn, clock):
    script = [
        Resp([tool("t1", "get_driver_context", {})], "tool_use"),
        Resp([tool("t2", "record_delay", {"shipment_id": "SHP1006", "declared_eta": "11:20", "confidence": "HIGH",
                                          "reason_code": "TRAFFIC", "delay_minutes": 60, "earliest_time": "12:00",
                                          "latest_finish_time": None, "note": "Traffic after Shahpura"}),
              tool("t3", "search_slots", {"shipment_id": "SHP1006", "earliest_time": "12:00",
                                          "latest_finish_time": None})], "tool_use"),
        Resp([text("A) D2 12:00-13:00\nB) D4 12:00-13:00\nThese aren't reserved yet. Want me to hold one?")], "end_turn"),
    ]
    client = FakeClient(script)
    agent = Agent(conn, clock, client=client)
    reply = agent.handle_message("+91-9000010006", "Traffic after Shahpura. Reaching around 11:20. Any slot after 12?")
    assert "D2 12:00" in reply.text
    assert [c["tool"] for c in reply.tool_calls] == ["get_driver_context", "record_delay", "search_slots"]
    search = reply.tool_calls[2]["output"]
    assert search["options"] and all(o["start"] >= "12:00" for o in search["options"])
    # parallel tool results returned in ONE user message
    history = client.beta.messages.calls[-1]["messages"]
    result_turns = [m for m in history if m["role"] == "user" and isinstance(m["content"], list)]
    assert len([b for b in result_turns[-1]["content"] if b["type"] == "tool_result"]) == 2
    # written to the system of record
    assert row(conn, "SELECT thread_intent FROM chat_threads WHERE thread_id=?", (reply.thread_id,))["thread_intent"] == "REPORT_DELAY"
    assert row(conn, "SELECT COUNT(*) n FROM chat_messages WHERE thread_id=?", (reply.thread_id,))["n"] == 2


def test_duplicate_retry_triggers_no_second_action(conn, clock):
    client = FakeClient([Resp([text("Got it.")], "end_turn")])
    agent = Agent(conn, clock, client=client)
    agent.handle_message("+91-9000010006", "Late by one hour", external_message_id="wa-1")
    dup = agent.handle_message("+91-9000010006", "Late by one hour", external_message_id="wa-1")
    assert dup.duplicate and len(client.beta.messages.calls) == 1


def test_unknown_number_is_escalated_without_calling_model(conn, clock):
    client = FakeClient([])
    reply = Agent(conn, clock, client=client).handle_message("+91-9999999999", "hello")
    assert reply.escalated and client.beta.messages.calls == []
    assert rows(conn, "SELECT reason_code FROM escalations")[0]["reason_code"] == "UNKNOWN_SENDER"


def test_agent_cannot_touch_another_drivers_shipment(conn, clock):
    script = [Resp([tool("t1", "get_shipment_context", {"shipment_id": "SHP1015"})], "tool_use"),
              Resp([text("Sorry, I can only help with your own shipments.")], "end_turn")]
    reply = Agent(conn, clock, client=FakeClient(script)).handle_message("+91-9000010006", "status of SHP1015?")
    assert "error" in reply.tool_calls[0]["output"]


def test_no_slot_case_escalates_with_complete_record(conn, clock):
    script = [
        Resp([tool("t1", "search_slots", {"shipment_id": "SHP1015", "earliest_time": None, "latest_finish_time": None})], "tool_use"),
        Resp([tool("t2", "escalate_to_human", {"shipment_id": "SHP1015", "reason_code": "NO_FEASIBLE_SLOT",
                                               "summary": "Reefer ETA 18:30, D5 under maintenance 18:00-22:00."})], "tool_use"),
        Resp([text("No reefer dock works tonight. A coordinator has your details.")], "end_turn"),
    ]
    reply = Agent(conn, clock, client=FakeClient(script)).handle_message("+91-9000010015", "Evening traffic. ETA 6:30. Can the reefer unload tonight?")
    assert reply.escalated
    import json
    esc = row(conn, "SELECT context_json FROM escalations WHERE shipment_id='SHP1015'")
    ctx = json.loads(esc["context_json"])
    assert ctx["shipment"]["required_dock_type"] == "REEFER"
    assert ctx["why_automatic_options_failed"]
    assert row(conn, "SELECT thread_status FROM chat_threads WHERE thread_id=?", (reply.thread_id,))["thread_status"] == "ESCALATED"
