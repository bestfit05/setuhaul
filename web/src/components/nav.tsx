"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarClock, ClipboardCheck, History, LayoutDashboard, MessageCircle, MessagesSquare, Package, Settings,
  ShieldAlert, Warehouse, type LucideIcon,
} from "lucide-react";

const ICON: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard, "/approvals": ClipboardCheck, "/exceptions": ShieldAlert, "/inbox": MessagesSquare,
  "/schedule": CalendarClock, "/shipments": Package, "/yard": Warehouse, "/simulator": MessageCircle, "/audit": History,
  "/admin": Settings,
};

export interface NavItem { href: string; label: string; count?: number; urgent?: boolean }
export interface NavGroup { title: string; items: NavItem[] }

export function SideNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</p>
          <ul className="space-y-0.5">
            {g.items.map((n) => {
              const active = path === n.href || path.startsWith(`${n.href}/`);
              const Icon = ICON[n.href] ?? LayoutDashboard;
              return (
                <li key={n.href}>
                  <Link href={n.href} aria-current={active ? "page" : undefined}
                    className={`group flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
                    <Icon aria-hidden className={`h-4 w-4 shrink-0 ${active ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-600"}`} />
                    <span className="flex-1">{n.label}</span>
                    {!!n.count && (
                      <span className={`min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums ${n.urgent ? "bg-rose-600 text-white" : "bg-slate-200 text-slate-700"}`}
                        aria-label={`${n.count} ${n.urgent ? "urgent" : ""} items`}>{n.count}</span>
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
