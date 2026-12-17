import { jest } from "@jest/globals";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";

/**
 * Parcours d'authentification complet : inscription, connexion, rotation du refresh token,
 * rejeu refuse, deconnexion. C'est le chemin que le client UE5 et le site empruntent a chaque
 * session : s'il casse, plus personne ne joue.
 *
 * Seul Postgres est remplace, et par un faux A ETAT (les lignes ecrites par un appel sont relues par
 * le suivant), pas par des reponses figees : bcrypt, la signature des JWT, la rotation et la limitation
 * de debit tournent pour de vrai. Ce qui n'est pas teste ici : le SQL lui-meme.
 */

// Aucune valeur ressemblant a un secret dans le depot : gitleaks scanne l'historique.
process.env.JWT_SECRET ??= randomBytes(32).toString("base64");

type QueryResult = { rows: unknown[]; rowCount: number };
type UserRow = {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  role: string;
  status: string;
  suspended_until: Date | null;
  deleted_at: Date | null;
};

const users = new Map<string, UserRow>();
const refreshTokens = new Set<string>();
const ok = (rows: unknown[] = []): QueryResult => ({ rows, rowCount: rows.length });

const find = (predicate: (u: UserRow) => boolean) => [...users.values()].filter(predicate);

/** Aiguillage sur le texte de la requete, sur le modele des tests de routes existants. */
async function fakeQuery(text: string, values: unknown[] = []): Promise<QueryResult> {
  const sql = text.replace(/\s+/g, " ").trim();

  if (/^SELECT id FROM users WHERE username = \$1 OR email = \$2/.test(sql)) {
    return ok(find((u) => u.username === values[0] || u.email === values[1]).map((u) => ({ id: u.id })));
  }
  if (/^INSERT INTO users/.test(sql)) {
    const [id, username, email, password_hash] = values as string[];
    users.set(id, {
      id, username, email, password_hash,
      role: "player", status: "active", suspended_until: null, deleted_at: null,
    });
    return ok();
  }
  if (/^INSERT INTO player_profiles/.test(sql)) return ok();
  if (/FROM users WHERE username = \$1 OR email = \$1/.test(sql)) {
    return ok(find((u) => u.username === values[0] || u.email === values[0]));
  }
  if (/^UPDATE users SET last_login_at/.test(sql)) return ok();
  if (/^SELECT \(SELECT COUNT/.test(sql)) return ok([{ totp: "0", backup: "0", passkeys: "0" }]);
  if (/FROM users WHERE id = \$1$/.test(sql)) return ok(find((u) => u.id === values[0]));

  if (/^INSERT INTO refresh_tokens/.test(sql)) {
    refreshTokens.add(`${values[0]}:${values[1]}`);
    return ok();
  }
  if (/^SELECT 1 FROM refresh_tokens/.test(sql)) {
    return refreshTokens.has(`${values[0]}:${values[1]}`) ? ok([{ "?column?": 1 }]) : ok();
  }
  if (/^DELETE FROM refresh_tokens WHERE user_id = \$1 AND token_id = \$2/.test(sql)) {
    refreshTokens.delete(`${values[0]}:${values[1]}`);
    return ok();
  }

  throw new Error(`fake db: requete non prevue par ce test : ${sql}`);
}

jest.unstable_mockModule("../src/services/db.js", () => ({
  default: { query: jest.fn(fakeQuery), connect: jest.fn() },
}));

let server: Server;
let baseUrl: string;
let resetRateLimits: () => void;
let verifyToken: typeof import("../src/services/jwt.js").verifyToken;

beforeAll(async () => {
  const express = (await import("express")).default;
  const { default: registerRoute } = await import("../src/routes/register.js");
  const { default: loginRoute } = await import("../src/routes/login.js");
  const { default: refreshRoute } = await import("../src/routes/refresh.js");
  const { default: logoutRoute } = await import("../src/routes/logout.js");
  ({ resetRateLimits } = await import("../src/middleware/rateLimit.js"));
  ({ verifyToken } = await import("../src/services/jwt.js"));

  const app = express();
  app.use(express.json());
  app.use(registerRoute, loginRoute, refreshRoute, logoutRoute);

  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  users.clear();
  refreshTokens.clear();
  resetRateLimits();
});

// bcrypt a 12 tours : quelques centaines de millisecondes par hachage ou verification.
jest.setTimeout(20_000);

async function post(path: string, body: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const CREDENTIALS = { username: "eirik", email: "eirik@example.com", password: "a-long-enough-password" };

describe("parcours d'authentification complet", () => {
  it("inscription, connexion, rotation du refresh, rejeu refuse, deconnexion", async () => {
    // 1. Inscription : le joueur recoit deja un couple de jetons.
    const registered = await post("/register", CREDENTIALS);
    expect(registered.status).toBe(201);
    expect(typeof registered.body.accessToken).toBe("string");
    expect(users.size).toBe(1);
    // Le mot de passe n'est jamais stocke en clair.
    expect([...users.values()][0].password_hash).not.toContain(CREDENTIALS.password);

    // 2. Connexion par nom d'utilisateur : la reponse porte le compte et un nouveau couple.
    const login = await post("/login", { username: CREDENTIALS.username, password: CREDENTIALS.password });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ username: "eirik", email: "eirik@example.com", role: "player" });
    const access = verifyToken<{ sub: string; username: string }>(login.body.accessToken);
    expect(access.username).toBe("eirik");

    // 3. Rafraichissement : de nouveaux jetons, et l'ancien refresh est detruit (rotation).
    const refreshed = await post("/refresh", { refreshToken: login.body.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refreshToken).not.toBe(login.body.refreshToken);

    // 4. Rejeu de l'ancien refresh : refuse. Un jeton vole puis rejoue ne doit pas ouvrir de session.
    const replay = await post("/refresh", { refreshToken: login.body.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe("Refresh token revoked");

    // 5. Deconnexion : le refresh courant n'ouvre plus rien.
    const logout = await post("/logout", { refreshToken: refreshed.body.refreshToken });
    expect(logout.status).toBe(200);
    const afterLogout = await post("/refresh", { refreshToken: refreshed.body.refreshToken });
    expect(afterLogout.status).toBe(401);
  });

  it("accepte aussi l'adresse e-mail comme identifiant de connexion", async () => {
    await post("/register", CREDENTIALS);
    const login = await post("/login", { username: CREDENTIALS.email, password: CREDENTIALS.password });
    expect(login.status).toBe(200);
  });
});

describe("donnees invalides venant de l'exterieur", () => {
  it("refuse une inscription incomplete ou avec un mot de passe trop court", async () => {
    expect((await post("/register", { username: "a", email: "a@example.com" })).status).toBe(400);
    expect((await post("/register", { ...CREDENTIALS, password: "short" })).status).toBe(400);
    expect(users.size).toBe(0);
  });

  it("refuse un doublon de nom ou d'e-mail sans ecraser le compte existant", async () => {
    await post("/register", CREDENTIALS);
    const dup = await post("/register", { ...CREDENTIALS, username: "someone-else" });
    expect(dup.status).toBe(409);
    expect(users.size).toBe(1);
  });

  it("refuse un mauvais mot de passe et un compte inconnu avec le meme message", async () => {
    await post("/register", CREDENTIALS);
    const wrongPassword = await post("/login", { username: "eirik", password: "not-the-password" });
    const unknown = await post("/login", { username: "nobody", password: "whatever-long" });
    expect(wrongPassword.status).toBe(401);
    expect(unknown.status).toBe(401);
    // Pas d'enumeration de comptes : les deux echecs sont indiscernables.
    expect(wrongPassword.body).toEqual(unknown.body);
  });

  it("refuse une connexion sans identifiant ou sans mot de passe", async () => {
    expect((await post("/login", { username: "eirik" })).status).toBe(400);
    expect((await post("/login", { password: "x".repeat(10) })).status).toBe(400);
  });

  it("refuse un refresh token absent ou illisible", async () => {
    expect((await post("/refresh", {})).status).toBe(400);
    expect((await post("/refresh", { refreshToken: "not-a-jwt" })).status).toBe(401);
  });

  it("se deconnecte sans erreur meme avec un jeton illisible (idempotent)", async () => {
    expect((await post("/logout", { refreshToken: "not-a-jwt" })).status).toBe(200);
    expect((await post("/logout", {})).status).toBe(400);
  });
});

describe("comptes que la moderation interdit", () => {
  async function registeredUser() {
    await post("/register", CREDENTIALS);
    return [...users.values()][0];
  }

  it("refuse un compte suspendu avec 403 et l'echeance de la suspension", async () => {
    const user = await registeredUser();
    user.status = "suspended";
    user.suspended_until = new Date(Date.now() + 3_600_000);
    const res = await post("/login", { username: "eirik", password: CREDENTIALS.password });
    expect(res.status).toBe(403);
    expect(res.body.status).toBe("suspended");
    expect(res.body.suspendedUntil).toBe(user.suspended_until.toISOString());
  });

  it("refuse un compte banni", async () => {
    (await registeredUser()).status = "banned";
    const res = await post("/login", { username: "eirik", password: CREDENTIALS.password });
    expect(res.status).toBe(403);
    expect(res.body.status).toBe("banned");
  });

  it("traite un compte supprime comme un compte inexistant", async () => {
    (await registeredUser()).deleted_at = new Date();
    const res = await post("/login", { username: "eirik", password: CREDENTIALS.password });
    expect(res.status).toBe(401);
  });

  it("refuse de rafraichir la session d'un compte banni apres coup", async () => {
    const user = await registeredUser();
    const login = await post("/login", { username: "eirik", password: CREDENTIALS.password });
    user.status = "banned";
    const refreshed = await post("/refresh", { refreshToken: login.body.refreshToken });
    expect(refreshed.status).toBe(401);
  });
});

describe("limitation de debit de la connexion", () => {
  it("bloque un compte apres dix echecs depuis la meme source", async () => {
    await post("/register", CREDENTIALS);
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await post("/login", { username: "eirik", password: `wrong-password-${i}` })).status;
    }
    expect(last).toBe(429);
  });
});
