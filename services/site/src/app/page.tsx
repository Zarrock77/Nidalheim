import { Metadata } from "next";
import { HeroSection } from "@/features/home/HeroSection";
import { NpcDemoSection } from "@/features/home/NpcDemoSection";
import { WorldSection } from "@/features/home/WorldSection";
import { TechProofSection } from "@/features/home/TechProofSection";
import { PatchSection } from "@/features/home/PatchSection";
import { CommunitySection } from "@/features/home/CommunitySection";
import { CtaSection } from "@/features/home/CtaSection";

export const metadata: Metadata = {
  title: "Nidalheim: NPCs that answer you out loud",
  description:
    "A Norse dark fantasy action-adventure where NPCs are not given their lines. Ask them anything and they answer out loud, in under two seconds. Free open beta on Windows.",
  keywords: [
    "Nidalheim",
    "AI NPC",
    "generative dialogue",
    "voiced NPCs",
    "Action RPG",
    "Dark Fantasy",
    "Unreal Engine 5",
    "open beta",
  ],
  openGraph: {
    title: "Nidalheim: NPCs that answer you out loud",
    description:
      "Generated quests and voiced NPCs with their own memory, in a Norse dark fantasy world. Free open beta on Windows.",
    url: "https://www.nidalheim.com",
    siteName: "Nidalheim",
    // images: [
    //   {
    //     url: "https://www.nidalheim.com/og-cover.jpg",
    //     width: 1200,
    //     height: 630,
    //     alt: "Nidalheim — NPCs that answer you out loud",
    //   },
    // ],
    locale: "en_US",
    type: "website",
  },
  alternates: {
    canonical: "https://www.nidalheim.com",
  },
  other: {
    discord: "https://discord.gg/yKyHQyANvm",
  },
};

export default async function HomePage() {
  return (
    <>
      <HeroSection />
      <NpcDemoSection />
      <WorldSection />
      <TechProofSection />
      <PatchSection />
      <CommunitySection />
      <CtaSection />
    </>
  );
}
