import { jest } from "@jest/globals";
import type { Server } from "node:http";
import { signAccessToken } from "../src/services/jwt.js";

/**
 * Pas d'authentificateur virtuel ici : signer une assertion WebAuthn valide
 * demanderait un navigateur. Ce qui se teste sans lui — et qui porte le risque —
 * ce sont les gardes : jeton exige, challenge a usage unique, challenge lie au
 * bon compte, cadence limitee.
 */
type QueryResult = { rows: unknown[]; rowCount: number };

const USER_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER_USER_ID = "1f3a5c7e-9b2d-4e6f-8a01-234567890abc";
const CHALLENGE_ID = "b5f8c3d1-2e4a-4c6b-8d9e-0f1a2b3c4d5e";

const handlers: Array<{ match: RegExp; respond: (values: unknown[]) => QueryResult }> = [];

const query = jest.fn<(text: string, values?: unknown[]) => Promise<QueryResult>>(
  async (text: string, values: unknown[] = []) => {
    for (const handler of handlers) {
      if (handler.match.test(text)) return handler.respond(values);
    }
    return { rows: [], rowCount: 0 };
  },
);

jest.unstable_mockModule("../src/services/db.js", () => ({
  default: { query, connect: jest.fn() },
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

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    username: "eirik",
    email: "eirik@nidalheim.com",
    role: "player",
    status: "active",
    suspended_until: null,
    deleted_at: null,
    ...overrides,
  };
}

/** Réponse d'enrôlement bien formée — elle n'a pas à être signée : elle doit être refusée avant. */
const FAKE_REGISTRATION = {
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key",
  clientExtensionResults: {},
  response: { clientDataJSON: "e30", attestationObject: "e30" },
};

const FAKE_ASSERTION = {
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key",
  clientExtensionResults: {},
  response: { clientDataJSON: "e30", authenticatorData: "e30", signature: "e30" },
};

beforeAll(async () => {
  const express = (await import("express")).default;
  const { default: webauthnRoute } = await import("../src/routes/webauthn.js");
  ({ resetRateLimits } = await import("../src/middleware/rateLimit.js"));

  const app = express();
  app.use(express.json());
  app.use(webauthnRoute);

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

function call(method: string, path: string, body?: unknown, token?: string) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function token() {
  return signAccessToken({ id: USER_ID, username: "eirik", role: "player" });
}

describe("garde des routes authentifiees", () => {
  const ROUTES: Array<{ method: string; path: string; body?: unknown }> = [
    { method: "POST", path: "/webauthn/register/options", body: {} },
    { method: "POST", path: "/webauthn/register/verify", body: { challengeId: CHALLENGE_ID, response: {} } },
    { method: "GET", path: "/webauthn/credentials" },
    { method: "PATCH", path: `/webauthn/credentials/${CHALLENGE_ID}`, body: { name: "Telephone" } },
    { method: "DELETE", path: `/webauthn/credentials/${CHALLENGE_ID}` },
  ];

  it.each(ROUTES)("$method $path refuse une requete sans jeton", async (route) => {
    expect((await call(route.method, route.path, route.body)).status).toBe(401);
  });

  it.each(ROUTES)("$method $path refuse un jeton invalide", async (route) => {
    expect((await call(route.method, route.path, route.body, "pas.un.jwt")).status).toBe(401);
  });

  it("refuse un compte banni", async () => {
    on(/FROM users/, () => ok([userRow({ status: "banned" })]));
    expect((await call("GET", "/webauthn/credentials", undefined, token())).status).toBe(403);
  });
});

describe("options d'enrolement", () => {
  it("rend des options completes et enregistre le challenge", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/FROM webauthn_credentials/, () => ok([]));
    on(/INSERT INTO webauthn_challenges/, () => ok([{ id: CHALLENGE_ID }]));

    const res = await call("POST", "/webauthn/register/options", {}, token());
    const body = (await res.json()) as { options: Record<string, unknown>; challengeId: string };

    expect(res.status).toBe(200);
    expect(body.challengeId).toBe(CHALLENGE_ID);
    expect(typeof body.options.challenge).toBe("string");
    // Verification de l'utilisateur et cle residente : c'est ce qui fait de la
    // passkey une preuve a deux facteurs a elle seule.
    expect(body.options.authenticatorSelection).toEqual({
      residentKey: "required",
      userVerification: "required",
      requireResidentKey: true,
    });

    // Le challenge stocke est bien celui envoye au navigateur.
    const insert = query.mock.calls.find(([text]) => /INSERT INTO webauthn_challenges/.test(text));
    expect(insert?.[1]?.[0]).toBe(body.options.challenge);
    expect(insert?.[1]?.[1]).toBe(USER_ID);
  });

  it("exclut les passkeys deja enrolees", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/FROM webauthn_credentials/, () =>
      ok([{ credential_id: "ZGVqYS1lbnJvbGVl", transports: ["internal"] }]),
    );
    on(/INSERT INTO webauthn_challenges/, () => ok([{ id: CHALLENGE_ID }]));

    const res = await call("POST", "/webauthn/register/options", {}, token());
    const body = (await res.json()) as { options: { excludeCredentials: Array<{ id: string }> } };

    expect(body.options.excludeCredentials).toEqual([
      { id: "ZGVqYS1lbnJvbGVl", transports: ["internal"], type: "public-key" },
    ]);
  });
});

describe("verification d'enrolement", () => {
  it("exige challengeId et response", async () => {
    on(/FROM users/, () => ok([userRow()]));
    expect((await call("POST", "/webauthn/register/verify", { response: {} }, token())).status).toBe(400);
    expect((await call("POST", "/webauthn/register/verify", { challengeId: CHALLENGE_ID }, token())).status).toBe(400);
  });

  it("refuse un challenge inconnu ou deja consomme", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/DELETE FROM webauthn_challenges/, () => ok([]));

    const res = await call(
      "POST",
      "/webauthn/register/verify",
      { challengeId: CHALLENGE_ID, response: FAKE_REGISTRATION },
      token(),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/expired or unknown/);
  });

  it("refuse un challenge emis pour un autre compte", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/DELETE FROM webauthn_challenges/, () =>
      ok([{ challenge: "dW4tY2hhbGxlbmdl", user_id: OTHER_USER_ID }]),
    );

    const res = await call(
      "POST",
      "/webauthn/register/verify",
      { challengeId: CHALLENGE_ID, response: FAKE_REGISTRATION },
      token(),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/does not belong/);
    // Rien n'a ete enregistre.
    expect(query.mock.calls.some(([text]) => /INSERT INTO webauthn_credentials/.test(text))).toBe(false);
  });

  it("refuse un identifiant de challenge qui n'est pas un UUID", async () => {
    on(/FROM users/, () => ok([userRow()]));

    const res = await call(
      "POST",
      "/webauthn/register/verify",
      { challengeId: "pas-un-uuid", response: FAKE_REGISTRATION },
      token(),
    );

    expect(res.status).toBe(400);
    // Le garde tombe avant toute requete de suppression.
    expect(query.mock.calls.some(([text]) => /DELETE FROM webauthn_challenges/.test(text))).toBe(false);
  });
});

describe("connexion par passkey", () => {
  it("rend des options sans jeton ni identifiant de compte", async () => {
    on(/INSERT INTO webauthn_challenges/, () => ok([{ id: CHALLENGE_ID }]));

    const res = await call("POST", "/webauthn/login/options", {});
    const body = (await res.json()) as { options: Record<string, unknown>; challengeId: string };

    expect(res.status).toBe(200);
    expect(body.challengeId).toBe(CHALLENGE_ID);
    expect(body.options.userVerification).toBe("required");
    // Aucune liste de credentials : sinon la route dirait qui possede une passkey.
    expect(body.options.allowCredentials).toBeUndefined();

    const insert = query.mock.calls.find(([text]) => /INSERT INTO webauthn_challenges/.test(text));
    expect(insert?.[1]?.[1]).toBeNull();
  });

  it("refuse une assertion dont le challenge n'existe plus", async () => {
    on(/DELETE FROM webauthn_challenges/, () => ok([]));

    const res = await call("POST", "/webauthn/login/verify", {
      challengeId: CHALLENGE_ID,
      response: FAKE_ASSERTION,
    });

    expect(res.status).toBe(401);
  });

  it("refuse une passkey inconnue", async () => {
    on(/DELETE FROM webauthn_challenges/, () => ok([{ challenge: "dW4tY2hhbGxlbmdl", user_id: null }]));
    on(/FROM webauthn_credentials/, () => ok([]));

    const res = await call("POST", "/webauthn/login/verify", {
      challengeId: CHALLENGE_ID,
      response: FAKE_ASSERTION,
    });

    expect(res.status).toBe(401);
  });

  it("ne dit pas pourquoi elle refuse", async () => {
    on(/DELETE FROM webauthn_challenges/, () => ok([]));

    const res = await call("POST", "/webauthn/login/verify", {
      challengeId: CHALLENGE_ID,
      response: FAKE_ASSERTION,
    });

    // Message uniforme : la cause exacte reste dans les logs du service.
    expect((await res.json()).error).toBe("Passkey authentication failed");
  });

  it("finit par limiter la cadence", async () => {
    on(/DELETE FROM webauthn_challenges/, () => ok([]));

    let lastStatus = 0;
    for (let i = 0; i < 45; i++) {
      lastStatus = (
        await call("POST", "/webauthn/login/verify", { challengeId: CHALLENGE_ID, response: FAKE_ASSERTION })
      ).status;
    }

    expect(lastStatus).toBe(429);
  });
});

describe("gestion des passkeys", () => {
  it("refuse un identifiant qui n'est pas un UUID", async () => {
    on(/FROM users/, () => ok([userRow()]));
    expect((await call("DELETE", "/webauthn/credentials/not-a-uuid", undefined, token())).status).toBe(400);
  });

  it("ne supprime que ses propres passkeys", async () => {
    on(/FROM users/, () => ok([userRow()]));
    on(/DELETE FROM webauthn_credentials/, () => ({ rows: [], rowCount: 0 }));

    const res = await call("DELETE", `/webauthn/credentials/${CHALLENGE_ID}`, undefined, token());

    expect(res.status).toBe(404);
    // La suppression est bornee par user_id : pas de fuite entre comptes.
    const del = query.mock.calls.find(([text]) => /DELETE FROM webauthn_credentials/.test(text));
    expect(del?.[1]).toEqual([CHALLENGE_ID, USER_ID]);
  });

  it("exige un nom pour renommer", async () => {
    on(/FROM users/, () => ok([userRow()]));
    expect((await call("PATCH", `/webauthn/credentials/${CHALLENGE_ID}`, { name: "  " }, token())).status).toBe(400);
  });
});
