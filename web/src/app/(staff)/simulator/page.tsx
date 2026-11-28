import Link from "next/link";
import { CheckCheck, Info, SendHorizonal } from "lucide-react";
import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { simulatorSendAction } from "@/app/actions";
import { Avatar, Badge, Flash, PageHeader, inputCls } from "@/components/ui";
import { Submit } from "@/components/submit";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // the simulator action waits for the model turn

const SAMPLES = [
  "Traffic after Shahpura. Reaching around 11:20. Any slot after 12?",
  "Bhai tyre puncture ho gaya, 90 minute late hoga",
  "मैं 11:10 तक पहुँचूँगा, 1:30 तक निकलना है",
  "What slots are possible after 1 PM if I reach around 12:45?",
  "the second one please",
  "STATUS",
  "I want to talk to a person",
];

export default async function Simulator({ searchParams }: PageProps<"/simulator">) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const drivers = await q(`SELECT DISTINCT d.driver_id, d.driver_name FROM drivers d JOIN shipments s USING(driver_id)
                            WHERE s.destination_facility_id = ANY($1) ORDER BY d.driver_id`, [staff.facilities]);
  const driverId = String(sp.driver ?? drivers.find((d) => d.driver_id === "DRV006")?.driver_id ?? drivers[0]?.driver_id ?? "");
  const driver = drivers.find((d) => d.driver_id === driverId);
  const thread = await q(`SELECT cs.thread_id, cs.mode, cs.preferred_language FROM conversation_state cs JOIN channel_identities ci USING(identity_id)
                           WHERE ci.driver_id = $1 AND ci.channel = 'SIMULATOR' ORDER BY cs.updated_at DESC LIMIT 1`, [driverId]);
  const msgs = thread[0] ? await q(`SELECT m.sender_type, m.message_text, m.message_ts,
                                          (SELECT status FROM outbound_messages o WHERE o.thread_id = m.thread_id AND o.body = m.message_text ORDER BY created_at DESC LIMIT 1) AS delivery
                                     FROM chat_messages m WHERE m.thread_id = $1 ORDER BY m.message_ts, m.chat_message_id`, [thread[0].thread_id]) : [];
  const time = (d: Date) => new Date(d).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

  return (
    <div>
      <Flash params={sp} />
      <PageHeader title="Driver simulator"
        description="Play an enrolled driver. It runs the same assistant, rules and database as WhatsApp, so it's ideal for demos, but it doesn't prove the WhatsApp connection itself." />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_1fr]">
        {/* Phone */}
        <div className="mx-auto w-full max-w-[420px] overflow-hidden rounded-[28px] border-8 border-slate-900 bg-[#efeae2] shadow-xl">
          <div className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-sm font-semibold">SH</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">SetuHaul Dispatch</p>
              <p className="truncate text-xs text-white/75">{thread[0]?.mode === "HUMAN" ? "Coordinator is replying" : "Assistant · replies in under a minute"}</p>
            </div>
          </div>
          <ol aria-live="polite" className="flex h-[520px] flex-col gap-2 overflow-y-auto px-3 py-4">
            {!msgs.length && (
              <li className="mx-auto mt-auto rounded-lg bg-[#fff5c4] px-3 py-2 text-center text-xs text-slate-700 shadow-sm">
                Send a message as {driver?.driver_name ?? "the driver"} to start, or tap a sample below.
              </li>
            )}
            {msgs.map((m, i) => {
              const mine = m.sender_type === "DRIVER";
              return (
                <li key={i} className={`max-w-[85%] rounded-lg px-3 py-1.5 text-[13.5px] leading-snug shadow-sm ${mine ? "ml-auto rounded-tr-none bg-[#d9fdd3]" : "rounded-tl-none bg-white"}`}>
                  <p className="whitespace-pre-wrap text-slate-900">{m.message_text}</p>
                  <p className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] text-slate-500">
                    {time(m.message_ts)}
                    {mine && <CheckCheck aria-hidden className="h-3.5 w-3.5 text-sky-500" />}
                    {!mine && m.delivery && !["DELIVERED", "READ", "SENT"].includes(m.delivery) && <Badge>{m.delivery}</Badge>}
                  </p>
                </li>
              );
            })}
          </ol>
          <form action={simulatorSendAction} className="flex items-center gap-2 bg-[#f0f2f5] p-2">
            <input type="hidden" name="driver_id" value={driverId} />
            <input name="text" required autoFocus autoComplete="off" placeholder="Message" aria-label="Message"
              className="flex-1 rounded-full border-0 bg-white px-4 py-2.5 text-sm ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-[#075e54]" />
            <Submit tone="success" className="!rounded-full !bg-[#075e54] !px-3 hover:!bg-[#064e46]" pending="">
              <SendHorizonal aria-label="Send" className="h-4 w-4" />
            </Submit>
          </form>
        </div>

        {/* Controls */}
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Who are you playing?</h2>
            <form action="/simulator" className="mt-3 flex gap-2">
              <select name="driver" defaultValue={driverId} aria-label="Driver" className={inputCls}>
                {drivers.map((d) => <option key={d.driver_id} value={d.driver_id}>{d.driver_name} ({d.driver_id})</option>)}
              </select>
              <button className="rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">Switch</button>
            </form>
            {driver && (
              <div className="mt-4 flex items-center gap-3 text-sm">
                <Avatar name={driver.driver_name} tone="emerald" />
                <div>
                  <p className="font-medium text-slate-900">{driver.driver_name}</p>
                  <p className="text-slate-500">{thread[0] ? <>Language: {thread[0].preferred_language ?? "auto"} · <Link className="font-medium text-indigo-700 hover:underline" href={`/inbox/${thread[0].thread_id}`}>open in Conversations</Link></> : "No conversation yet"}</p>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Try a sample message</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {SAMPLES.map((s) => (
                <form key={s} action={simulatorSendAction}>
                  <input type="hidden" name="driver_id" value={driverId} />
                  <input type="hidden" name="text" value={s} />
                  <button className="rounded-full bg-slate-100 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-indigo-50 hover:text-indigo-800">{s}</button>
                </form>
              ))}
            </div>
          </section>

          <section className="flex gap-3 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-900 ring-1 ring-inset ring-indigo-200">
            <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-medium">How a booking flows</p>
              <p>The driver reports a delay → the assistant shows slots that genuinely fit → the driver picks one (it&apos;s held for 30 minutes) → a planner approves it in <Link href="/approvals" className="font-medium underline">Approvals</Link> → the driver gets the confirmation here.</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
