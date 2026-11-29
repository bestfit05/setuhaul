"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import {
  CalendarClock,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  History,
  LayoutDashboard,
  ListChecks,
  Menu,
  MessagesSquare,
  Package,
  Settings,
  ShieldAlert,
  Truck,
  Warehouse,
  X,
  type LucideIcon,
} from "lucide-react";

const ICON: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/approvals": ClipboardCheck,
  "/exceptions": ShieldAlert,
  "/inbox": MessagesSquare,
  "/schedule": CalendarClock,
  "/shipments": Package,
  "/yard": Warehouse,
  "/simulator": FlaskConical,
  "/audit": History,
  "/admin": Settings,
  "/engine": Cpu,
  "/scenarios": ListChecks,
};
const LABELS: Record<string, string> = {
  "/dashboard": "Overview",
  "/simulator": "Demo studio",
  "/engine": "Slot planner",
  "/scenarios": "Scenario coverage",
  "/schedule": "Dock schedule",
  "/shipments": "Shipments",
  "/yard": "Yard & docks",
  "/approvals": "Approvals",
  "/exceptions": "Exceptions",
  "/inbox": "Conversations",
  "/audit": "Activity log",
  "/admin": "Settings",
};
export interface NavItem {
  href: string;
  label: string;
  count?: number;
  urgent?: boolean;
}
export interface NavGroup {
  title: string;
  items: NavItem[];
}

export function SideNav({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="app-nav workspace-scrollbar">
      {groups.map((group) => (
        <div key={group.title}>
          <p className="app-nav-group">{group.title}</p>
          <ul className="space-y-1">
            {group.items.map((item) => {
              const Icon = ICON[item.href] ?? LayoutDashboard;
              const active = path === item.href || path.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className="app-nav-link"
                    onClick={onNavigate}
                  >
                    <Icon aria-hidden strokeWidth={1.8} />
                    <span>{LABELS[item.href] ?? item.label}</span>
                    {item.href === "/simulator" && <span className="app-nav-demo">DEMO</span>}
                    {!!item.count && (
                      <span className="app-nav-count" data-urgent={item.urgent} aria-label={`${item.count} items`}>
                        {item.count}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Native modal supplies keyboard containment, Escape and focus restoration on mobile. */
export function MobileNav({ groups }: { groups: NavGroup[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className="app-mobile-trigger"
        aria-label="Open navigation"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <Menu aria-hidden className="h-5 w-5" />
      </button>
      <dialog
        ref={dialog}
        className="app-mobile-dialog"
        aria-label="Workspace navigation"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="app-mobile-panel">
          <div className="flex items-center justify-between px-5 py-6">
            <Link
              href="/dashboard"
              onClick={() => dialog.current?.close()}
              className="flex items-center gap-3 font-semibold text-white"
            >
              <span className="app-brand-mark">
                <Truck aria-hidden className="h-5 w-5" />
              </span>
              SetuHaul
            </Link>
            <button
              type="button"
              className="app-mobile-close"
              aria-label="Close navigation"
              onClick={() => dialog.current?.close()}
            >
              <X aria-hidden className="h-5 w-5" />
            </button>
          </div>
          <SideNav groups={groups} onNavigate={() => dialog.current?.close()} />
        </div>
      </dialog>
    </>
  );
}

export function WorkspaceLocation() {
  const path = usePathname();
  const root = `/${path.split("/")[1]}`;
  const title = path.startsWith("/shipments/")
    ? "Shipment details"
    : path.startsWith("/inbox/")
      ? "Conversation"
      : (LABELS[root] ?? "Workspace");
  return (
    <div className="app-location">
      <span className="app-location-parent">
        Workspace <span className="ml-3 text-slate-300">/</span>
      </span>
      <span className="app-location-title">{title}</span>
    </div>
  );
}
