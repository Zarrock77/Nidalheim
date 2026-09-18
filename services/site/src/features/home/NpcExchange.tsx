"use client";

import React, { useEffect, useState } from "react";
import type { NpcTurn } from "./npc-demo-data";

/** Delai avant que le PNJ commence a repondre. */
const ASK_MS = 900;
/** Le compteur de latence monte sur 45% de la duree annoncee. */
const LATENCY_RATIO = 450;
/** Cadence de frappe. */
const TYPE_MS = 22;
/** Pause avant l'echange suivant. */
const HOLD_MS = 2600;

const WAVEFORM_BARS = 12;

type Phase = "ask" | "wait" | "speak";

interface NpcExchangeProps {
  line: NpcTurn;
  heading: string;
  /** Faux au rendu serveur et sous prefers-reduced-motion : tout s'affiche d'emblee. */
  animating: boolean;
  onDone: () => void;
}

/**
 * Un echange joue. Le parent le remonte via `key` a chaque changement de tour
 * ou de PNJ, ce qui reinitialise l'etat sans reset manuel dans un effet.
 */
export const NpcExchange: React.FC<NpcExchangeProps> = ({
  line,
  heading,
  animating,
  onDone,
}) => {
  const [chars, setChars] = useState(0);
  const [phase, setPhase] = useState<Phase>("ask");
  const [lat, setLat] = useState(0);

  // Attente, puis montee du compteur de latence, puis bascule en parole.
  useEffect(() => {
    if (!animating) return;

    const total = line.ms * LATENCY_RATIO;
    let ticker = 0;

    const toWait = window.setTimeout(() => {
      setPhase("wait");
      const start = Date.now();
      const tick = () => {
        const p = Math.min(1, (Date.now() - start) / total);
        setLat(line.ms * p);
        if (p < 1) ticker = window.setTimeout(tick, 70);
      };
      tick();
    }, ASK_MS);

    const toSpeak = window.setTimeout(() => {
      window.clearTimeout(ticker);
      setLat(line.ms);
      setPhase("speak");
    }, ASK_MS + total);

    return () => {
      window.clearTimeout(toWait);
      window.clearTimeout(toSpeak);
      window.clearTimeout(ticker);
    };
  }, [animating, line.ms]);

  // Frappe caractere par caractere, puis passage de relais au parent.
  useEffect(() => {
    if (!animating || phase !== "speak") return;

    if (chars < line.a.length) {
      const t = window.setTimeout(() => setChars((c) => c + 1), TYPE_MS);
      return () => window.clearTimeout(t);
    }

    const t = window.setTimeout(onDone, HOLD_MS);
    return () => window.clearTimeout(t);
  }, [animating, phase, chars, line.a.length, onDone]);

  const full = !animating || chars >= line.a.length;
  const reply = animating ? line.a.slice(0, chars) : line.a;
  const typing = animating && phase === "speak" && !full;
  const speaking = !animating || phase === "speak";
  const readout = !animating
    ? `RESPONSE ${line.ms.toFixed(2)} S · VOICE SYNTHESISED · MEMORY 7 TURNS`
    : phase === "ask"
      ? "LISTENING"
      : `RESPONSE ${lat.toFixed(2)} S · VOICE SYNTHESISED · MEMORY 7 TURNS`;

  return (
    <>
      <p className="m-0 mb-2 font-['Inter'] text-[10px] leading-none font-medium tracking-[0.3em] text-muted-foreground uppercase">
        You
      </p>
      <p className="mx-auto mt-0 mb-8 max-w-[460px] font-['Inter'] text-[clamp(14px,1.6vw,16px)] leading-[1.75] font-light text-muted-foreground">
        &ldquo;{line.q}&rdquo;
      </p>

      <p className="m-0 mb-3 font-['Cinzel'] text-[11px] leading-none font-semibold tracking-[0.3em] text-secondary">
        {heading}
      </p>
      <p className="mx-auto mt-0 mb-[26px] min-h-24 max-w-[520px] font-['Inter'] text-[clamp(16px,2.2vw,21px)] leading-[1.75] font-light text-foreground [text-wrap:pretty]">
        &ldquo;{reply}
        {typing && (
          <span
            aria-hidden="true"
            className="ml-1 inline-block h-[19px] w-[9px] bg-secondary align-[-3px] [animation:caret_1s_step-end_infinite]"
          />
        )}
        {full && <>&rdquo;</>}
      </p>

      {speaking && (
        <div
          aria-hidden="true"
          className="mb-[22px] flex h-[30px] items-center justify-center gap-1"
        >
          {Array.from({ length: WAVEFORM_BARS }, (_, i) => (
            <div
              key={i}
              className={`h-full w-0.5 ${
                i % 2 ? "bg-secondary" : "bg-secondary-dim"
              }`}
              style={{
                animation: `wf 1.1s ease-in-out ${(i * 0.09).toFixed(
                  2
                )}s infinite`,
              }}
            />
          ))}
        </div>
      )}

      <p aria-live="polite" className="mono-note m-0 tracking-[0.08em]">
        {readout}
      </p>
    </>
  );
};
