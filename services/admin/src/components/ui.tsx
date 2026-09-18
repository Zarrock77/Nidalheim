import type { ReactNode } from "react";

/** Cadre dore a coins concaves, langage visuel partage avec le site et les docs. */
export function Panel({
  title,
  subtitle,
  action,
  children,
  tone = "default",
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  tone?: "default" | "danger";
}) {
  const border = tone === "danger" ? "bg-[#7d152c]" : "bg-[#d6af36]/35";

  // h-full sur les deux niveaux : dans une grille, le cadre s'etire a la
  // hauteur de la rangee et le fond dore apparaitrait seul sous le contenu si
  // l'interieur ne suivait pas.
  return (
    <section className={`reverse-radius h-full ${border} p-px`}>
      <div className="reverse-radius-inner h-full bg-[#121218] p-5 sm:p-6">
        {(title || action) && (
          <header className="mb-5 flex items-start justify-between gap-4">
            <div>
              {title && (
                <h2 className="font-display text-[15px] uppercase tracking-[0.18em] text-[#eaeaea]">
                  {title}
                </h2>
              )}
              {subtitle && <p className="mt-1.5 text-[12px] text-[#9b9ba8]">{subtitle}</p>}
            </div>
            {action}
          </header>
        )}
        {children}
      </div>
    </section>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "default" | "ok" | "warn" | "danger";
}) {
  const color =
    tone === "danger"
      ? "text-[#e0687f]"
      : tone === "warn"
        ? "text-[#d6af36]"
        : tone === "ok"
          ? "text-[#6fc08c]"
          : "text-[#eaeaea]";

  return (
    <div className="reverse-radius-sm bg-[#1a1a24] p-4">
      <p className="text-[10px] uppercase tracking-[0.22em] text-[#9b9ba8]">{label}</p>
      <p className={`mt-2 font-display text-[26px] leading-none ${color}`}>{value}</p>
      {hint && <p className="mt-2 text-[11px] text-[#9b9ba8]">{hint}</p>}
    </div>
  );
}

const TONE_STYLES: Record<string, string> = {
  ok: "border-[#3f7d55]/60 bg-[#3f7d55]/15 text-[#6fc08c]",
  warn: "border-[#b8892a]/60 bg-[#b8892a]/15 text-[#d6af36]",
  danger: "border-[#7d152c]/70 bg-[#7d152c]/20 text-[#e0687f]",
  neutral: "border-[#9b9ba8]/30 bg-[#9b9ba8]/10 text-[#9b9ba8]",
};

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: keyof typeof TONE_STYLES;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] uppercase tracking-[0.15em] ${TONE_STYLES[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatusDot({ state }: { state: "up" | "degraded" | "down" }) {
  const color =
    state === "up" ? "bg-[#6fc08c]" : state === "degraded" ? "bg-[#d6af36]" : "bg-[#e0687f]";
  return <span className={`inline-block h-2 w-2 rotate-45 ${color}`} aria-hidden />;
}

export function Meter({ pct, tone }: { pct: number; tone?: "ok" | "warn" | "danger" }) {
  const clamped = Math.min(Math.max(pct, 0), 100);
  const resolved = tone ?? (clamped >= 90 ? "danger" : clamped >= 75 ? "warn" : "ok");
  const color =
    resolved === "danger" ? "bg-[#e0687f]" : resolved === "warn" ? "bg-[#d6af36]" : "bg-[#3f7d55]";

  return (
    <div className="h-1.5 w-full bg-[#0a0a0f]">
      <div className={`h-full ${color}`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="py-8 text-center text-[12px] uppercase tracking-[0.2em] text-[#9b9ba8]">
      {children}
    </p>
  );
}

export function Notice({
  tone = "warn",
  children,
}: {
  tone?: "warn" | "danger" | "neutral";
  children: ReactNode;
}) {
  const style =
    tone === "danger"
      ? "border-[#7d152c] bg-[#25131c] text-[#e0687f]"
      : tone === "warn"
        ? "border-[#b8892a]/60 bg-[#1f1a10] text-[#d6af36]"
        : "border-[#9b9ba8]/30 bg-[#1a1a24] text-[#9b9ba8]";

  return (
    <div className={`reverse-radius-sm border px-4 py-3 text-[12px] ${style}`}>{children}</div>
  );
}

/** Courbe compacte, sans dependance de graphe : deux series superposees. */
export function Sparkline({
  points,
  labels,
  width = 620,
  height = 120,
}: {
  points: Array<{ label: string; series: Record<string, number> }>;
  labels: Array<{ key: string; name: string; color: string }>;
  width?: number;
  height?: number;
}) {
  if (points.length < 2) {
    return <EmptyState>Pas encore assez de donnees</EmptyState>;
  }

  const max = Math.max(
    1,
    ...points.flatMap((point) => labels.map((label) => point.series[label.key] ?? 0)),
  );
  const stepX = width / (points.length - 1);
  const toY = (value: number) => height - (value / max) * (height - 12) - 6;

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[120px] w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Activite sur ${points.length} jours`}
      >
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1={0}
            x2={width}
            y1={height * ratio}
            y2={height * ratio}
            stroke="#ffffff"
            strokeOpacity={0.05}
          />
        ))}
        {labels.map((label) => (
          <polyline
            key={label.key}
            fill="none"
            stroke={label.color}
            strokeWidth={1.8}
            points={points
              .map((point, i) => `${i * stepX},${toY(point.series[label.key] ?? 0)}`)
              .join(" ")}
          />
        ))}
      </svg>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4">
          {labels.map((label) => (
            <span key={label.key} className="flex items-center gap-2 text-[11px] text-[#9b9ba8]">
              <span className="h-px w-4" style={{ backgroundColor: label.color }} />
              {label.name}
            </span>
          ))}
        </div>
        <span className="text-[11px] text-[#9b9ba8]">
          {points[0].label} → {points[points.length - 1].label} · max {max}
        </span>
      </div>
    </div>
  );
}
