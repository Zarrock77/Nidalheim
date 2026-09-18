import React from "react";
import Link from "next/link";
import { PatchNoteMeta } from "@/features/patch-notes/types";

/**
 * Carte de patch note : liseré or et coins concaves, comme le reste du site
 * (l'ancienne carte utilisait un border-left et un rounded-lg incohérents).
 */
export const PatchNoteCard: React.FC<PatchNoteMeta> = ({
  slug,
  title,
  version,
  date,
  summary,
}) => {
  return (
    <Link
      href={`/patch-notes/${slug}`}
      className="rr-mask block bg-secondary p-px"
      style={{ "--rr": "10px" } as React.CSSProperties}
    >
      <div
        className="rr-mask bg-card px-[clamp(22px,3vw,34px)] py-[clamp(24px,3vw,32px)]"
        style={{ "--rr": "10px", "--rr-off": "1px" } as React.CSSProperties}
      >
        <p className="m-0 mb-3.5 font-['Inter'] text-[10px] leading-none font-medium tracking-[0.3em] text-secondary uppercase">
          {version} &middot; {date}
        </p>
        <h3 className="m-0 mb-2.5 font-['Cinzel'] text-[clamp(19px,2.2vw,23px)] leading-[1.25] font-semibold tracking-[0.06em] text-foreground">
          {title}
        </h3>
        <p className="m-0 font-['Inter'] text-sm leading-[1.75] font-light text-muted-foreground [text-wrap:pretty]">
          {summary}
        </p>
      </div>
    </Link>
  );
};
