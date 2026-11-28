import Link from "next/link";
import { after } from "next/server";
import { Clock3, LogOut, Truck } from "lucide-react";
import { q } from "@/lib/db";
import { demoNow, hhmm } from "@/domain/clock";
import { requireWorkspaceAccess } from "@/lib/staff";
import { tick } from "@/jobs/worker";
import { signOut } from "@/app/actions";
import { SideNav, type NavGroup } from "@/components/nav";
import { Avatar } from "@/components/ui";

const ROLE_LABEL = { ADMIN: "Administrator", PLANNER: "Warehouse planner", COORDINATOR: "Operations coordinator", VIEWER: "Read-only demo" } as const;

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireWorkspaceAccess();
  const now = await demoNow();
  // Opportunistic wakeup: staff activity also drains due jobs (expiry, inbox, outbox).
  if (!staff.isDemo) after(async () => { await tick().catch(() => {}); });

  const [counts] = staff.isDemo ? [{ approvals: 0, cases: 0, urgent: 0, undelivered: 0, human: 0 }] : await q(`
    SELECT
      (SELECT COUNT(*)::int FROM booking_requests br JOIN shipments s USING(shipment_id)
        WHERE br.status = 'PENDING_APPROVAL' AND br.expires_at > now() AND s.destination_facility_id = ANY($1)) AS approvals,
      (SELECT COUNT(*)::int FROM escalation_cases WHERE status <> 'RESOLVED' AND (facility_id IS NULL OR facility_id = ANY($1))) AS cases,
      (SELECT COUNT(*)::int FROM escalation_cases WHERE status <> 'RESOLVED' AND urgency IN ('HIGH','CRITICAL')
        AND (facility_id IS NULL OR facility_id = ANY($1))) AS urgent,
      (SELECT COUNT(*)::int FROM outbound_messages WHERE status IN ('FAILED','BLOCKED','UNCERTAIN')) AS undelivered,
      (SELECT COUNT(*)::int FROM conversation_state WHERE mode = 'HUMAN') AS human`, [staff.facilities]);

  const groups: NavGroup[] = staff.isDemo ? [
    { title: "Today", items: [{ href: "/dashboard", label: "Overview" }] },
    { title: "Operations", items: [
      { href: "/schedule", label: "Dock timeline" },
      { href: "/shipments", label: "Shipments" },
      { href: "/yard", label: "Yard & docks" },
    ] },
  ] : [
    { title: "Today", items: [
      { href: "/dashboard", label: "Overview" },
      { href: "/approvals", label: "Approvals", count: counts.approvals, urgent: counts.approvals > 0 },
      { href: "/exceptions", label: "Exceptions", count: counts.cases, urgent: counts.urgent > 0 },
      { href: "/inbox", label: "Conversations", count: counts.undelivered + counts.human, urgent: counts.undelivered > 0 },
    ] },
    { title: "Operations", items: [
      { href: "/schedule", label: "Dock timeline" },
      { href: "/shipments", label: "Shipments" },
      { href: "/yard", label: "Yard & docks" },
    ] },
    { title: "Tools", items: [
      { href: "/simulator", label: "Driver simulator" },
      { href: "/audit", label: "Activity log" },
      ...(staff.role === "ADMIN" ? [{ href: "/admin", label: "Settings" }] : []),
    ] },
  ];

  return (
    <div className="min-h-screen bg-slate-50 lg:pl-64">
      <aside className="border-b border-slate-200 bg-white lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-64 lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-2.5 px-5 py-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white"><Truck aria-hidden className="h-4 w-4" /></span>
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-900">SetuHaul</p>
            <p className="text-xs leading-tight text-slate-500">Dock operations</p>
          </div>
        </div>
        <div className="max-h-[40vh] overflow-y-auto px-3 pb-3 lg:max-h-none lg:flex-1 lg:pb-6">
          <SideNav groups={groups} />
        </div>
        <div className="hidden border-t border-slate-200 p-3 lg:block">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
            <Avatar name={staff.name} tone="indigo" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-900">{staff.name.replace(/\s*\(.*\)/, "")}</p>
              <p className="truncate text-xs text-slate-500">{ROLE_LABEL[staff.role]}</p>
            </div>
            {staff.isDemo ? (
              <Link href="/staff/sign-in" className="text-xs font-medium text-indigo-700 hover:underline">Staff access</Link>
            ) : (
              <form action={signOut}>
                <button aria-label="Sign out" title="Sign out" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                  <LogOut aria-hidden className="h-4 w-4" />
                </button>
              </form>
            )}
          </div>
        </div>
      </aside>

      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/85 px-4 py-2.5 backdrop-blur md:px-8">
        <Link href="/schedule" title="Operational clock for the 4 Aug 2026 snapshot"
          className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 ring-1 ring-inset ring-amber-200">
          <Clock3 aria-hidden className="h-3.5 w-3.5" /> Demo time · Tue 4 Aug, {hhmm(now)} IST
        </Link>
        <div className="flex items-center gap-3 text-sm text-slate-600 lg:hidden">
          <span>{staff.name.replace(/\s*\(.*\)/, "")}</span>
          {staff.isDemo ? <Link href="/staff/sign-in" className="font-medium text-indigo-700">Staff access</Link>
            : <form action={signOut}><button className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100">Sign out</button></form>}
        </div>
      </div>
      <main className="mx-auto max-w-7xl px-4 py-6 md:px-8 md:py-8">
        {staff.isDemo && (
          <div role="note" className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-indigo-50 px-4 py-3 text-sm text-indigo-900 ring-1 ring-inset ring-indigo-200">
            <p><b>Read-only demo.</b> Browse the schedule, shipments and yard without signing in.</p>
            <Link href="/staff/sign-in" className="font-medium underline underline-offset-2">Staff access for changes</Link>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
