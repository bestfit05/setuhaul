import Link from "next/link";
import { after } from "next/server";
import { Clock3, FlaskConical, LogOut, Truck } from "lucide-react";
import { q } from "@/lib/db";
import { demoNow, hhmm } from "@/domain/clock";
import { requireWorkspaceAccess } from "@/lib/staff";
import { tick } from "@/jobs/worker";
import { signOut } from "@/app/actions";
import { SideNav, type NavGroup } from "@/components/nav";
import { Avatar } from "@/components/ui";

const ROLE_LABEL = { ADMIN: "Administrator", PLANNER: "Warehouse planner", COORDINATOR: "Operations coordinator", VIEWER: "Demo visitor" } as const;

/** Shared workspace chrome. Public browsing must never wake the production message worker. */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireWorkspaceAccess();
  const now = await demoNow();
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

  const groups: NavGroup[] = [
    { title: "Workspace", items: [
      { href: "/dashboard", label: "Overview" },
      { href: "/simulator", label: "Demo simulator" },
      { href: "/engine", label: "Slot engine" },
      { href: "/scenarios", label: "Scenarios" },
    ] },
    { title: "Operations", items: [
      { href: "/schedule", label: "Dock timeline" },
      { href: "/shipments", label: "Shipments" },
      { href: "/yard", label: "Yard & docks" },
    ] },
    ...(!staff.isDemo ? [{ title: "Dispatch", items: [
      { href: "/approvals", label: "Approvals", count: counts.approvals, urgent: counts.approvals > 0 },
      { href: "/exceptions", label: "Exceptions", count: counts.cases, urgent: counts.urgent > 0 },
      { href: "/inbox", label: "Conversations", count: counts.undelivered + counts.human, urgent: counts.undelivered > 0 },
      { href: "/audit", label: "Activity log" },
      ...(staff.role === "ADMIN" ? [{ href: "/admin", label: "Settings" }] : []),
    ] }] : []),
  ];

  return (
    <div className="min-h-screen bg-[#f5f7f6] lg:pl-[248px]">
      <a href="#workspace-content" className="sr-only z-50 rounded-lg bg-white px-4 py-3 text-sm text-emerald-900 focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
      <aside className="bg-[#12241f] lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-[248px] lg:flex-col">
        <Link href="/dashboard" className="flex items-center gap-3 px-5 py-5 lg:px-6 lg:py-7" aria-label="SetuHaul overview">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d5eee0] text-[#163e2f]"><Truck aria-hidden strokeWidth={1.7} className="h-5 w-5" /></span>
          <span>
            <span className="block text-[19px] font-semibold leading-tight tracking-tight text-white">SetuHaul</span>
            <span className="block text-xs leading-relaxed text-[#8eaa9c]">Freight operations</span>
          </span>
        </Link>
        <div className="workspace-scrollbar overflow-y-auto px-3 pb-3 lg:flex-1 lg:px-4 lg:pb-6">
          <SideNav groups={groups} />
        </div>
        <div className="hidden border-t border-white/[0.08] px-5 py-5 lg:block">
          <div className="flex items-center gap-3">
            <Avatar name={staff.name} tone="emerald" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-[#e1ebe5]">{staff.name.replace(/\s*\(.*\)/, "")}</p>
              <p className="truncate text-xs text-[#8eaa9c]">{ROLE_LABEL[staff.role]}</p>
            </div>
            {!staff.isDemo && <form action={signOut}>
              <button aria-label="Sign out" title="Sign out" className="rounded-lg p-2 text-[#8eaa9c] hover:bg-white/[0.06] hover:text-white"><LogOut aria-hidden className="h-4 w-4" /></button>
            </form>}
          </div>
          {staff.isDemo && <Link href="/staff/sign-in" className="mt-4 block rounded-lg border border-white/[0.12] px-3 py-2 text-center text-xs font-medium text-[#c5d8cd] hover:border-white/25 hover:text-white">Staff access</Link>}
        </div>
      </aside>

      <header className="sticky top-0 z-20 flex min-h-[68px] flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-5 py-3 md:px-8 xl:px-10">
        <div className="flex items-center gap-2.5 text-sm text-slate-500">
          {staff.isDemo ? <FlaskConical aria-hidden className="h-4 w-4 text-[#25896b]" /> : <Truck aria-hidden className="h-4 w-4 text-[#25896b]" />}
          <span className="font-medium text-slate-700">{staff.isDemo ? "Demo workspace" : "Operations workspace"}</span>
        </div>
        <div className="flex items-center gap-4">
          <Link href="/schedule" title="Operational clock for the 4 August 2026 snapshot" className="inline-flex items-center gap-2 rounded-lg bg-[#f3f6f4] px-3 py-2 text-xs font-medium text-slate-600">
            <Clock3 aria-hidden className="h-3.5 w-3.5 text-[#537562]" />4 Aug 2026 · {hhmm(now)} IST
          </Link>
          {staff.isDemo
            ? <Link href="/staff/sign-in" className="text-xs font-medium text-[#146c54] lg:hidden">Staff access</Link>
            : <form action={signOut} className="lg:hidden"><button className="text-xs font-medium text-slate-600">Sign out</button></form>}
        </div>
      </header>
      <main id="workspace-content" className="mx-auto max-w-[1600px] px-5 py-7 md:px-8 md:py-9 xl:px-10">
        {staff.isDemo && <div role="note" className="mb-7 flex items-start gap-2.5 text-xs leading-relaxed text-slate-500">
          <FlaskConical aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#537562]" />
          <p>Try the simulator in your own sandbox. The operations views are read-only; demo changes stay in your session.</p>
        </div>}
        {children}
      </main>
    </div>
  );
}
