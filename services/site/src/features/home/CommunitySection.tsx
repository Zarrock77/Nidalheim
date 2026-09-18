import { DISCORD_URL } from "@/lib/site-config";

export const CommunitySection = () => {
  return (
    <section
      id="community"
      className="border-t border-border bg-background px-[clamp(20px,5vw,56px)] py-[clamp(70px,10vh,120px)]"
    >
      <div className="mx-auto max-w-[660px] text-center">
        <p className="eyebrow m-0 mb-5">07 &mdash; Community</p>
        <h2 className="section-title m-0 mb-[26px]">TELL US WHAT BROKE</h2>
        <p className="lede m-0 mb-9 text-[clamp(15px,1.8vw,17px)] text-muted-foreground">
          Bug reports, odd NPC answers, and build announcements all live in one
          place.
        </p>

        <a
          href={DISCORD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="rr-mask inline-block bg-[rgba(214,175,54,0.5)] p-px"
          style={{ "--rr": "9px" } as React.CSSProperties}
        >
          <span
            className="rr-mask block box-border min-h-11 bg-card px-[34px] py-[18px] font-['Cinzel'] text-[13px] leading-none font-semibold tracking-[0.2em] text-secondary"
            style={{ "--rr": "9px", "--rr-off": "1px" } as React.CSSProperties}
          >
            JOIN THE DISCORD
          </span>
        </a>
      </div>
    </section>
  );
};
