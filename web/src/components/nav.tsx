"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarClock, ClipboardCheck, Cpu, FlaskConical, History, LayoutDashboard, ListChecks, MessagesSquare, Package, Settings,
  ShieldAlert, Warehouse, type LucideIcon,
} from "lucide-react";

const ICON: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard, "/approvals": ClipboardCheck, "/exceptions": ShieldAlert, "/inbox": MessagesSquare,
  "/schedule": CalendarClock, "/shipments": Package, "/yard": Warehouse, "/simulator": FlaskConical, "/audit": History,
  "/admin": Settings, "/engine": Cpu, "/scenarios": ListChecks,
};

export interface NavItem { href: string; label: string; count?: number; urgent?: boolean }
export interface NavGroup { title: string; items: NavItem[] }

export function SideNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="workspace-scrollbar flex gap-5 overflow-x-auto pb-2 lg:flex-col lg:gap-7 lg:overflow-visible lg:pb-0">
      {groups.map((g) => (
        <div key={g.title} className="shrink-0">
          <p className="hidden px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#78968a] lg:block">{g.title}</p>
          <ul className="flex gap-1 lg:block lg:space-y-1">
            {g.items.map((n) => {
              const active = path === n.href || path.startsWith(`${n.href}/`);
              const Icon = ICON[n.href] ?? LayoutDashboard;
              return (
                <li key={n.href}>
                  <Link href={n.href} aria-current={active ? "page" : undefined}
                    className={`group flex min-h-10 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${active ? "bg-[#24463a] text-white" : "text-[#b6c9bf] hover:bg-white/[0.05] hover:text-white"}`}>
                    <Icon aria-hidden strokeWidth={1.7} className={`h-[18px] w-[18px] shrink-0 ${active ? "text-[#9cdbbd]" : "text-[#78968a] group-hover:text-[#b6c9bf]"}`} />
                    <span className="flex-1">{n.label}</span>
                    {n.href === "/simulator" && <span className={`hidden rounded px-1.5 py-0.5 text-[10px] font-medium lg:inline ${active ? "bg-[#3e6756] text-white" : "bg-[#244034] text-[#a7d6bd]"}`}>TRY</span>}
                    {!!n.count && (
                      <span className={`min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums ${n.urgent ? "bg-rose-500 text-white" : "bg-white/10 text-[#d5e3db]"}`}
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
