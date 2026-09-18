import { PillarBanner } from "./PillarBanner";

const PILLARS = [
  {
    eyebrow: "02 — Generated quests",
    title: "Errands nobody scripted",
    body: "The world reads its own state and writes you an objective for it. A ferryman who drowned last night, a feud that started while you were away.",
    assetNote:
      "capture gameplay 16:9 · 1920×1080 · bandeau quêtes générées · plan large, journal de quête visible",
    tone: "gold" as const,
  },
  {
    eyebrow: "03 — Combat",
    title: "Weight before speed",
    body: "Melee built on an ability system, dodges that commit you, enemies that hunt by sight and by sound. Every swing costs something.",
    assetNote:
      "capture gameplay 16:9 · 1920×1080 · bandeau combat · esquive ou impact, HUD visible",
    reversed: true,
    tone: "neutral" as const,
  },
  {
    eyebrow: "04 — Survival",
    title: "The cold keeps a ledger",
    body: "Hunger, thirst, health and rest. Food, fire and sleep are decisions you make in the open, not entries in a menu.",
    assetNote:
      "capture gameplay 16:9 · 1920×1080 · bandeau survie · feu de camp de nuit, jauges visibles",
    tone: "gold" as const,
  },
];

export const WorldSection = () => {
  return (
    <section id="world" className="bg-background">
      {PILLARS.map((pillar, i) => (
        <PillarBanner key={pillar.title} {...pillar} delay={i * 0.12} />
      ))}
    </section>
  );
};
