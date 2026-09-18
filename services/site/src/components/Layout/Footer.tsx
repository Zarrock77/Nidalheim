import Link from "next/link";
import { AssetNote } from "@/components/AssetNote";
import { DISCORD_URL, DOCS_URL } from "@/lib/site-config";

const linkClass =
  "py-1.5 font-['Inter'] text-[13px] leading-none font-light text-foreground " +
  "transition-colors duration-200 hover:text-secondary";

const headingClass =
  "m-0 mb-0.5 font-['Inter'] text-[10px] leading-none font-medium " +
  "tracking-[0.3em] uppercase text-muted-foreground";

/** Ancres préfixées "/" : elles restent valides depuis /patch-notes/[slug]. */
const COLUMNS = [
  {
    heading: "The game",
    links: [
      { label: "Dialogue", href: "/#dialogue" },
      { label: "World", href: "/#world" },
      { label: "Technology", href: "/#tech" },
      { label: "Download", href: "/#download" },
    ],
  },
  {
    heading: "Project",
    links: [
      { label: "Patch notes", href: "/patch-notes" },
      { label: "Documentation", href: DOCS_URL, external: true },
      { label: "Discord", href: DISCORD_URL, external: true },
    ],
  },
  {
    heading: "Account",
    links: [
      { label: "Sign in", href: "/login" },
      { label: "Create an account", href: "/register" },
      { label: "Link a game session", href: "/device" },
    ],
  },
];

export const Footer: React.FC = () => {
  return (
    <footer className="border-t border-border bg-background px-[clamp(20px,5vw,56px)] pt-[clamp(50px,7vh,80px)] pb-10">
      <div className="mx-auto grid max-w-[1040px] grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-9">
        <div>
          <p className="m-0 mb-3.5 font-['Cinzel'] text-[15px] leading-none font-bold tracking-[0.3em] text-secondary">
            NIDALHEIM
          </p>
          <p className="m-0 font-['Inter'] text-[13px] leading-[1.8] font-light text-muted-foreground">
            A Norse dark fantasy action-adventure, built in Unreal Engine 5. Free
            open beta.
          </p>
        </div>

        {COLUMNS.map((column) => (
          <div key={column.heading} className="flex flex-col gap-3">
            <p className={headingClass}>{column.heading}</p>
            {column.links.map((link) =>
              "external" in link && link.external ? (
                <a
                  key={link.label}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={linkClass}
                >
                  {link.label}
                </a>
              ) : (
                <Link key={link.label} href={link.href} className={linkClass}>
                  {link.label}
                </Link>
              )
            )}
          </div>
        ))}
      </div>

      <div className="mx-auto mt-10 flex max-w-[1040px] flex-wrap justify-between gap-3 border-t border-border pt-6">
        <p className="mono-note m-0">
          &copy; 2026 Nidalheim &mdash; Epitech EIP &middot; open beta
        </p>
        <AssetNote>
          og:image &agrave; produire &middot; 1200&times;630 &middot; mot-marque
          or sur capture assombrie
        </AssetNote>
      </div>
    </footer>
  );
};
