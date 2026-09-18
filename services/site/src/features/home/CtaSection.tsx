import { AssetNote } from "@/components/AssetNote";
import { BUILD, DOWNLOAD_URL } from "@/lib/site-config";

export const CtaSection = () => {
  return (
    <section
      id="download"
      className="relative overflow-hidden border-t border-[rgba(214,175,54,0.28)] bg-background px-[clamp(20px,5vw,56px)] py-[clamp(80px,12vh,150px)]"
    >
      <div aria-hidden="true" className="asset-hatch absolute inset-0" />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[linear-gradient(180deg,rgba(10,10,15,0.94)_0%,rgba(10,10,15,0.8)_50%,rgba(10,10,15,0.97)_100%)]"
      />
      <AssetNote className="absolute top-3.5 left-5">
        capture gameplay 16:9 &middot; 1920&times;1080 &middot; fond de rappel CTA
        &middot; paysage, tr&egrave;s assombri
      </AssetNote>

      <div className="relative z-[2] mx-auto max-w-[620px] text-center">
        <h2 className="m-0 mb-[22px] font-['Cinzel'] text-[clamp(26px,4.4vw,46px)] leading-[1.15] font-bold tracking-[0.16em] text-secondary [text-shadow:0_2px_0_#000]">
          GO AND TALK TO THEM
        </h2>
        <p className="lede m-0 mb-[34px] text-[clamp(15px,1.8vw,17px)] text-foreground">
          Free open beta. No account, no launcher, no purchase.
        </p>

        <a
          href={DOWNLOAD_URL ?? "#download"}
          className="rr-mask box-border inline-block min-h-11 bg-secondary px-[34px] py-[19px] transition-colors duration-200 hover:bg-[#b89520]"
          style={{ "--rr": "8px" } as React.CSSProperties}
        >
          <span className="block font-['Cinzel'] text-[clamp(12px,1.4vw,14px)] leading-none font-semibold tracking-[0.2em] text-background">
            DOWNLOAD FOR WINDOWS
          </span>
        </a>

        <p className="mono-note mt-4 mb-0">
          {BUILD.platform} &middot; {BUILD.size} &middot; build {BUILD.version}
        </p>
      </div>
    </section>
  );
};
