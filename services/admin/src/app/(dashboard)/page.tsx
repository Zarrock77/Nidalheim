import Link from "next/link";
import { getStats, type AdminStats } from "@/lib/api";
import { probeAll } from "@/lib/health";
import { readHostSnapshot } from "@/lib/host";
import {
  Badge,
  EmptyState,
  Meter,
  Notice,
  Panel,
  Sparkline,
  StatTile,
  StatusDot,
} from "@/components/ui";
import { formatDuration, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [services, hostResult, statsResult] = await Promise.all([
    probeAll(),
    readHostSnapshot(),
    getStats().then(
      (stats) => ({ ok: true as const, stats }),
      (err: Error) => ({ ok: false as const, error: err.message }),
    ),
  ]);

  const snapshot = hostResult.snapshot;
  const down = services.filter((service) => service.state !== "up");
  const rootDisk = snapshot?.disks.find((disk) => disk.mount === "/") ?? snapshot?.disks[0];
  const expiringCert = snapshot?.certificates
    .slice()
    .sort((a, b) => a.daysLeft - b.daysLeft)[0];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-[22px] uppercase tracking-[0.15em] text-[#eaeaea]">
          Vue d&apos;ensemble
        </h1>
        <p className="mt-1.5 text-[12px] text-[#9b9ba8]">
          Sondes en direct sur le réseau interne · instantané hôte{" "}
          {hostResult.snapshot ? formatRelative(hostResult.snapshot.collectedAt) : "indisponible"}
        </p>
      </div>

      {down.length > 0 && (
        <Notice tone="danger">
          {down.length === 1
            ? `${down[0].label} ne répond pas correctement (${down[0].detail ?? down[0].state}).`
            : `${down.length} services ne répondent pas correctement : ${down
                .map((service) => service.label)
                .join(", ")}.`}
        </Notice>
      )}

      <Panel
        title="Santé des services"
        subtitle="Sondes HTTP directes sur les conteneurs, Cloudflare exclu du chemin"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {services.map((service) => (
            <div key={service.key} className="reverse-radius-sm bg-[#1a1a24] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[13px] text-[#eaeaea]">{service.label}</span>
                <StatusDot state={service.state} />
              </div>
              <p className="mt-1 text-[11px] text-[#9b9ba8]">{service.domain}</p>
              <div className="mt-3 flex items-baseline gap-2">
                <span
                  className={`font-display text-[20px] ${
                    service.state === "up"
                      ? "text-[#6fc08c]"
                      : service.state === "degraded"
                        ? "text-[#d6af36]"
                        : "text-[#e0687f]"
                  }`}
                >
                  {service.state === "up"
                    ? "En ligne"
                    : service.state === "degraded"
                      ? "Dégradé"
                      : "Hors ligne"}
                </span>
                {service.latencyMs !== null && (
                  <span className="text-[11px] text-[#9b9ba8]">{service.latencyMs} ms</span>
                )}
              </div>
              {service.detail && (
                <p className="mt-2 text-[11px] text-[#e0687f]">{service.detail}</p>
              )}
              {service.httpStatus !== null && !service.detail && (
                <p className="mt-2 text-[11px] text-[#9b9ba8]">HTTP {service.httpStatus}</p>
              )}
            </div>
          ))}
        </div>
      </Panel>

      {statsResult.ok ? (
        <StatsSection stats={statsResult.stats} />
      ) : (
        <Panel title="Population" tone="danger">
          <Notice tone="danger">
            Statistiques indisponibles : {statsResult.error}
          </Notice>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Hôte" subtitle={snapshot?.hostname ?? "Snapshot absent"}>
          {snapshot ? (
            <dl className="flex flex-col gap-3 text-[12px]">
              <Row label="Système" value={snapshot.os} />
              <Row label="Noyau" value={snapshot.kernel} />
              <Row label="Uptime" value={formatDuration(snapshot.uptimeSec)} />
              <Row
                label="Charge"
                value={snapshot.load.map((value) => value.toFixed(2)).join("  ")}
              />
              <Row label="Mémoire" value={`${snapshot.memory.usedPct.toFixed(0)} % utilisée`} />
              {rootDisk && (
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9b9ba8]">Disque {rootDisk.mount}</span>
                    <span className="text-[#eaeaea]">{rootDisk.usePct} %</span>
                  </div>
                  <div className="mt-2">
                    <Meter pct={rootDisk.usePct} />
                  </div>
                </div>
              )}
            </dl>
          ) : (
            <Notice>{hostResult.error}</Notice>
          )}
        </Panel>

        <Panel title="Mises à jour" subtitle="Constat seul — aucune action depuis cette page">
          {snapshot ? (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3">
                <StatTile
                  label="Paquets apt"
                  value={snapshot.apt.updatesAvailable}
                  tone={snapshot.apt.updatesAvailable > 0 ? "warn" : "ok"}
                />
                <StatTile
                  label="Sécurité"
                  value={snapshot.apt.securityUpdates}
                  tone={snapshot.apt.securityUpdates > 0 ? "danger" : "ok"}
                />
              </div>
              {snapshot.apt.rebootRequired && (
                <Notice tone="danger">Redémarrage de l&apos;hôte requis.</Notice>
              )}
              <Link
                href="/infra"
                className="font-display text-[11px] uppercase tracking-[0.2em] text-[#d6af36] hover:underline"
              >
                Détail de l&apos;infrastructure →
              </Link>
            </div>
          ) : (
            <EmptyState>Snapshot indisponible</EmptyState>
          )}
        </Panel>

        <Panel title="Certificats TLS" subtitle="Let's Encrypt, renouvelé par le service certbot">
          {snapshot && snapshot.certificates.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {snapshot.certificates.map((cert) => (
                <li key={cert.name} className="flex items-center justify-between gap-3">
                  <span className="text-[12px] text-[#eaeaea]">{cert.name}</span>
                  <Badge
                    tone={cert.daysLeft < 10 ? "danger" : cert.daysLeft < 21 ? "warn" : "ok"}
                  >
                    {cert.daysLeft} j
                  </Badge>
                </li>
              ))}
              {expiringCert && expiringCert.daysLeft < 10 && (
                <Notice tone="danger">
                  {expiringCert.name} expire dans {expiringCert.daysLeft} jours — vérifier certbot.
                </Notice>
              )}
            </ul>
          ) : (
            <EmptyState>Aucun certificat relevé</EmptyState>
          )}
        </Panel>
      </div>
    </div>
  );
}

function StatsSection({ stats }: { stats: AdminStats }) {
  return (
    <>
      <Panel title="Population" subtitle="Comptes non supprimés">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Joueurs"
            value={formatNumber(stats.users.total)}
            hint={`${stats.users.admins} administrateur${stats.users.admins > 1 ? "s" : ""}`}
          />
          <StatTile
            label="Inscriptions 7 j"
            value={formatNumber(stats.signups.last7d)}
            hint={`${stats.signups.last24h} sur 24 h`}
            tone="ok"
          />
          <StatTile
            label="Sessions actives"
            value={formatNumber(stats.activity.activeSessions)}
            hint="refresh tokens valides"
          />
          <StatTile
            label="Sanctionnés"
            value={formatNumber(stats.users.suspended + stats.users.banned)}
            hint={`${stats.users.banned} banni${stats.users.banned > 1 ? "s" : ""} · ${
              stats.users.suspended
            } suspendu${stats.users.suspended > 1 ? "s" : ""}`}
            tone={stats.users.banned + stats.users.suspended > 0 ? "warn" : "default"}
          />
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Panel title="Activité" subtitle="14 derniers jours">
          <Sparkline
            points={stats.series.map((point) => ({
              label: point.day.slice(5),
              series: {
                messages: point.messages,
                quests: point.quests,
                signups: point.signups,
              },
            }))}
            labels={[
              { key: "messages", name: "Messages PNJ", color: "#d6af36" },
              { key: "quests", name: "Quêtes générées", color: "#6fc08c" },
              { key: "signups", name: "Inscriptions", color: "#9b9ba8" },
            ]}
          />
        </Panel>

        <Panel title="Contenu" subtitle="Totaux cumulés">
          <div className="grid grid-cols-2 gap-3">
            <StatTile label="PNJ" value={formatNumber(stats.content.npcs)} />
            <StatTile label="Quêtes" value={formatNumber(stats.content.quests)} />
            <StatTile
              label="Messages"
              value={formatNumber(stats.content.chatMessages)}
              hint={`${stats.activity.messages24h} sur 24 h`}
            />
            <StatTile
              label="Quêtes finies 24 h"
              value={formatNumber(stats.activity.questsCompleted24h)}
            />
          </div>
        </Panel>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[#9b9ba8]">{label}</dt>
      <dd className="truncate text-right text-[#eaeaea]">{value}</dd>
    </div>
  );
}
