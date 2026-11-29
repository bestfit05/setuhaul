import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Bot, Hand, UserRound } from "lucide-react";
import { one, q } from "@/lib/db";
import { assertThreadScope, requireStaff } from "@/lib/staff";
import { replyAction, resendAction, resumeAction, takeoverAction } from "@/app/actions";
import { REASON_LABEL } from "@/components/status";
import { A, Avatar, Badge, Card, Dl, EmptyState, Flash, inputCls } from "@/components/ui";
import { Submit } from "@/components/submit";

export const dynamic = "force-dynamic";
const t24 = (d: Date | string | null) =>
  d ? new Date(d).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "";

export default async function Thread({ params, searchParams }: PageProps<"/inbox/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireStaff();
  const t = await one(
    `SELECT t.*, cs.mode, cs.channel, cs.preferred_language, d.driver_name, ci.external_id
                         FROM chat_threads t LEFT JOIN conversation_state cs USING(thread_id) JOIN drivers d ON d.driver_id = t.driver_id
                         LEFT JOIN channel_identities ci ON ci.identity_id = cs.identity_id WHERE t.thread_id = $1`,
    [id],
  );
  if (!t) notFound();
  try {
    await assertThreadScope(staff, id);
  } catch {
    return (
      <EmptyState title="Outside your facilities" body="This conversation belongs to a facility you don't manage." />
    );
  }
  const msgs = await q(`SELECT * FROM chat_messages WHERE thread_id = $1 ORDER BY message_ts, chat_message_id`, [id]);
  const out = await q(`SELECT outbound_id, status, last_error, body FROM outbound_messages WHERE thread_id = $1`, [id]);
  const deliveryByBody = new Map(out.map((o) => [o.body, o]));
  const interp = await one(
    `SELECT intent, shipment_id, eta_ts, uncertainty, duration_kind, latest_finish_ts, missing_fields, provenance
                              FROM interpretations WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [id],
  );
  const cases = await q(
    `SELECT case_id, reason_code, status FROM escalation_cases WHERE thread_id = $1 AND status <> 'RESOLVED'`,
    [id],
  );
  const human = t.mode === "HUMAN";

  return (
    <div className="space-y-5">
      <Flash params={sp} />
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/inbox"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          aria-label="Back to conversations"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <Avatar name={t.driver_name} tone="emerald" />
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold text-slate-900">{t.driver_name}</h1>
          <p className="text-sm text-slate-500">
            {t.channel === "WHATSAPP" ? `WhatsApp ••••${String(t.external_id ?? "").slice(-4)}` : "Simulator"} ·{" "}
            {t.preferred_language ?? "language auto"}
            {t.shipment_id ? (
              <>
                {" "}
                · <A href={`/shipments/${t.shipment_id}`}>{t.shipment_id}</A>
              </>
            ) : null}
          </p>
        </div>
        <Badge>{t.mode ?? "AGENT"}</Badge>
        <Badge>{t.thread_status}</Badge>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-[#F4F7FC]">
          <ol className="flex max-h-[65vh] min-h-[420px] flex-col gap-4 overflow-y-auto p-5" aria-label="Messages">
            {!msgs.length && <li className="m-auto text-sm text-slate-600">No messages in this conversation yet.</li>}
            {msgs.map((m) => {
              const driver = m.sender_type === "DRIVER";
              const d = deliveryByBody.get(m.message_text);
              return (
                <li
                  key={m.chat_message_id}
                  className={`max-w-[88%] sm:max-w-[80%] rounded-lg px-4 py-3 text-base shadow-sm ${driver ? "rounded-tl-none bg-white" : "ml-auto rounded-tr-none bg-[#EDF2FF]"}`}
                >
                  <p className="whitespace-pre-wrap text-slate-900">{m.message_text}</p>
                  <p className="mt-0.5 flex items-center justify-end gap-1.5 text-sm text-slate-500">
                    {m.is_duplicate && <span>duplicate, ignored ·</span>}
                    {!driver && (
                      <span>
                        {String(m.sender_reference ?? "").startsWith("coordinator") ? "coordinator" : "assistant"} ·
                      </span>
                    )}
                    {t24(m.message_ts)}
                    {!driver && d && !["DELIVERED", "READ", "SENT"].includes(d.status) && <Badge>{d.status}</Badge>}
                  </p>
                  {!driver && d && ["FAILED", "BLOCKED", "UNCERTAIN"].includes(d.status) && (
                    <form action={resendAction} className="mt-1 text-right">
                      <input type="hidden" name="outbound_id" value={d.outbound_id} />
                      <input type="hidden" name="back" value={`/inbox/${id}`} />
                      <Submit tone="ghost" size="sm">
                        Resend
                      </Submit>
                    </form>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="border-t border-slate-200 bg-white p-3">
            {human ? (
              <form action={replyAction} className="flex gap-2">
                <input type="hidden" name="thread_id" value={id} />
                <input
                  name="body"
                  required
                  autoComplete="off"
                  placeholder={`Reply to ${t.driver_name.split(" ")[0]}…`}
                  aria-label="Reply"
                  className={inputCls}
                />
                <Submit>Send reply</Submit>
              </form>
            ) : (
              <p className="flex items-center gap-2 px-1 text-sm text-slate-600">
                <Bot aria-hidden className="h-4 w-4 text-slate-400" /> The assistant is handling this chat. Take over to
                reply yourself.
              </p>
            )}
          </div>
        </section>

        <aside className="space-y-4">
          <Card title={human ? "You're handling this chat" : "Assistant is handling this chat"}>
            {human ? (
              <form action={resumeAction} className="space-y-2">
                <input type="hidden" name="thread_id" value={id} />
                <label className="block text-sm font-medium text-slate-600">
                  Handoff note (optional)
                  <input name="note" className={`${inputCls} mt-1`} placeholder="Agreed D4 15:00 with the planner" />
                </label>
                <Submit tone="ghost" className="w-full">
                  <Bot aria-hidden className="h-4 w-4" /> Hand back to assistant
                </Submit>
              </form>
            ) : (
              <form action={takeoverAction} className="space-y-2">
                <input type="hidden" name="thread_id" value={id} />
                <Submit className="w-full">
                  <Hand aria-hidden className="h-4 w-4" /> Take over & reply
                </Submit>
                <p className="text-sm text-slate-500">
                  Taking over pauses automated replies. You can then write to the driver from the conversation panel.
                </p>
              </form>
            )}
          </Card>

          {cases.length > 0 && (
            <Card title="Open exceptions">
              <ul className="space-y-2">
                {cases.map((c) => (
                  <li key={c.case_id} className="flex items-center justify-between gap-2 text-sm">
                    <A href={`/exceptions#${c.case_id}`}>{REASON_LABEL[c.reason_code] ?? c.reason_code}</A>
                    <Badge>{c.status}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="What the assistant understood">
            {interp ? (
              <Dl
                cols={2}
                items={[
                  ["Shipment", interp.shipment_id ?? "—"],
                  [
                    "Arrives",
                    interp.eta_ts
                      ? `${t24(interp.eta_ts)} (${String(interp.uncertainty ?? "").toLowerCase()} certainty)`
                      : "—",
                  ],
                  ["Must finish by", interp.latest_finish_ts ? t24(interp.latest_finish_ts) : "—"],
                  [
                    "Delay type",
                    interp.duration_kind ? String(interp.duration_kind).replace("_", " ").toLowerCase() : "—",
                  ],
                  ["Still unclear", (interp.missing_fields ?? []).join(", ") || "nothing"],
                  ["Answered by", String(interp.provenance).startsWith("model") ? "AI assistant" : "guided menu"],
                ]}
              />
            ) : (
              <p className="flex items-center gap-2 text-sm text-slate-500">
                <UserRound aria-hidden className="h-4 w-4" /> Nothing recorded yet.
              </p>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
