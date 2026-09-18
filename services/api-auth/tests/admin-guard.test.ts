import { jest } from "@jest/globals";
import type { Server } from "node:http";
import { signAccessToken } from "../src/services/jwt.js";

// Postgres est remplace : ce test porte sur la garde des routes /admin,
// pas sur les requetes qu'elles executent une fois la garde franchie.
type QueryResult = { rows: unknown[]; rowCount: number };
const query = jest.fn<(text: string, values?: unknown[]) => Promise<QueryResult>>();

jest.unstable_mockModule("../src/services/db.js", () => ({
  default: { query, connect: jest.fn() },
}));

const ADMIN_ID = "3f1b8c2a-91d4-4e7b-8a15-2c9d4e6f7a80";
const TARGET_ID = "a2c4e6f8-1234-4abc-9def-0123456789ab";

/** Ce que le middleware lit en base pour l'acteur du jeton. */
function actorRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ADMIN_ID,
    username: "eirik",
    role: "admin",
    status: "active",
    deleted_at: null,
    ...overrides,
  };
}

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const express = (await import("express")).default;
  const { default: adminRoute } = await import("../src/routes/admin.js");

  const app = express();
  app.use(express.json());
  app.use(adminRoute);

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
  query.mockReset();
  query.mockResolvedValue({ rows: [{}], rowCount: 1 });
});

/** Toutes les routes montees sous /admin, lectures comme ecritures. */
const ROUTES: Array<{ method: string; path: string; body?: unknown }> = [
  { method: "GET", path: "/admin/stats" },
  { method: "GET", path: "/admin/users" },
  { method: "GET", path: `/admin/users/${TARGET_ID}` },
  { method: "GET", path: "/admin/npcs" },
  { method: "GET", path: "/admin/audit" },
  { method: "PATCH", path: `/admin/users/${TARGET_ID}/role`, body: { role: "admin" } },
  { method: "PATCH", path: `/admin/users/${TARGET_ID}/status`, body: { status: "banned" } },
  { method: "POST", path: `/admin/users/${TARGET_ID}/sessions/revoke` },
  { method: "POST", path: `/admin/users/${TARGET_ID}/password-reset` },
  { method: "DELETE", path: `/admin/users/${TARGET_ID}` },
];

function call(route: (typeof ROUTES)[number], token?: string) {
  return fetch(`${baseUrl}${route.path}`, {
    method: route.method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: route.body ? JSON.stringify(route.body) : undefined,
  });
}

describe("garde des routes /admin", () => {
  it.each(ROUTES)("$method $path refuse une requete sans jeton", async (route) => {
    const res = await call(route);
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it.each(ROUTES)("$method $path refuse un jeton invalide", async (route) => {
    const res = await call(route, "pas.un.jwt");
    expect(res.status).toBe(401);
  });

  it.each(ROUTES)("$method $path refuse un compte non admin", async (route) => {
    query.mockResolvedValue({ rows: [actorRow({ role: "player" })], rowCount: 1 });

    const token = signAccessToken({ id: ADMIN_ID, username: "eirik", role: "player" });
    const res = await call(route, token);

    expect(res.status).toBe(403);
  });

  it("refuse un admin banni, meme si son jeton le dit admin", async () => {
    query.mockResolvedValue({ rows: [actorRow({ status: "banned" })], rowCount: 1 });

    // Le jeton porte bien role=admin : seule la relecture en base doit trancher.
    const token = signAccessToken({ id: ADMIN_ID, username: "eirik", role: "admin" });
    const res = await call(ROUTES[0], token);

    expect(res.status).toBe(403);
  });

  it("refuse un admin supprime", async () => {
    query.mockResolvedValue({
      rows: [actorRow({ deleted_at: new Date() })],
      rowCount: 1,
    });

    const token = signAccessToken({ id: ADMIN_ID, username: "eirik", role: "admin" });
    const res = await call(ROUTES[0], token);

    expect(res.status).toBe(403);
  });

  it("refuse un jeton dont le compte n'existe plus", async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 });

    const token = signAccessToken({ id: ADMIN_ID, username: "eirik", role: "admin" });
    const res = await call(ROUTES[0], token);

    expect(res.status).toBe(403);
  });

  it("laisse passer un admin actif", async () => {
    query.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id = $1")) {
        return { rows: [actorRow()], rowCount: 1 };
      }
      return { rows: [{}], rowCount: 1 };
    });

    const token = signAccessToken({ id: ADMIN_ID, username: "eirik", role: "admin" });
    const res = await call(ROUTES[0], token);

    expect(res.status).toBe(200);
  });
});

describe("garde-fous de moderation", () => {
  const token = () => signAccessToken({ id: ADMIN_ID, username: "eirik", role: "admin" });

  beforeEach(() => {
    query.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id = $1")) {
        return { rows: [actorRow()], rowCount: 1 };
      }
      return { rows: [{}], rowCount: 1 };
    });
  });

  it("refuse de changer son propre role", async () => {
    const res = await fetch(`${baseUrl}/admin/users/${ADMIN_ID}/role`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ role: "player" }),
    });

    expect(res.status).toBe(409);
  });

  it("refuse de se sanctionner soi-meme", async () => {
    const res = await fetch(`${baseUrl}/admin/users/${ADMIN_ID}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ status: "banned", reason: "test" }),
    });

    expect(res.status).toBe(409);
  });

  it("refuse de supprimer son propre compte", async () => {
    const res = await fetch(`${baseUrl}/admin/users/${ADMIN_ID}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token()}` },
    });

    expect(res.status).toBe(409);
  });

  it("refuse de retirer le dernier admin actif", async () => {
    query.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id = $1")) {
        return { rows: [actorRow()], rowCount: 1 };
      }
      // isLastAdmin : plus aucun autre admin actif.
      if (text.includes("role = 'admin'")) {
        return { rows: [{ count: "0" }], rowCount: 1 };
      }
      return { rows: [{}], rowCount: 1 };
    });

    const res = await fetch(`${baseUrl}/admin/users/${TARGET_ID}/role`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ role: "player" }),
    });

    expect(res.status).toBe(409);
  });

  it("rejette un statut inconnu", async () => {
    const res = await fetch(`${baseUrl}/admin/users/${TARGET_ID}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ status: "shadowbanned" }),
    });

    expect(res.status).toBe(400);
  });

  it("rejette un identifiant qui n'est pas un UUID", async () => {
    const res = await fetch(`${baseUrl}/admin/users/not-a-uuid`, {
      headers: { Authorization: `Bearer ${token()}` },
    });

    expect(res.status).toBe(400);
  });
});
