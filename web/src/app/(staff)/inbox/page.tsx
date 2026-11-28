import Link from "next/link";
import { MessagesSquare } from "lucide-react";
import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { resendAction } from "@/app/actions";
import { Avatar, Badge, Card, EmptyState, Flash, PageHeader, Table, relTime } from "@/components/ui";
import { Submit } from "@/components/submit";

export const dynamic = "force-dynamic";

export default async function Inbox({ searchParams }: PageProps<"/inbox">) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const threads = await q(`
    SELECT cs.thread_id, cs.channel, cs.mode, cs.updated_at, t.thread_status, t.shipment_id, d.driver_name,
           (SELECT message_text FROM chat_messages m WHERE m.thread_id = cs.thread_id ORDER BY message_ts DESC LIMIT 1) AS last_text,
           (SELECT sender_type FROM chat_messages m WHERE m.thread_id = cs.thread_id ORDER BY message_ts DESC LIMIT 1) AS last_sender,
           (SELECT COUNT(*) FROM outbound_messages o WHERE o.thread_id = cs.thread_id AND o.status IN ('FAILED','BLOCKED','UNCERTAIN'))::int AS undelivered
      FROM conversation_state cs JOIN chat_threads t USING(thread_id) JOIN drivers d ON d.driver_id = t.driver_id
     WHERE EXISTS (SELECT 1 FROM shipments s WHERE s.driver_id = d.driver_id AND s.destination_facility_id = ANY($1))
     ORDER BY (cs.mode = 'HUMAN') DESC, cs.updated_at DESC LIMIT 100`, [staff.facilities]);
  const failed = await q(`SELECT o.outbound_id, o.thread_id, o.channel, o.status, o.last_error, o.body, o.created_at, d.driver_name
                            FROM outbound_messages o LEFT JOIN chat_threads t USING(thread_id) LEFT JOIN drivers d ON d.driver_id = t.driver_id
                           WHERE o.status IN ('FAILED','BLOCKED','UNCERTAIN') ORDER BY o.created_at DESC LIMIT 50`);
  return (
    <div className="space-y-8">
      <Flash params={sp} />
      <PageHeader title="Conversations" description="Every driver chat, from WhatsApp and the simulator. Open one to read it, take over from the assistant, or reply yourself." />

      {failed.length > 0 && (
        <Card title={`${failed.length} message${failed.length > 1 ? "s" : ""} not delivered`} subtitle="Resending repeats the message only. Bookings are never changed by a resend.">
          <Table head={["Driver", "Status", "What went wrong", "Message", ""]}
            rows={failed.map((o) => [o.driver_name ?? "Unknown", <Badge key="s">{o.status}</Badge>, <span key="e" className="text-xs text-slate-500">{o.last_error}</span>,
              <span key="b" className="line-clamp-2 max-w-xs text-xs">{o.body}</span>,
              <form key="r" action={resendAction}><input type="hidden" name="outbound_id" value={o.outbound_id} /><input type="hidden" name="back" value="/inbox" /><Submit tone="ghost" size="sm">Resend</Submit></form>])} />
        </Card>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {!threads.length ? (
          <EmptyState icon={MessagesSquare} title="No conversations yet" body="Driver messages will appear here as soon as they arrive."
            action={<Link href="/simulator" className="text-sm font-medium text-indigo-700 hover:underline">Try the driver simulator</Link>} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {threads.map((t) => (
              <li key={t.thread_id}>
                <Link href={`/inbox/${t.thread_id}`} className="flex items-center gap-4 px-5 py-3.5 hover:bg-slate-50">
                  <Avatar name={t.driver_name} tone={t.mode === "HUMAN" ? "indigo" : "slate"} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium text-slate-900">{t.driver_name}</p>
                      {t.shipment_id && <span className="text-xs text-slate-500">{t.shipment_id}</span>}
                    </div>
                    <p className="truncate text-sm text-slate-500">{t.last_sender === "DRIVER" ? "" : "You: "}{t.last_text}</p>
                  </div>
                  <div className="hidden shrink-0 items-center gap-2 sm:flex">
                    {t.undelivered > 0 && <Badge>FAILED</Badge>}
                    <Badge>{t.mode}</Badge>
                    <Badge>{t.thread_status}</Badge>
                    <Badge>{t.channel}</Badge>
                  </div>
                  <span className="w-20 shrink-0 text-right text-xs text-slate-500">{relTime(t.updated_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
