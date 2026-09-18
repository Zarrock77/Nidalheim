import { Reveal } from "@/components/Reveal";

const FIGURES = [
  {
    value: "1.84 s",
    label: "median end-to-end, question to first audio. Target under 3 s.",
  },
  {
    value: "7 turns",
    label: "of conversation each NPC keeps, and carries between meetings.",
  },
  {
    value: "3 voices",
    label: "personalities in the beta build, each with its own voice and manner.",
  },
  {
    value: "UE 5.4",
    label: "Unreal Engine 5.4, Gameplay Ability System, semi-open world.",
  },
];

export const TechProofSection = () => {
  return (
    <section
      id="tech"
      className="border-t border-border bg-background px-[clamp(20px,5vw,56px)] py-[clamp(70px,10vh,120px)]"
    >
      <div className="mx-auto max-w-[1040px]">
        <p className="eyebrow m-0 mb-5 text-center">05 &mdash; Under the hood</p>
        <h2 className="section-title m-0 mb-[46px] text-center">
          HOW THE VOICES WORK
        </h2>

        <Reveal>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,360px),1fr))] border-t border-l border-border">
            {FIGURES.map((figure) => (
              <div
                key={figure.value}
                className="border-r border-b border-border bg-background px-[26px] py-[30px]"
              >
                <p className="m-0 mb-2.5 font-['Cinzel'] text-[clamp(26px,3vw,34px)] leading-none font-semibold tracking-[0.02em] text-secondary tabular-nums">
                  {figure.value}
                </p>
                <p className="m-0 font-['Inter'] text-sm leading-[1.7] font-light text-muted-foreground">
                  {figure.label}
                </p>
              </div>
            ))}
          </div>
        </Reveal>

        <div className="mt-[46px] grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-[clamp(24px,4vw,54px)]">
          <div>
            <p className="m-0 mb-3 font-['Inter'] text-[11px] leading-none font-medium tracking-[0.28em] text-primary-bright uppercase">
              The pipeline
            </p>
            <p className="lede m-0 text-[15px] text-muted-foreground">
              The game sends the world&rsquo;s current state and your history
              with the NPC to a cloud backend. A language model writes the reply;
              speech synthesis voices it. Text and audio stream back together, so
              the NPC starts speaking before the sentence is finished.
            </p>
          </div>

          <div>
            <p className="m-0 mb-3 font-['Inter'] text-[11px] leading-none font-medium tracking-[0.28em] text-primary-bright uppercase">
              Quests
            </p>
            <p className="lede m-0 text-[15px] text-muted-foreground">
              The same service writes objectives. It reads what has happened in
              the region, who is alive, what you already did, and returns a quest
              with its own text and conditions. Nothing is drawn from a fixed
              list.
            </p>
          </div>

          <div>
            <p className="m-0 mb-3 font-['Inter'] text-[11px] leading-none font-medium tracking-[0.28em] text-primary-bright uppercase">
              Requirements
            </p>
            <p className="m-0 font-mono text-[13px] leading-[1.9] text-muted-foreground">
              Windows 10/11 64-bit
              <br />
              GTX 1660 / RX 5600 XT
              <br />
              16 GB RAM &middot; 8 GB VRAM
              <br />
              broadband connection required
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
