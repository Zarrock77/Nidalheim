"use client";

import React, { useCallback, useState, useSyncExternalStore } from "react";
import { motion, useReducedMotion } from "motion/react";
import { NPCS } from "./npc-demo-data";
import { NpcExchange } from "./NpcExchange";

const noopSubscribe = () => () => {};

/** Faux au rendu serveur, vrai une fois hydrate — sans setState dans un effet. */
function useHasMounted() {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  );
}

export const NpcDemoSection: React.FC = () => {
  const prefersReduced = useReducedMotion();
  const mounted = useHasMounted();
  const [npc, setNpc] = useState(0);
  const [turn, setTurn] = useState(0);

  const animating = mounted && !prefersReduced;
  const current = NPCS[npc];

  const nextTurn = useCallback(() => {
    setTurn((prev) => (prev >= current.turns.length - 1 ? 0 : prev + 1));
  }, [current.turns.length]);

  const pick = (i: number) => {
    setNpc(i);
    setTurn(0);
  };

  return (
    <section
      id="dialogue"
      className="border-t border-border bg-background px-[clamp(20px,5vw,56px)] py-[clamp(80px,12vh,140px)]"
    >
      <div className="mx-auto max-w-[880px] text-center">
        <p className="eyebrow m-0 mb-5">01 &mdash; Live dialogue</p>
        <h2 className="section-title m-0 mb-[22px] text-[clamp(28px,5vw,44px)] leading-[1.15] tracking-[0.16em]">
          THE WORLD ANSWERS
        </h2>
        <p className="lede mx-auto mt-0 mb-[46px] max-w-[520px] text-[clamp(15px,1.8vw,17px)] text-muted-foreground">
          Ask what you like. The reply is written and voiced while you wait. This
          exchange is replaying a real session, at real speed.
        </p>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.9, ease: "easeOut" }}
        className="rr-mask mx-auto max-w-[880px] bg-secondary p-px"
        style={{ "--rr": "14px" } as React.CSSProperties}
      >
        <div
          className="rr-mask bg-background px-[clamp(20px,4vw,48px)] pt-[clamp(24px,4vw,42px)] pb-[clamp(22px,3vw,34px)]"
          style={{ "--rr": "14px", "--rr-off": "1px" } as React.CSSProperties}
        >
          <div
            role="tablist"
            aria-label="Choose an NPC"
            className="flex flex-wrap justify-center gap-[clamp(16px,3vw,34px)] border-b border-border pb-6"
          >
            {NPCS.map((entry, i) => {
              const active = i === npc;
              return (
                <button
                  key={entry.label}
                  type="button"
                  role="tab"
                  id={`npc-tab-${i}`}
                  aria-selected={active}
                  aria-controls="npc-exchange"
                  onClick={() => pick(i)}
                  className="flex min-h-11 cursor-pointer flex-col items-center gap-2 border-0 bg-transparent px-0.5 py-2.5"
                >
                  <span
                    className={`font-['Cinzel'] text-[clamp(10px,1.2vw,12px)] leading-none font-semibold tracking-[0.24em] whitespace-nowrap ${
                      active ? "text-secondary" : "text-muted-foreground"
                    }`}
                  >
                    {entry.label}
                  </span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="block h-px w-full bg-secondary"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div
            id="npc-exchange"
            role="tabpanel"
            aria-labelledby={`npc-tab-${npc}`}
            className="min-h-[280px] pt-[clamp(26px,4vw,40px)] text-center"
          >
            <NpcExchange
              key={`${npc}-${turn}`}
              line={current.turns[turn]}
              heading={current.heading}
              animating={animating}
              onDone={nextTurn}
            />
          </div>
        </div>
      </motion.div>

      <p className="lede mx-auto mt-[30px] max-w-[620px] text-center text-[clamp(14px,1.7vw,16px)] text-primary">
        None of these lines were written in advance. Each reply is generated from
        the state of the world and the NPC&rsquo;s own memory, then voiced by
        speech synthesis.
      </p>
    </section>
  );
};
