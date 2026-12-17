import { jest } from "@jest/globals";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";

/**
 * Device Authorization Grant (RFC 8628) de bout en bout : la seule facon dont le client UE5 se connecte.
 * Le jeu demande un code, le joueur l'approuve (ou le refuse) sur le site, le jeu sonde /device/token.
 *
 * Seul Postgres est remplace, par un faux A ETAT : la table `device_codes` (avec son expiration), `users`
 * et `refresh_tokens`. Les routes, les services, la signature et la verification des JWT tournent pour de
 * vrai. Ce qui n'est pas teste ici : le SQL lui-meme.
 */

// Aucune valeur ressemblant a un secret dans le depot : gitleaks scanne l'historique.
process.env.JWT_SECRET ??= randomBytes(32).toString("base64");
delete process.env.DEVICE_VERIFICATION_BASE_URL;

type QueryResult = { rows: unknown[]; rowCount: number };
type DeviceRow = { device_code: string; user_code: string; data: string; expires_at: number };
type UserRow = {
  id: string;
  username: string;
  email: string;
  role: string;
  status: string;
  suspended_until: Date | null;
  deleted_at: Date | null;
};

const devices = new Map<string, DeviceRow>();
const users = new Map<string, UserRow>();
const refreshTokens = new Set<string>();
const ok = (rows: unknown[] = []): QueryResult => ({ rows, rowCount: rows.length });
const alive = (d: DeviceRow) => d.expires_at > Date.now();

/** Aiguillage sur le texte de la requete, sur le modele de auth-flow.test.ts. */
async function fakeQuery(text: string, values: unknown[] = []): Promise<QueryResult> {
  const sql = text.replace(/\s+/g, " ").trim();

  if (/^SELECT 1 FROM device_codes WHERE user_code = \$1/.test(sql)) {
    return ok([...devices.values()].filter((d) => d.user_code === values[0]).map(() => ({ "?column?": 1 })));
  }
  if (/^INSERT INTO device_codes/.test(sql)) {
    const [device_code, user_code, data, ttlSec] = values as [string, string, string, number];
    devices.set(device_code, { device_code, user_code, data, expires_at: Date.now() + ttlSec * 1000 });
    return ok();
  }
  if (/^SELECT data FROM device_codes WHERE device_code = \$1 AND expires_at > NOW\(\)/.test(sql)) {
    const d = devices.get(values[0] as string);
    return ok(d && alive(d) ? [{ data: d.data }] : []);
  }
  if (/^SELECT data FROM device_codes WHERE user_code = \$1 AND expires_at > NOW\(\)/.test(sql)) {
    return ok([...devices.values()].filter((d) => d.user_code === values[0] && alive(d)).map((d) => ({ data: d.data })));
  }
  if (/^UPDATE device_codes SET data = \$1 WHERE device_code = \$2/.test(sql)) {
    const d = devices.get(values[1] as string);
    if (d) d.data = values[0] as string;
    return ok();
  }
  if (/^DELETE FROM device_codes WHERE expires_at < NOW\(\)/.test(sql)) {
    for (const [code, d] of devices) if (!alive(d)) devices.delete(code);
    return ok();
  }
  if (/^DELETE FROM device_codes WHERE device_code = \$1/.test(sql)) {
    devices.delete(values[0] as string);
    return ok();
  }

  if (/FROM users WHERE id = \$1$/.test(sql)) {
    const u = users.get(values[0] as string);
    return ok(u ? [u] : []);
  }
  if (/^INSERT INTO refresh_tokens/.test(sql)) {
    refreshTokens.add(`${values[0]}:${values[1]}`);
    return ok();
  }

  throw new Error(`fake db: requete non prevue par ce test : ${sql}`);
}

jest.unstable_mockModule("../src/services/db.js", () => ({
  default: { query: jest.fn(fakeQuery), connect: jest.fn() },
}));

let server: Server;
let baseUrl: string;
let signAccessToken: typeof import("../src/services/jwt.js").signAccessToken;
let verifyToken: typeof import("../src/services/jwt.js").verifyToken;
let purgeExpiredDevices: typeof import("../src/services/devices.js").purgeExpiredDevices;

const PLAYER: UserRow = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "eirik",
  email: "eirik@example.com",
  role: "player",
  status: "active",
  suspended_until: null,
  deleted_at: null,
};

beforeAll(async () => {
  const express = (await import("express")).default;
  const { default: deviceRoute } = await import("../src/routes/device.js");
  ({ signAccessToken, verifyToken } = await import("../src/services/jwt.js"));
  ({ purgeExpiredDevices } = await import("../src/services/devices.js"));

  const app = express();
  app.use(express.json());
  app.use(deviceRoute);

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  devices.clear();
  refreshTokens.clear();
  users.clear();
  users.set(PLAYER.id, { ...PLAYER });
});

async function post(path: string, body: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

/** Jeton de la session web du joueur, celle avec laquelle il approuve sur le site. */
const webToken = () => signAccessToken({ id: PLAYER.id, username: PLAYER.username, role: PLAYER.role });

const authorize = async () => {
  const res = await post("/device/authorize", {});
  expect(res.status).toBe(200);
  return res.body as { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string };
};

/** Fait expirer une autorisation en cours, comme si ses 10 minutes etaient ecoulees. */
const expire = (deviceCode: string) => {
  devices.get(deviceCode)!.expires_at = Date.now() - 1;
};

describe("device flow (RFC 8628) de bout en bout", () => {
  it("autoriser, sonder en attente, consulter, approuver, recuperer les jetons une seule fois", async () => {
    // 1. Le jeu demande un code. Le code utilisateur est court, sans caractere ambigu.
    const created = await authorize();
    expect(created.device_code).toMatch(/^[0-9a-f]{64}$/);
    expect(created.user_code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);

    // 2. Le jeu sonde avant l'approbation : il doit attendre.
    const pending = await post("/device/token", { device_code: created.device_code });
    expect(pending).toEqual({ status: 400, body: { error: "authorization_pending" } });

    // 3. La page /device consulte le code (saisi en minuscules par le joueur).
    const lookup = await post("/device/lookup", { user_code: created.user_code.toLowerCase() }, webToken());
    expect(lookup.status).toBe(200);
    expect(lookup.body.user_code).toBe(created.user_code);
    expect(lookup.body.expires_in).toBeGreaterThan(590);
    expect(lookup.body.expires_in).toBeLessThanOrEqual(600);

    // 4. Le joueur approuve : un couple de jetons PROPRE a l'appareil est emis et sa session enregistree.
    const approved = await post("/device/approve", { user_code: created.user_code }, webToken());
    expect(approved).toEqual({ status: 200, body: { status: "approved" } });
    expect(refreshTokens.size).toBe(1);

    // 5. Le jeu sonde : il recoit le compte et des jetons valides, au nom du joueur.
    const tokens = await post("/device/token", { device_code: created.device_code });
    expect(tokens.status).toBe(200);
    expect(tokens.body.user).toMatchObject({ id: PLAYER.id, username: "eirik", role: "player" });
    expect(verifyToken<{ sub: string }>(tokens.body.accessToken).sub).toBe(PLAYER.id);
    const refresh = verifyToken<{ sub: string; tokenId: string }>(tokens.body.refreshToken);
    expect(refreshTokens.has(`${PLAYER.id}:${refresh.tokenId}`)).toBe(true);

    // 6. Une approbation ne se recupere qu'une fois : le second sondage trouve le code consomme.
    expect(devices.size).toBe(0);
    const replay = await post("/device/token", { device_code: created.device_code });
    expect(replay).toEqual({ status: 400, body: { error: "expired_token" } });
  });

  it("un code deja approuve ne peut ni etre reapprouve, ni refuse, ni consulte", async () => {
    const created = await authorize();
    await post("/device/approve", { user_code: created.user_code }, webToken());

    expect(await post("/device/approve", { user_code: created.user_code }, webToken())).toEqual({
      status: 409,
      body: { error: "already_resolved" },
    });
    expect(await post("/device/deny", { user_code: created.user_code }, webToken())).toEqual({
      status: 404,
      body: { error: "already_resolved" },
    });
    expect(await post("/device/lookup", { user_code: created.user_code }, webToken())).toEqual({
      status: 409,
      body: { error: "already_resolved" },
    });
    // Une seule session d'appareil a ete creee.
    expect(refreshTokens.size).toBe(1);
  });

  it("refus : le jeu recoit access_denied et aucun jeton n'est emis", async () => {
    const created = await authorize();

    expect(await post("/device/deny", { user_code: created.user_code }, webToken())).toEqual({
      status: 200,
      body: { status: "denied" },
    });
    expect(await post("/device/token", { device_code: created.device_code })).toEqual({
      status: 400,
      body: { error: "access_denied" },
    });
    // Un code refuse ne s'approuve plus.
    expect((await post("/device/approve", { user_code: created.user_code }, webToken())).status).toBe(409);
    expect(refreshTokens.size).toBe(0);
  });

  it("expiration : passe le delai, le jeu recoit expired_token et le site ne trouve plus le code", async () => {
    const created = await authorize();
    expire(created.device_code);

    expect(await post("/device/token", { device_code: created.device_code })).toEqual({
      status: 400,
      body: { error: "expired_token" },
    });
    expect(await post("/device/lookup", { user_code: created.user_code }, webToken())).toEqual({
      status: 404,
      body: { error: "expired_token" },
    });
    expect(await post("/device/approve", { user_code: created.user_code }, webToken())).toEqual({
      status: 404,
      body: { error: "expired_token" },
    });
    expect(await post("/device/deny", { user_code: created.user_code }, webToken())).toEqual({
      status: 404,
      body: { error: "not_found" },
    });
    expect(refreshTokens.size).toBe(0);
  });

  it("la purge ne supprime que les codes expires", async () => {
    const stale = await authorize();
    const fresh = await authorize();
    expire(stale.device_code);

    await purgeExpiredDevices();

    expect(devices.has(stale.device_code)).toBe(false);
    expect(devices.has(fresh.device_code)).toBe(true);
    expect((await post("/device/token", { device_code: fresh.device_code })).body.error).toBe("authorization_pending");
  });

  it("les routes du site exigent une session valide", async () => {
    const created = await authorize();

    for (const path of ["/device/lookup", "/device/approve", "/device/deny"]) {
      expect(await post(path, { user_code: created.user_code })).toEqual({
        status: 401,
        body: { error: expect.any(String) },
      });
      expect((await post(path, { user_code: created.user_code }, "pas-un-jwt")).status).toBe(401);
    }
    // Rien n'a ete resolu par ces appels refuses.
    expect(await post("/device/token", { device_code: created.device_code })).toEqual({
      status: 400,
      body: { error: "authorization_pending" },
    });
  });

  it("un compte suspendu ou supprime ne peut pas approuver", async () => {
    const created = await authorize();
    users.get(PLAYER.id)!.status = "banned";

    expect(await post("/device/approve", { user_code: created.user_code }, webToken())).toEqual({
      status: 401,
      body: { error: "user_not_found" },
    });
    expect(refreshTokens.size).toBe(0);
    expect((await post("/device/token", { device_code: created.device_code })).body.error).toBe("authorization_pending");
  });

  it("requetes mal formees : 400 invalid_request", async () => {
    expect(await post("/device/token", {})).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await post("/device/token", { device_code: 42 })).toEqual({ status: 400, body: { error: "invalid_request" } });
    for (const path of ["/device/lookup", "/device/approve", "/device/deny"]) {
      expect(await post(path, {}, webToken())).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
  });

  it("l'adresse de verification pointe vers le site public, pas vers api-auth", async () => {
    const res = await post("/device/authorize", {}, undefined, {
      "X-Forwarded-Proto": "https",
      "X-Forwarded-Host": "api-auth.nidalheim.com",
    });
    expect(res.body.verification_uri).toBe("https://www.nidalheim.com/device");
    expect(res.body.verification_uri_complete).toBe(
      `https://www.nidalheim.com/device?code=${encodeURIComponent(res.body.user_code)}`,
    );

    process.env.DEVICE_VERIFICATION_BASE_URL = "https://www-staging.nidalheim.com/";
    try {
      const staging = await post("/device/authorize", {});
      expect(staging.body.verification_uri).toBe("https://www-staging.nidalheim.com/device");
    } finally {
      delete process.env.DEVICE_VERIFICATION_BASE_URL;
    }
  });

  it("un enregistrement approuve mais incomplet n'est pas livre au jeu", async () => {
    const created = await authorize();
    const row = devices.get(created.device_code)!;
    row.data = JSON.stringify({ ...JSON.parse(row.data), status: "approved" });

    expect(await post("/device/token", { device_code: created.device_code })).toEqual({
      status: 500,
      body: { error: "malformed_record" },
    });
  });
});
