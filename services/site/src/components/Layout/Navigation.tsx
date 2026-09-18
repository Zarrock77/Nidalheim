"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/AuthContext";
import { UserMenu } from "@/components/auth/UserMenu";

const navLinks = [
  { name: "Dialogue", href: "/#dialogue" },
  { name: "World", href: "/#world" },
  { name: "Patch notes", href: "/patch-notes" },
];

const linkClass =
  "font-['Inter'] text-[10px] font-medium uppercase leading-none tracking-[0.18em] " +
  "whitespace-nowrap py-3 text-foreground transition-colors duration-200 hover:text-secondary";

export const Navigation: React.FC = () => {
  const { user, isReady } = useAuth();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 60);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <nav
      className={`fixed top-0 right-0 left-0 z-40 flex flex-nowrap items-center justify-between gap-[18px] px-[clamp(20px,4vw,56px)] py-[18px] transition-[background-color,backdrop-filter,border-color] duration-[400ms] ease-out ${
        scrolled
          ? "border-b border-[rgba(234,234,234,0.1)] bg-[rgba(10,10,15,0.9)] backdrop-blur-[14px]"
          : "border-b border-transparent bg-transparent"
      }`}
    >
      <Link
        href="/"
        className="font-['Cinzel'] text-[17px] leading-none font-bold tracking-[0.3em] text-secondary [text-shadow:0_1px_0_#000]"
      >
        NIDALHEIM
      </Link>

      <div className="flex min-w-0 flex-nowrap items-center justify-end gap-[clamp(12px,1.6vw,26px)]">
        {/* Masques sous 768px : la barre resterait en nowrap et deborderait a 375px. */}
        <div className="hidden items-center gap-[clamp(12px,1.6vw,26px)] md:flex">
          {navLinks.map((link) => (
            <Link key={link.name} href={link.href} className={linkClass}>
              {link.name}
            </Link>
          ))}
        </div>

        {isReady && user ? (
          <UserMenu />
        ) : (
          <>
            <span
              aria-hidden="true"
              className="hidden h-[18px] w-px bg-[rgba(234,234,234,0.18)] md:block"
            />
            <Link
              href="/login"
              className={`${linkClass} text-muted-foreground hover:text-foreground`}
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="rr-mask border border-[rgba(214,175,54,0.45)] px-[14px] py-[13px] font-['Cinzel'] text-[10px] leading-none font-semibold tracking-[0.16em] whitespace-nowrap text-secondary transition-colors duration-200 hover:bg-[rgba(214,175,54,0.1)]"
              style={{ "--rr": "7px" } as React.CSSProperties}
            >
              SIGN UP
            </Link>
          </>
        )}
      </div>
    </nav>
  );
};
