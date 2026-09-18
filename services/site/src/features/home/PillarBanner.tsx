import { AssetNote } from "@/components/AssetNote";
import { Reveal } from "@/components/Reveal";

interface PillarBannerProps {
  /** Surtitre numerote, ex. « 02 — Generated quests ». */
  eyebrow: string;
  title: string;
  body: string;
  /** Specification de la capture attendue, affichee en developpement. */
  assetNote: string;
  /** Visuel a droite et texte a gauche (bandeau pair). */
  reversed?: boolean;
  /** Fond du bloc de texte : or tres sombre ou gris neutre. */
  tone?: "gold" | "neutral";
  delay?: number;
}

export const PillarBanner: React.FC<PillarBannerProps> = ({
  eyebrow,
  title,
  body,
  assetNote,
  reversed = false,
  tone = "gold",
  delay = 0,
}) => {
  const media = (
    <div
      className={`asset-hatch relative min-h-[clamp(280px,42vw,520px)] ${
        reversed ? "order-1" : ""
      }`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-0 ${
          reversed
            ? "bg-[linear-gradient(270deg,rgba(10,10,15,0.15)_0%,rgba(10,10,15,0.75)_100%)]"
            : "bg-[linear-gradient(90deg,rgba(10,10,15,0.15)_0%,rgba(10,10,15,0.75)_100%)]"
        }`}
      />
      <AssetNote className="absolute bottom-[18px] left-5">{assetNote}</AssetNote>
    </div>
  );

  const text = (
    <div
      className={`px-[clamp(24px,5vw,80px)] py-[clamp(40px,6vw,88px)] ${
        reversed ? "order-2" : ""
      } ${tone === "gold" ? "bg-surface-gold" : "bg-card"}`}
    >
      <Reveal delay={delay}>
        <p className="eyebrow m-0 mb-[18px] text-secondary">{eyebrow}</p>
        <h2 className="section-title m-0 mb-5 tracking-[0.1em]">{title}</h2>
        <p className="lede m-0 max-w-[460px] text-foreground">{body}</p>
      </Reveal>
    </div>
  );

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] items-center border-t border-border">
      {reversed ? (
        <>
          {text}
          {media}
        </>
      ) : (
        <>
          {media}
          {text}
        </>
      )}
    </div>
  );
};
