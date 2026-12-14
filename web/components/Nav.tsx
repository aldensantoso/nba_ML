"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppData } from "@/lib/data";
import { timeAgo } from "@/lib/dates";

const LINKS = [
  { href: "/", label: "Today" },
  { href: "/team", label: "My Team" },
  { href: "/matchup", label: "Matchup" },
  { href: "/waivers", label: "Waivers" },
  { href: "/trade", label: "Trades" },
  { href: "/players", label: "Players" },
  { href: "/teams", label: "Teams" },
  { href: "/league", label: "League" },
  { href: "/about", label: "Model" },
];

export default function Nav() {
  const path = usePathname();
  const { data } = useAppData();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand"><span className="brand-dot" /> NBA ML</Link>
        <nav className="nav">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href}
              className={(l.href === "/" ? path === "/" : path?.startsWith(l.href)) ? "active" : ""}>
              {l.label}
            </Link>
          ))}
        </nav>
        {data && (
          <span className="updated" title={data.meta.updated}>
            Data updated {timeAgo(data.meta.updated)}
          </span>
        )}
      </div>
    </header>
  );
}
