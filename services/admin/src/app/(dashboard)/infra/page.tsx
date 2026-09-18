import { readHostSnapshot } from "@/lib/host";
import { getNpcs } from "@/lib/api";
import { Badge, EmptyState, Meter, Notice, Panel, StatTile } from "@/components/ui";
import { formatDate, formatDuration, formatKb, formatBytes, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function InfraPage() {
  const [hostResult, npcsResult] = await Promise.all([
    readHostSnapshot(),
    getNpcs().then(
      (data) => ({ ok: true as const, npcs: data.npcs }),
      () => ({ ok: false as const, npcs: [] }),
    ),
  ]);

  const snapshot = hostResult.snapshot;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-[22px] uppercase tracking-[0.15em] text-[#eaeaea]">
          Infrastructure
        </h1>
        <p className="mt-1.5 text-[12px] text-[#9b9ba8]">
          Instantané collecté sur l&apos;hôte
          {snapshot ? ` ${formatRelative(snapshot.collectedAt)}` : ""} · lecture seule
        </p>
      </div>

      {!snapshot && (
        <Notice tone="warn">
          {hostResult.error} Le collecteur se configure avec{" "}
          <code className="text-[#d6af36]">infra/ops/install-collector.sh</code> sur le VPS ;
          il dépose son instantané dans{" "}
          <code className="text-[#d6af36]">{hostResult.path}</code>.
        </Notice>
      )}

      {snapshot && hostResult.stale && (
        <Notice tone="warn">
          Instantané vieux de {formatDuration(hostResult.ageSec ?? 0)} — le timer systemd
          <code className="mx-1 text-[#d6af36]">nidalheim-ops-collector.timer</code>
          est probablement arrêté. Les chiffres ci-dessous datent d&apos;autant.
        </Notice>
      )}

      {snapshot && (
        <>
          <Panel title="Conteneurs" subtitle="docker ps relevé par le collecteur">
            {snapshot.docker.containers.length === 0 ? (
              <EmptyState>Aucun conteneur relevé</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#d6af36]/15 text-left">
                      <Th>Conteneur</Th>
                      <Th>Image</Th>
                      <Th>État</Th>
                      <Th>Redémarrages</Th>
                      <Th>Depuis</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.docker.containers.map((container) => (
                      <tr key={container.name} className="border-b border-[#ffffff]/5">
                        <td className="px-3 py-3 text-[#eaeaea]">{container.name}</td>
                        <td className="px-3 py-3 font-mono text-[11px] text-[#9b9ba8]">
                          {container.image}
                        </td>
                        <td className="px-3 py-3">
                          <Badge
                            tone={
                              container.state === "running"
                                ? container.health === "unhealthy"
                                  ? "warn"
                                  : "ok"
                                : "danger"
                            }
                          >
                            {container.health ?? container.state}
                          </Badge>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={
                              container.restartCount > 3 ? "text-[#e0687f]" : "text-[#9b9ba8]"
                            }
                          >
                            {container.restartCount}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-[#9b9ba8]">
                          {formatRelative(container.startedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Stockage">
              <div className="flex flex-col gap-4">
                {snapshot.disks.map((disk) => (
                  <div key={disk.mount}>
                    <div className="flex items-baseline justify-between text-[12px]">
                      <span className="text-[#eaeaea]">{disk.mount}</span>
                      <span className="text-[#9b9ba8]">
                        {formatKb(disk.usedKb)} / {formatKb(disk.totalKb)} · {disk.usePct} %
                      </span>
                    </div>
                    <div className="mt-2">
                      <Meter pct={disk.usePct} />
                    </div>
                  </div>
                ))}

                <div className="grid grid-cols-3 gap-3 pt-2">
                  <StatTile label="Images" value={formatBytes(snapshot.docker.imagesBytes)} />
                  <StatTile label="Volumes" value={formatBytes(snapshot.docker.volumesBytes)} />
                  <StatTile
                    label="Cache build"
                    value={formatBytes(snapshot.docker.buildCacheBytes)}
                  />
                </div>
              </div>
            </Panel>

            <Panel title="Ressources" subtitle={`${snapshot.cpuCount} vCPU`}>
              <div className="flex flex-col gap-4">
                <div>
                  <div className="flex items-baseline justify-between text-[12px]">
                    <span className="text-[#eaeaea]">Mémoire</span>
                    <span className="text-[#9b9ba8]">
                      {formatKb(snapshot.memory.totalKb - snapshot.memory.availableKb)} /{" "}
                      {formatKb(snapshot.memory.totalKb)}
                    </span>
                  </div>
                  <div className="mt-2">
                    <Meter pct={snapshot.memory.usedPct} />
                  </div>
                </div>

                {snapshot.swap.totalKb > 0 && (
                  <div>
                    <div className="flex items-baseline justify-between text-[12px]">
                      <span className="text-[#eaeaea]">Swap</span>
                      <span className="text-[#9b9ba8]">
                        {formatKb(snapshot.swap.usedKb)} / {formatKb(snapshot.swap.totalKb)}
                      </span>
                    </div>
                    <div className="mt-2">
                      <Meter pct={(snapshot.swap.usedKb / snapshot.swap.totalKb) * 100} />
                    </div>
                  </div>
                )}

                <dl className="flex flex-col gap-2 pt-2 text-[12px]">
                  <Row
                    label="Charge (1 / 5 / 15 min)"
                    value={snapshot.load.map((value) => value.toFixed(2)).join("  ")}
                  />
                  <Row label="Uptime" value={formatDuration(snapshot.uptimeSec)} />
                  {snapshot.git && (
                    <>
                      <Row
                        label="Version déployée"
                        value={`${snapshot.git.branch} @ ${snapshot.git.sha.slice(0, 8)}`}
                      />
                      <Row label="Commit" value={snapshot.git.subject} />
                      <Row label="Daté du" value={formatDate(snapshot.git.committedAt)} />
                    </>
                  )}
                </dl>
              </div>
            </Panel>
          </div>

          <Panel
            title="Mises à jour système"
            subtitle="Constat uniquement — appliquer via SSH ou le workflow de déploiement"
          >
            <div className="mb-5 grid gap-3 sm:grid-cols-3">
              <StatTile
                label="Paquets à jour"
                value={snapshot.apt.updatesAvailable}
                tone={snapshot.apt.updatesAvailable > 0 ? "warn" : "ok"}
                hint={
                  snapshot.apt.lastUpdateCheck
                    ? `index apt ${formatRelative(snapshot.apt.lastUpdateCheck)}`
                    : undefined
                }
              />
              <StatTile
                label="Correctifs sécurité"
                value={snapshot.apt.securityUpdates}
                tone={snapshot.apt.securityUpdates > 0 ? "danger" : "ok"}
              />
              <StatTile
                label="Redémarrage"
                value={snapshot.apt.rebootRequired ? "Requis" : "Non"}
                tone={snapshot.apt.rebootRequired ? "danger" : "ok"}
              />
            </div>

            {snapshot.apt.packages.length === 0 ? (
              <EmptyState>Système à jour</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#d6af36]/15 text-left">
                      <Th>Paquet</Th>
                      <Th>Installé</Th>
                      <Th>Disponible</Th>
                      <Th>Type</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.apt.packages.map((pkg) => (
                      <tr key={pkg.name} className="border-b border-[#ffffff]/5">
                        <td className="px-3 py-2.5 text-[#eaeaea]">{pkg.name}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#9b9ba8]">
                          {pkg.current}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#d6af36]">
                          {pkg.candidate}
                        </td>
                        <td className="px-3 py-2.5">
                          {pkg.security ? (
                            <Badge tone="danger">sécurité</Badge>
                          ) : (
                            <span className="text-[#9b9ba8]">courant</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Dépendances des services"
            subtitle="Relevé npm/pnpm outdated — la montée de version passe par un commit"
          >
            {snapshot.dependencies.length === 0 ? (
              <EmptyState>Aucun relevé</EmptyState>
            ) : (
              <div className="grid gap-5 lg:grid-cols-2">
                {snapshot.dependencies.map((service) => (
                  <div key={service.service} className="reverse-radius-sm bg-[#1a1a24] p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-display text-[13px] text-[#eaeaea]">
                        {service.service}
                      </span>
                      <Badge tone={service.outdated.length === 0 ? "ok" : "warn"}>
                        {service.manager} · {service.outdated.length}
                      </Badge>
                    </div>

                    {service.error ? (
                      <p className="mt-3 text-[11px] text-[#e0687f]">{service.error}</p>
                    ) : service.outdated.length === 0 ? (
                      <p className="mt-3 text-[11px] text-[#9b9ba8]">Tout est à jour.</p>
                    ) : (
                      <ul className="mt-3 flex flex-col gap-1.5 text-[11px]">
                        {service.outdated.slice(0, 12).map((dep) => (
                          <li key={dep.name} className="flex justify-between gap-3">
                            <span className="truncate text-[#eaeaea]">{dep.name}</span>
                            <span className="shrink-0 font-mono text-[#9b9ba8]">
                              {dep.current} → <span className="text-[#d6af36]">{dep.latest}</span>
                            </span>
                          </li>
                        ))}
                        {service.outdated.length > 12 && (
                          <li className="text-[#9b9ba8]">
                            … et {service.outdated.length - 12} de plus
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Certificats TLS">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {snapshot.certificates.map((cert) => (
                <div key={cert.name} className="reverse-radius-sm bg-[#1a1a24] p-4">
                  <p className="truncate text-[12px] text-[#eaeaea]">{cert.name}</p>
                  <p
                    className={`font-display mt-2 text-[20px] ${
                      cert.daysLeft < 10
                        ? "text-[#e0687f]"
                        : cert.daysLeft < 21
                          ? "text-[#d6af36]"
                          : "text-[#6fc08c]"
                    }`}
                  >
                    {cert.daysLeft} j
                  </p>
                  <p className="mt-1 text-[11px] text-[#9b9ba8]">{formatDate(cert.expiresAt)}</p>
                </div>
              ))}
            </div>
          </Panel>
        </>
      )}

      <Panel title="PNJ configurés" subtitle="Table npcs — source de vérité du dialogue IA">
        {!npcsResult.ok || npcsResult.npcs.length === 0 ? (
          <EmptyState>Aucun PNJ lisible</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[#d6af36]/15 text-left">
                  <Th>Identifiant</Th>
                  <Th>Nom</Th>
                  <Th>Modèle LLM</Th>
                  <Th>Voix</Th>
                  <Th>Messages</Th>
                </tr>
              </thead>
              <tbody>
                {npcsResult.npcs.map((npc) => (
                  <tr key={npc.id} className="border-b border-[#ffffff]/5">
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[#d6af36]">{npc.id}</td>
                    <td className="px-3 py-2.5 text-[#eaeaea]">{npc.name}</td>
                    <td className="px-3 py-2.5 text-[#9b9ba8]">{npc.llm_model ?? "défaut"}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[#9b9ba8]">
                      {npc.voice_id ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-[#9b9ba8]">{npc.message_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return (
    <th className="px-3 pb-3 text-[10px] font-normal uppercase tracking-[0.2em] text-[#9b9ba8]">
      {children}
    </th>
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
