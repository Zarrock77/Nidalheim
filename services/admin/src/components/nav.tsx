"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Vue d'ensemble" },
  { href: "/users", label: "Joueurs" },
  { href: "/infra", label: "Infrastructure" },
  { href: "/audit", label: "Journal" },
];

export function Nav() {
  const pathname = usePathname();

  return (
    <nav className="flex flex-wrap gap-1">
      {LINKS.map((link) => {
        const active =
          link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);

        return (
          <Link
            key={link.href}
            href={link.href}
            className={`font-display border-b-2 px-3 py-2 text-[11px] uppercase tracking-[0.2em] transition-colors ${
              active
                ? "border-[#d6af36] text-[#d6af36]"
                : "border-transparent text-[#9b9ba8] hover:text-[#eaeaea]"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
