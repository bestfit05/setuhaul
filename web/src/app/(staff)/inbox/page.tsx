import Link from "next/link";
import { MessagesSquare, Bot, UserRound, MessageSquareWarning, Search } from "lucide-react";
import { q } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { resendAction } from "@/app/actions";
import { Avatar, Badge, Card, EmptyState, Flash, PageHeader, Table, relTime, inputCls, Btn } from "@/components/ui";
import { OperationalSummary, WorkspaceTabs } from "@/features/operations/workspace";
import { Submit } from "@/components/submit";

export const dynamic = "force-dynamic";

export default async function Inbox({ searchParams }: PageProps<"/inbox">) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const threads = await q(
    `
    SELECT cs.thread_id, cs.channel, cs.mode, cs.updated_at, t.thread_status, t.shipment_id, d.driver_name,
           (SELECT message_text FROM chat_messages m WHERE m.thread_id = cs.thread_id ORDER BY message_ts DESC LIMIT 1) AS last_text,
           (SELECT sender_type FROM chat_messages m WHERE m.thread_id = cs.thread_id ORDER BY message_ts DESC LIMIT 1) AS last_sender,
           (SELECT COUNT(*) FROM outbound_messages o WHERE o.thread_id = cs.thread_id AND o.status IN ('FAILED','BLOCKED','UNCERTAIN'))::int AS undelivered
      FROM conversation_state cs JOIN chat_threads t USING(thread_id) JOIN drivers d ON d.driver_id = t.driver_id
     WHERE EXISTS (SELECT 1 FROM shipments s WHERE s.driver_id = d.driver_id AND s.destination_facility_id = ANY($1))
     ORDER BY (cs.mode = 'HUMAN') DESC, cs.updated_at DESC LIMIT 100`,
    [staff.facilities],
  );
  const failed =
    await q(`SELECT o.outbound_id, o.thread_id, o.channel, o.status, o.last_error, o.body, o.created_at, d.driver_name
                            FROM outbound_messages o LEFT JOIN chat_threads t USING(thread_id) LEFT JOIN drivers d ON d.driver_id = t.driver_id
                           WHERE o.status IN ('FAILED','BLOCKED','UNCERTAIN') ORDER BY o.created_at DESC LIMIT 50`);
  const view = sp.show === "human" ? "human" : sp.show === "failed" ? "failed" : "all";
  const query = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const shown = threads.filter(
    (thread) =>
      (view === "all" || (view === "human" ? thread.mode === "HUMAN" : thread.undelivered > 0)) &&
      (!query ||
        [thread.driver_name, thread.shipment_id, thread.thread_id].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(query.toLowerCase()),
        )),
  );
  const href = (show: string) => `/inbox?${new URLSearchParams({ show, ...(query ? { q: query } : {}) })}`;
  return (
    <div className="space-y-8">
      <Flash params={sp} />
      <PageHeader
        title="Driver conversations"
        description="Find a conversation, see who is handling it, and step in when a driver needs a person."
      />
      <OperationalSummary
        items={[
          { label: "Conversations shown", value: threads.length, icon: MessagesSquare },
          {
            label: "Handled by coordinator",
            value: threads.filter((thread) => thread.mode === "HUMAN").length,
            icon: UserRound,
            tone: "amber",
          },
          {
            label: "Handled by assistant",
            value: threads.filter((thread) => thread.mode !== "HUMAN").length,
            icon: Bot,
            tone: "teal",
          },
          { label: "Messages needing attention", value: failed.length, icon: MessageSquareWarning, tone: "amber" },
        ]}
      />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <WorkspaceTabs
            label="Conversation ownership"
            items={[
              { href: href("all"), label: "All conversations", active: view === "all" },
              { href: href("human"), label: "Coordinator handling", active: view === "human" },
              { href: href("failed"), label: "Delivery issues", active: view === "failed" },
            ]}
          />
          <form action="/inbox" method="get" className="flex gap-2">
            <input type="hidden" name="show" value={view} />
            <label className="relative">
              <span className="sr-only">Search driver or shipment</span>
              <Search aria-hidden className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input
                name="q"
                defaultValue={query}
                maxLength={100}
                placeholder="Driver or shipment"
                className={`${inputCls} pl-9`}
              />
            </label>
            <Btn>Search</Btn>
          </form>
        </div>
      </Card>

      {failed.length > 0 && (
        <Card
          title={`${failed.length} message${failed.length > 1 ? "s" : ""} not delivered`}
          subtitle="Resending repeats the message only. Bookings are never changed by a resend."
        >
          <Table
            head={["Driver", "Status", "What went wrong", "Message", ""]}
            rows={failed.map((o) => [
              o.driver_name ?? "Unknown",
              <Badge key="s">{o.status}</Badge>,
              <span key="e" className="text-sm text-slate-500">
                {o.last_error}
              </span>,
              <span key="b" className="line-clamp-2 max-w-xs text-sm">
                {o.body}
              </span>,
              <form key="r" action={resendAction}>
                <input type="hidden" name="outbound_id" value={o.outbound_id} />
                <input type="hidden" name="back" value="/inbox" />
                <Submit tone="ghost" size="sm">
                  Resend
                </Submit>
              </form>,
            ])}
          />
        </Card>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {!shown.length ? (
          <EmptyState
            icon={MessagesSquare}
            title="No conversations match this view"
            body="Try another filter, or start a driver journey in the demo workspace."
            action={
              <Link href="/simulator" className="text-sm font-medium text-[#315CFC] hover:underline">
                Try the driver simulator
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.map((t) => (
              <li key={t.thread_id}>
                <Link href={`/inbox/${t.thread_id}`} className="flex items-center gap-4 px-6 py-5 hover:bg-slate-50">
                  <Avatar name={t.driver_name} tone={t.mode === "HUMAN" ? "indigo" : "slate"} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium text-slate-900">{t.driver_name}</p>
                      {t.shipment_id && <span className="text-sm text-slate-500">{t.shipment_id}</span>}
                    </div>
                    <p className="truncate text-sm text-slate-500">
                      {t.last_sender === "DRIVER" ? "" : "You: "}
                      {t.last_text}
                    </p>
                  </div>
                  <div className="hidden shrink-0 items-center gap-2 lg:flex">
                    {t.undelivered > 0 && <Badge>FAILED</Badge>}
                    <Badge>{t.mode}</Badge>
                    <Badge>{t.thread_status}</Badge>
                    <Badge>{t.channel}</Badge>
                  </div>
                  <span className="w-20 shrink-0 text-right text-sm text-slate-500">{relTime(t.updated_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
