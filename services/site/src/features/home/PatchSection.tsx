import Link from "next/link";
import { PatchNoteCard } from "@/features/patch-notes/components/PatchNoteCard";
import { getPatchNotes } from "@/features/patch-notes/lib/getPatchNotes";
import { DISCORD_URL } from "@/lib/site-config";

const quietLink =
  "border-b border-[rgba(155,155,168,0.4)] pb-[5px] font-['Inter'] text-xs leading-none " +
  "font-medium tracking-[0.18em] uppercase text-muted-foreground transition-colors " +
  "duration-200 hover:border-foreground hover:text-foreground";

export const PatchSection = async () => {
  const patchNotes = await getPatchNotes(3);

  return (
    <section
      id="patch"
      className="border-t border-border bg-background px-[clamp(20px,5vw,56px)] py-[clamp(70px,10vh,120px)]"
    >
      <div className="mx-auto max-w-[880px]">
        <p className="eyebrow m-0 mb-5 text-center">06 &mdash; Patch notes</p>
        <h2 className="section-title m-0 mb-[46px] text-center">WHAT CHANGED</h2>

        {patchNotes.length > 0 ? (
          <div className="flex flex-col gap-[18px]">
            {patchNotes.map((note) => (
              <PatchNoteCard key={note.slug} {...note} />
            ))}
          </div>
        ) : (
          <div
            className="rr-mask bg-[rgba(234,234,234,0.12)] p-px"
            style={{ "--rr": "10px" } as React.CSSProperties}
          >
            <div
              className="rr-mask bg-background px-[clamp(24px,4vw,48px)] py-[clamp(46px,7vw,76px)] text-center"
              style={{ "--rr": "10px", "--rr-off": "1px" } as React.CSSProperties}
            >
              <p className="m-0 mb-3.5 font-['Cinzel'] text-[15px] leading-none font-semibold tracking-[0.24em] text-secondary">
                NOTHING PUBLISHED YET
              </p>
              <p className="lede mx-auto mt-0 mb-[26px] max-w-[420px] text-[15px] text-muted-foreground">
                The first patch note goes up with the next beta build. Until
                then, changes are announced in Discord as they ship.
              </p>
              <a
                href={DISCORD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`${quietLink} border-[rgba(234,234,234,0.4)] text-foreground`}
              >
                Follow changes in Discord
              </a>
            </div>
          </div>
        )}

        <p className="mt-8 mb-0 text-center">
          <Link href="/patch-notes" className={quietLink}>
            All patch notes
          </Link>
        </p>
      </div>
    </section>
  );
};
