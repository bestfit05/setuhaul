import Link from "next/link";
import { after } from "next/server";
import { Clock3, FlaskConical, LogOut, Search, ShieldCheck, Truck } from "lucide-react";
import { q } from "@/lib/db";
import { demoNow, hhmm } from "@/domain/clock";
import { requireWorkspaceAccess } from "@/lib/staff";
import { tick } from "@/jobs/worker";
import { signOut } from "@/app/actions";
import { MobileNav, SideNav, WorkspaceLocation, type NavGroup } from "@/components/nav";
import { Avatar } from "@/components/ui";

const ROLE_LABEL = {
  ADMIN: "Administrator",
  PLANNER: "Warehouse planner",
  COORDINATOR: "Operations coordinator",
  VIEWER: "Demo visitor",
} as const;

/** Shared workspace chrome. Public browsing must never wake the production message worker. */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireWorkspaceAccess();
  const now = await demoNow();
  if (!staff.isDemo)
    after(async () => {
      await tick().catch(() => {});
    });

  const [counts] = staff.isDemo
    ? [{ approvals: 0, cases: 0, urgent: 0, undelivered: 0, human: 0 }]
    : await q(
        `
    SELECT
      (SELECT COUNT(*)::int FROM booking_requests br JOIN shipments s USING(shipment_id)
        WHERE br.status = 'PENDING_APPROVAL' AND br.expires_at > now() AND s.destination_facility_id = ANY($1)) AS approvals,
      (SELECT COUNT(*)::int FROM escalation_cases WHERE status <> 'RESOLVED' AND (facility_id IS NULL OR facility_id = ANY($1))) AS cases,
      (SELECT COUNT(*)::int FROM escalation_cases WHERE status <> 'RESOLVED' AND urgency IN ('HIGH','CRITICAL')
        AND (facility_id IS NULL OR facility_id = ANY($1))) AS urgent,
      (SELECT COUNT(*)::int FROM outbound_messages WHERE status IN ('FAILED','BLOCKED','UNCERTAIN')) AS undelivered,
      (SELECT COUNT(*)::int FROM conversation_state WHERE mode = 'HUMAN') AS human`,
        [staff.facilities],
      );

  const groups: NavGroup[] = [
    {
      title: "Workspace",
      items: [
        { href: "/dashboard", label: "Overview" },
        { href: "/simulator", label: "Demo simulator" },
        { href: "/engine", label: "Slot engine" },
        { href: "/scenarios", label: "Scenarios" },
      ],
    },
    {
      title: "Operations",
      items: [
        { href: "/schedule", label: "Dock timeline" },
        { href: "/shipments", label: "Shipments" },
        { href: "/yard", label: "Yard & docks" },
      ],
    },
    ...(!staff.isDemo
      ? [
          {
            title: "Dispatch",
            items: [
              { href: "/approvals", label: "Approvals", count: counts.approvals, urgent: counts.approvals > 0 },
              { href: "/exceptions", label: "Exceptions", count: counts.cases, urgent: counts.urgent > 0 },
              {
                href: "/inbox",
                label: "Conversations",
                count: counts.undelivered + counts.human,
                urgent: counts.undelivered > 0,
              },
              { href: "/audit", label: "Activity log" },
              ...(staff.role === "ADMIN" ? [{ href: "/admin", label: "Settings" }] : []),
            ],
          },
        ]
      : []),
  ];

  return (
    <div className="app-frame">
      <a
        href="#workspace-content"
        className="sr-only z-50 rounded-lg bg-white px-4 py-3 text-sm text-emerald-900 focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <aside className="app-sidebar">
        <Link href="/dashboard" className="app-brand" aria-label="SetuHaul overview">
          <span className="app-brand-mark">
            <Truck aria-hidden strokeWidth={1.7} className="h-6 w-6" />
          </span>
          <span>
            <span className="app-brand-name">SetuHaul</span>
            <span className="app-brand-subtitle block">Freight, in flow.</span>
          </span>
        </Link>
        <SideNav groups={groups} />
        <div className="app-profile">
          <div className="app-profile-row">
            <Avatar name={staff.name} tone="indigo" />
            <div className="min-w-0 flex-1">
              <p className="app-profile-name">{staff.name.replace(/\s*\(.*\)/, "")}</p>
              <p className="app-profile-role">{ROLE_LABEL[staff.role]}</p>
            </div>
            {!staff.isDemo && (
              <form action={signOut}>
                <button
                  aria-label="Sign out"
                  title="Sign out"
                  className="rounded-lg p-2 text-[#8eaa9c] hover:bg-white/[0.06] hover:text-white"
                >
                  <LogOut aria-hidden className="h-4 w-4" />
                </button>
              </form>
            )}
          </div>
          {staff.isDemo && (
            <Link href="/staff/sign-in" className="app-staff-link">
              <ShieldCheck aria-hidden className="h-4 w-4" />
              Staff workspace
            </Link>
          )}
        </div>
      </aside>

      <header className="app-topbar">
        <div className="flex min-w-0 items-center gap-3">
          <MobileNav groups={groups} />
          <WorkspaceLocation />
        </div>
        <div className="app-top-actions">
          <form action="/shipments" method="get" role="search" className="app-search">
            <Search aria-hidden />
            <input name="q" type="search" placeholder="Find a shipment…" aria-label="Search shipments" />
          </form>
          <Link href="/schedule" className="app-clock" title="Operational snapshot clock">
            <Clock3 aria-hidden />
            <span>
              <strong>4 Aug 2026</strong>
              {hhmm(now)} IST
            </span>
          </Link>
          {staff.isDemo ? (
            <span className="app-demo-label">
              <FlaskConical aria-hidden className="h-3.5 w-3.5" />
              Demo data
            </span>
          ) : (
            <span className="app-demo-label">
              <ShieldCheck aria-hidden className="h-3.5 w-3.5" />
              {ROLE_LABEL[staff.role]}
            </span>
          )}
        </div>
      </header>
      <main id="workspace-content" className="app-main">
        {children}
      </main>
    </div>
  );
}
