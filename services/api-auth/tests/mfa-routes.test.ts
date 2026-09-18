import { jest } from "@jest/globals";
import type { Server } from "node:http";
import { signAccessToken } from "../src/services/jwt.js";
import { base32Encode, codeAt } from "../src/services/totp.js";
import { seal } from "../src/services/secretBox.js";

/**
 * Postgres est remplace par un aiguillage sur le texte des requetes : ce qui est
 * teste ici, c'est l'enchainement des routes /mfa, pas le SQL qu'elles executent.
 */
type QueryResult = { rows: unknown[]; rowCount: number };

const USER_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
// Le seed des vecteurs de la RFC 6238, reconstruit depuis sa chaine ASCII
// plutot qu'ecrit en base32 : ecrit en dur, il ressemble a un secret.
const SECRET = base32Encode(Buffer.from("12345678901234567890", "utf8"));

const handlers: Array<{ match: RegExp; respond: (values: unknown[]) => QueryResult }> = [];

const query = jest.fn<(text: string, values?: unknown[]) => Promise<QueryResult>>(
  async (text: string, values: unknown[] = []) => {
    for (const handler of handlers) {
      if (handler.match.test(text)) return handler.respond(values);
    }
    return { rows: [], rowCount: 0 };
  },
);

const client = { query: jest.fn<() => Promise<QueryResult>>(async () => ({ rows: [], rowCount: 0 })), release: jest.fn() };

jest.unstable_mockModule("../src/services/db.js", () => ({
  default: { query, connect: jest.fn(async () => client) },
}));

let server: Server;
let baseUrl: string;
let resetRateLimits: () => void;

function on(match: RegExp, respond: (values: unknown[]) => QueryResult) {
  handlers.push({ match, respond });
}

function ok(rows: unknown[] = []): QueryResult {
  return { rows, rowCount: rows.length };
}

/** Ligne `users` telle que la relit `getUserById`. */
function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    username: "eirik",
    email: "eirik@nidalheim.com",
    role: "player",
    status: "active",
    suspended_until: null,
    deleted_at: null,
    password_hash: "$2b$12$notarealhash",
    ...overrides,
  };
}

/** Ligne `user_mfa` d'un compte dont le TOTP est confirme. */
function mfaRow(overrides: Record<string, unknown> = {}) {
  return {
    user_id: USER_ID,
    totp_secret: seal(SECRET),
    totp_confirmed_at: new Date("2026-01-01T00:00:00Z"),
    last_totp_counter: null,
    ...overrides,
  };
}

beforeAll(async () => {
  const express = (await import("express")).default;
  const { default: mfaRoute } = await import("../src/routes/mfa.js");
  ({ resetRateLimits } = await import("../src/middleware/rateLimit.js"));

  const app = express();
  app.use(express.json());
  app.use(mfaRoute);

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  handlers.length = 0;
  query.mockClear();
  resetRateLimits();
});

function post(path: string, body: unknown, token?: string) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function token() {
  return signAccessToken({ id: USER_ID, username: "eirik", role: "player" });
}

describe("POST /mfa/verify — deuxieme temps de la connexion", () => {
  it("echange un code TOTP valide contre une vraie session", async () => {
    on(/FROM mfa_challenges/, () => ok([{ user_id: USER_ID, attempts: 0 }]));
    on(/FROM user_mfa/, () => ok([mfaRow()]));
    on(/FROM users/, () => ok([userRow()]));

    const res = await post("/mfa/verify", { mfaToken: "un-jeton", code: codeAt(SECRET) });
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body.method).toBe("totp");
    expect(typeof body.accessToken).toBe("string");
    expect(typeof body.refreshToken).toBe("string");

    // Le jeton intermediaire est detruit, pas seulement marque.
    const deletes = query.mock.calls.filter(([text]) => /DELETE FROM mfa_challenges/.test(text));
    expect(deletes).toHaveLength(1);
  });

  it("accepte un code de secours et le consomme", async () => {
    const { createHash } = await import("node:crypto");
    const backupCode = "ABCDE-FGHJK";
    const hash = createHash("sha256").update("ABCDEFGHJK", "utf8").digest("hex");

    on(/FROM mfa_challenges/, () => ok([{ user_id: USER_ID, attempts: 0 }]));
    on(/FROM user_mfa/, () => ok([mfaRow()]));
    on(/FROM mfa_backup_codes/, () => ok([{ id: "code-1", code_hash: hash }]));
    on(/UPDATE mfa_backup_codes/, () => ({ rows: [], rowCount: 1 }));
    on(/FROM users/, () => ok([userRow()]));

    const res = await post("/mfa/verify", { mfaToken: "un-jeton", code: backupCode });
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(body.method).toBe("backup_code");
    expect(query.mock.calls.some(([text]) => /UPDATE mfa_backup_codes SET used_at/.test(text))).toBe(true);
  });

  it("refuse un jeton inconnu ou perime", async () => {
    on(/FROM mfa_challenges/, () => ok([]));

    const res = await post("/mfa/verify", { mfaToken: "inconnu", code: "123456" });

    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Invalid or expired MFA token");
  });

  it("decompte les essais sur un code faux", async () => {
    on(/FROM mfa_challenges/, () => ok([{ user_id: USER_ID, attempts: 0 }]));
    on(/FROM user_mfa/, () => ok([mfaRow()]));
    on(/FROM mfa_backup_codes/, () => ok([]));
    on(/UPDATE mfa_challenges SET attempts/, () => ok([{ attempts: 1 }]));

    const res = await post("/mfa/verify", { mfaToken: "un-jeton", code: "000000" });
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(401);
    expect(body.attemptsLeft).toBe(4);
    expect(body.maxAttempts).toBe(5);
  });

  it("detruit le challenge au cinquieme echec", async () => {
    on(/FROM mfa_challenges/, () => ok([{ user_id: USER_ID, attempts: 4 }]));
    on(/FROM user_mfa/, () => ok([mfaRow()]));
    on(/FROM mfa_backup_codes/, () => ok([]));
    on(/UPDATE mfa_challenges SET attempts/, () => ok([{ attempts: 5 }]));

    const res = await post("/mfa/verify", { mfaToken: "un-jeton", code: "000000" });

    expect((await res.json()).attemptsLeft).toBe(0);
    expect(query.mock.calls.some(([text]) => /DELETE FROM mfa_challenges/.test(text))).toBe(true);
  });

  it("refuse le rejeu d'un code deja consomme", async () => {
    const now = codeAt(SECRET);
    const currentCounter = Math.floor(Date.now() / 1000 / 30);

    on(/FROM mfa_challenges/, () => ok([{ user_id: USER_ID, attempts: 0 }]));
    on(/FROM user_mfa/, () => ok([mfaRow({ last_totp_counter: currentCounter })]));
    on(/FROM mfa_backup_codes/, () => ok([]));
    on(/UPDATE mfa_challenges SET attempts/, () => ok([{ attempts: 1 }]));

    const res = await post("/mfa/verify", { mfaToken: "un-jeton", code: now });

    expect(res.status).toBe(401);
  });

  it("refuse une sanction tombee entre les deux temps", async () => {
    on(/FROM mfa_challenges/, () => ok([{ user_id: USER_ID, attempts: 0 }]));
    on(/FROM user_mfa/, () => ok([mfaRow()]));
    on(/FROM users/, () => ok([userRow({ status: "banned" })]));

    const res = await post("/mfa/verify", { mfaToken: "un-jeton", code: codeAt(SECRET) });

    expect(res.status).toBe(403);
  });

  it("exige les deux champs", async () => {
    expect((await post("/mfa/verify", { code: "123456" }, undefined)).status).toBe(400);
    expect((await post("/mfa/verify", { mfaToken: "x" }, undefined)).status).toBe(400);
  });

  it("finit par limiter la cadence", async () => {
    on(/FROM mfa_challenges/, () => ok([]));

    let lastStatus = 0;
    for (let i = 0; i < 25; i++) {
      lastStatus = (await post("/mfa/verify", { mfaToken: "x", code: "123456" })).status;
    }

    expect(lastStatus).toBe(429);
  });
});

describe("garde des routes de reglage", () => {
  const ROUTES: Array<{ method: string; path: string; body?: unknown }> = [
    { method: "GET", path: "/mfa/status" },
    { method: "POST", path: "/mfa/totp/setup" },
    { method: "POST", path: "/mfa/totp/activate", body: { code: "123456" } },
    { method: "POST", path: "/mfa/totp/disable", body: { password: "hunter2" } },
    { method: "POST", path: "/mfa/backup-codes", body: { password: "hunter2" } },
  ];

  it.each(ROUTES)("$method $path refuse une requete sans jeton", async (route) => {
    const res = await fetch(`${baseUrl}${route.path}`, {
      method: route.method,
      headers: { "Content-Type": "application/json" },
      body: route.body ? JSON.stringify(route.body) : undefined,
    });

    expect(res.status).toBe(401);
  });

  it.each(ROUTES)("$method $path refuse un jeton invalide", async (route) => {
    const res = await fetch(`${baseUrl}${route.path}`, {
      method: route.method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer pas.un.jwt" },
      body: route.body ? JSON.stringify(route.body) : undefined,
    });

    expect(res.status).toBe(401);
  });

  it("refuse un compte banni, meme avec un jeton valide", async () => {
    on(/FROM users/, () => ok([userRow({ status: "banned" })]));

    const res = await fetch(`${baseUrl}/mfa/status`, {
      headers: { Authorization: `Bearer ${token()}` },
    });

    expect(res.status).toBe(403);
  });
});

describe("desactivation du TOTP", () => {
  it("exige le mot de passe", async () => {
    on(/FROM users/, () => ok([userRow()]));

    const res = await post("/mfa/totp/disable", {}, token());

    expect(res.status).toBe(400);
  });

  it("refuse un mauvais mot de passe", async () => {
    on(/FROM users WHERE id = \$1 AND deleted_at IS NULL/, () => ok([userRow()]));
    on(/FROM users/, () => ok([userRow()]));

    const res = await post("/mfa/totp/disable", { password: "mauvais" }, token());

    expect(res.status).toBe(401);
    // Rien n'a ete supprime.
    expect(client.query.mock.calls.length).toBe(0);
  });
});

describe("enrolement TOTP", () => {
  it("rend un secret et son QR code sans rien activer", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/FROM user_mfa/, () => ok([]));
    on(/INSERT INTO user_mfa/, () => ok([]));

    const res = await post("/mfa/totp/setup", {}, token());
    const body = (await res.json()) as Record<string, string>;

    expect(res.status).toBe(200);
    expect(body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(body.otpauthUri.startsWith("otpauth://totp/")).toBe(true);
    expect(body.qrCodeDataUrl.startsWith("data:image/png;base64,")).toBe(true);

    // Le secret part chiffre en base, jamais en clair.
    const insert = query.mock.calls.find(([text]) => /INSERT INTO user_mfa/.test(text));
    expect(String(insert?.[1]?.[1]).startsWith("v1.")).toBe(true);
    expect(String(insert?.[1]?.[1])).not.toContain(body.secret);
  });

  it("refuse d'ecraser un TOTP deja actif", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/FROM user_mfa/, () => ok([mfaRow()]));

    const res = await post("/mfa/totp/setup", {}, token());

    expect(res.status).toBe(409);
  });

  it("refuse d'activer avec un code faux", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/FROM user_mfa/, () => ok([mfaRow({ totp_confirmed_at: null })]));

    const res = await post("/mfa/totp/activate", { code: "000000" }, token());

    expect(res.status).toBe(401);
  });

  it("active avec un code juste et rend dix codes de secours", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/FROM user_mfa/, () => ok([mfaRow({ totp_confirmed_at: null })]));
    on(/UPDATE user_mfa/, () => ok([]));

    const res = await post("/mfa/totp/activate", { code: codeAt(SECRET) }, token());
    const body = (await res.json()) as { enabled: boolean; backupCodes: string[] };

    expect(res.status).toBe(200);
    expect(body.enabled).toBe(true);
    expect(body.backupCodes).toHaveLength(10);
    expect(new Set(body.backupCodes).size).toBe(10);
    for (const code of body.backupCodes) {
      expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    }
  });
});
