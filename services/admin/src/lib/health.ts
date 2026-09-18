const TIMEOUT_MS = 4000;

export interface ServiceProbe {
  key: string;
  label: string;
  url: string;
  /** Domaine public correspondant, purement informatif. */
  domain?: string;
}

export interface ServiceHealth extends ServiceProbe {
  state: "up" | "degraded" | "down";
  httpStatus: number | null;
  latencyMs: number | null;
  detail: string | null;
  payload: Record<string, unknown> | null;
}

/**
 * Cibles sondees. Les URL par defaut sont les noms de service du reseau Docker
 * interne : le dashboard ne sort jamais vers l'exterieur pour verifier la prod,
 * ce qui evite de mesurer Cloudflare au lieu du service lui-meme.
 */
export const SERVICE_PROBES: ServiceProbe[] = [
  {
    key: "api-auth",
    label: "API Auth",
    url: process.env.PROBE_API_AUTH_URL || "http://nidalheim-api-auth:3001/health",
    domain: "api-auth.nidalheim.com",
  },
  {
    key: "api-game",
    label: "API Game",
    url: process.env.PROBE_API_GAME_URL || "http://nidalheim-api-game:3002/health",
    domain: "api-game.nidalheim.com",
  },
  {
    key: "site",
    label: "Site vitrine",
    url: process.env.PROBE_SITE_URL || "http://nidalheim-site:3000/",
    domain: "www.nidalheim.com",
  },
  {
    key: "docs",
    label: "Documentation",
    url: process.env.PROBE_DOCS_URL || "http://nidalheim-docs:3000/login",
    domain: "docs.nidalheim.com",
  },
];

async function probe(target: ServiceProbe): Promise<ServiceHealth> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(target.url, {
      signal: controller.signal,
      cache: "no-store",
      redirect: "manual",
    });
    const latencyMs = Date.now() - startedAt;

    let payload: Record<string, unknown> | null = null;
    if (res.headers.get("content-type")?.includes("application/json")) {
      try {
        payload = (await res.json()) as Record<string, unknown>;
      } catch {
        payload = null;
      }
    }

    // Une redirection est une reponse valide : `/` du site et `/login` des docs
    // repondent 200, mais une 3xx signifie tout autant que le service ecoute.
    const reachable = res.status < 400;
    const degraded = res.status === 503 || payload?.db === "down";

    return {
      ...target,
      state: degraded ? "degraded" : reachable ? "up" : "down",
      httpStatus: res.status,
      latencyMs,
      detail: degraded ? "Base de donnees injoignable" : null,
      payload,
    };
  } catch (err) {
    return {
      ...target,
      state: "down",
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      detail: err instanceof Error && err.name === "AbortError" ? "Timeout" : "Injoignable",
      payload: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeAll(): Promise<ServiceHealth[]> {
  return Promise.all(SERVICE_PROBES.map(probe));
}
