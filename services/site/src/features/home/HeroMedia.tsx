"use client";

import { useEffect, useState } from "react";
import { HERO_VIDEO } from "@/lib/site-config";

/**
 * Fond du hero. La video n'est montee que sur ecran large et hors
 * prefers-reduced-motion : ailleurs le poster suffit (data et batterie).
 * Sans asset, le fond texture sert de repli.
 */
export const HeroMedia: React.FC = () => {
  const [playVideo, setPlayVideo] = useState(false);

  useEffect(() => {
    if (!HERO_VIDEO) return;

    const wide = window.matchMedia("(min-width: 768px)");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPlayVideo(wide.matches && !calm.matches);

    sync();
    wide.addEventListener("change", sync);
    calm.addEventListener("change", sync);
    return () => {
      wide.removeEventListener("change", sync);
      calm.removeEventListener("change", sync);
    };
  }, []);

  if (!HERO_VIDEO) {
    return <div aria-hidden="true" className="asset-hatch absolute inset-0" />;
  }

  if (!playVideo) {
    return (
      <div
        aria-hidden="true"
        className="asset-hatch absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: `url(${HERO_VIDEO.poster})` }}
      />
    );
  }

  return (
    <video
      aria-hidden="true"
      muted
      loop
      autoPlay
      playsInline
      preload="metadata"
      poster={HERO_VIDEO.poster}
      className="asset-hatch absolute inset-0 h-full w-full object-cover"
    >
      {HERO_VIDEO.webm && <source src={HERO_VIDEO.webm} type="video/webm" />}
      <source src={HERO_VIDEO.mp4} type="video/mp4" />
    </video>
  );
};
