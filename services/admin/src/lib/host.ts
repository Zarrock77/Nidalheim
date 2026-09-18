import { readFile, stat } from "node:fs/promises";

const SNAPSHOT_PATH = process.env.HOST_SNAPSHOT_PATH || "/var/lib/nidalheim/ops/host.json";

/**
 * Le dashboard n'execute rien sur l'hote. Un timer systemd lance
 * `infra/ops/collect-host-snapshot.sh` en dehors de Docker et depose son
 * resultat dans un JSON, monte ici en lecture seule. Le conteneur web n'a donc
 * ni socket Docker, ni sudo, ni shell distant : au pire il lit un fichier
 * perime, ce que `stale` signale.
 */

export interface DiskUsage {
  mount: string;
  totalKb: number;
  usedKb: number;
  usePct: number;
}

export interface AptPackage {
  name: string;
  current: string;
  candidate: string;
  security: boolean;
}

export interface CertificateInfo {
  name: string;
  expiresAt: string;
  daysLeft: number;
}

export interface ContainerInfo {
  name: string;
  image: string;
  state: string;
  status: string;
  health: string | null;
  restartCount: number;
  startedAt: string | null;
}

export interface OutdatedDependency {
  name: string;
  current: string;
  wanted: string;
  latest: string;
}

export interface ServiceDependencies {
  service: string;
  manager: string;
  outdated: OutdatedDependency[];
  error?: string;
}

export interface HostSnapshot {
  collectedAt: string;
  hostname: string;
  os: string;
  kernel: string;
  uptimeSec: number;
  cpuCount: number;
  load: [number, number, number];
  memory: { totalKb: number; availableKb: number; usedPct: number };
  swap: { totalKb: number; usedKb: number };
  disks: DiskUsage[];
  apt: {
    updatesAvailable: number;
    securityUpdates: number;
    rebootRequired: boolean;
    lastUpdateCheck: string | null;
    packages: AptPackage[];
  };
  certificates: CertificateInfo[];
  docker: {
    containers: ContainerInfo[];
    imagesBytes: number;
    volumesBytes: number;
    buildCacheBytes: number;
  };
  dependencies: ServiceDependencies[];
  git: { branch: string; sha: string; subject: string; committedAt: string } | null;
}

export interface HostSnapshotResult {
  snapshot: HostSnapshot | null;
  ageSec: number | null;
  stale: boolean;
  error: string | null;
  path: string;
}

/** Au-dela de cet age le snapshot est considere comme perime (timer par defaut : 10 min). */
const STALE_AFTER_SEC = 25 * 60;

export async function readHostSnapshot(): Promise<HostSnapshotResult> {
  try {
    const [raw, stats] = await Promise.all([
      readFile(SNAPSHOT_PATH, "utf8"),
      stat(SNAPSHOT_PATH),
    ]);

    const snapshot = JSON.parse(raw) as HostSnapshot;
    const ageSec = Math.round((Date.now() - stats.mtimeMs) / 1000);

    return {
      snapshot,
      ageSec,
      stale: ageSec > STALE_AFTER_SEC,
      error: null,
      path: SNAPSHOT_PATH,
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      snapshot: null,
      ageSec: null,
      stale: true,
      error:
        code === "ENOENT"
          ? "Aucun snapshot : le collecteur systemd n'a pas encore tourne."
          : err instanceof Error
            ? err.message
            : "Lecture impossible",
      path: SNAPSHOT_PATH,
    };
  }
}
