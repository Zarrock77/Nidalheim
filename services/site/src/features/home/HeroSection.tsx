import Link from "next/link";
import { AssetNote } from "@/components/AssetNote";
import { HeroMedia } from "./HeroMedia";
import { BUILD, DOWNLOAD_URL } from "@/lib/site-config";

export const HeroSection = () => {
  return (
    <header
      id="top"
      className="relative flex min-h-[clamp(560px,100vh,1000px)] items-center justify-center overflow-hidden bg-background"
    >
      <HeroMedia />

      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[linear-gradient(180deg,rgba(10,10,15,0.88)_0%,rgba(10,10,15,0.34)_38%,rgba(10,10,15,0.5)_62%,rgba(10,10,15,0.96)_100%)]"
      />

      <AssetNote className="absolute right-[clamp(20px,5vw,40px)] bottom-[18px] left-[clamp(20px,5vw,40px)] text-left">
        vidéo hero 16:9 · 1920×1080 · muette · boucle ~20 s · &lt; 4 Mo · poster =
        frame 1 (1920×1080 JPEG &lt; 250 Ko)
      </AssetNote>

      <div className="relative z-[2] flex max-w-[900px] flex-col items-center gap-[clamp(18px,3vh,30px)] px-[clamp(20px,5vw,40px)] pt-[120px] pb-[110px] text-center">
        <p className="eyebrow m-0 text-foreground">Open beta · Free · Windows</p>

        <h1 className="m-0 font-['Cinzel'] text-[clamp(38px,9vw,96px)] leading-none font-bold tracking-[clamp(0.14em,3vw,0.3em)] text-secondary [margin-right:calc(-1*clamp(0.14em,3vw,0.3em))] [text-shadow:0_2px_0_#000,0_-1px_0_rgba(255,232,160,0.16)]">
          NIDALHEIM
        </h1>

        <div aria-hidden="true" className="h-px w-[72px] bg-[rgba(214,175,54,0.5)]" />

        <p className="lede m-0 max-w-[520px] text-[clamp(15px,2vw,19px)] text-foreground">
          The people of this world were not given their lines. Ask them anything
          and they answer you out loud.
        </p>

        <div className="mt-2 flex flex-col items-center gap-4">
          <a
            href={DOWNLOAD_URL ?? "#download"}
            className="rr-mask block min-h-11 box-border bg-secondary px-[34px] py-[19px] transition-colors duration-200 hover:bg-[#b89520]"
            style={{ "--rr": "8px" } as React.CSSProperties}
          >
            <span className="block font-['Cinzel'] text-[clamp(12px,1.4vw,14px)] leading-none font-semibold tracking-[0.2em] text-background">
              DOWNLOAD FOR WINDOWS
            </span>
          </a>

          <p className="mono-note m-0">
            {BUILD.platform} · {BUILD.size} · build {BUILD.version} · no account
            required
          </p>

          <Link
            href="#dialogue"
            className="mt-1.5 border-b border-[rgba(155,155,168,0.4)] pb-[5px] font-['Inter'] text-xs leading-none font-medium tracking-[0.18em] uppercase text-muted-foreground transition-colors duration-200 hover:border-foreground hover:text-foreground"
          >
            Hear an NPC answer
          </Link>
        </div>
      </div>

      {/* Indicateur de scroll : filet or qui descend en boucle. */}
      <div
        aria-hidden="true"
        className="absolute bottom-0 left-1/2 z-[2] h-[84px] w-px overflow-hidden"
      >
        <div className="h-full w-px bg-[linear-gradient(180deg,rgba(214,175,54,0)_0%,#d6af36_100%)] [animation:scrollrule_2.6s_linear_infinite]" />
      </div>
    </header>
  );
};
