"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Compass, FileCheck2, FolderLock, LayoutDashboard, Settings, ShieldCheck, Truck } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/suppliers", label: "Suppliers", icon: Truck },
  { href: "/fsvp-plans", label: "FSVP Plans", icon: FileCheck2 },
  { href: "/documents", label: "Document Vault", icon: FolderLock },
  { href: "/alerts", label: "Regulatory Alerts", icon: Bell },
  { href: "/discovery", label: "Supplier Discovery", icon: Compass },
  { href: "/settings", label: "Settings / QI Roster", icon: Settings },
];

export function Sidebar({ orgName, openAlerts }: { orgName: string; openAlerts: number }) {
  const path = usePathname();
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-navy text-slate-300 max-md:hidden">
      <Link href="/dashboard" className="flex items-center gap-2 px-5 py-5 text-white">
        <ShieldCheck className="h-6 w-6 text-emerald-400" />
        <div className="leading-tight"><div className="font-bold">Vettly</div><div className="truncate text-[11px] text-slate-400">{orgName}</div></div>
      </Link>
      <nav className="flex-1 space-y-0.5 px-3" aria-label="Main">
        {NAV.map((n) => {
          const active = path === n.href || path.startsWith(`${n.href}/`);
          return (
            <Link key={n.href} href={n.href} className={cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors", active ? "bg-white/10 text-white" : "hover:bg-white/5 hover:text-white")}>
              <n.icon className="h-4 w-4" />
              <span className="flex-1">{n.label}</span>
              {n.href === "/alerts" && openAlerts > 0 ? <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white">{openAlerts}</span> : null}
            </Link>
          );
        })}
      </nav>
      <p className="px-5 py-4 text-[11px] text-slate-500">21 CFR Part 1, Subpart L</p>
    </aside>
  );
}
