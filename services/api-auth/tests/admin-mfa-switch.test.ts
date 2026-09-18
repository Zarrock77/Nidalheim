import { jest } from "@jest/globals";
import type { Server } from "node:http";
import { signAccessToken } from "../src/services/jwt.js";

/**
 * L'interrupteur de secours `ADMIN_MFA_REQUIRED=false`.
 *
 * Il existe pour un seul cas : plus aucun administrateur ne parvient a
 * s'enroler — site en panne, par exemple — et il faut rouvrir la console sans
 * redeployer de code. Le verifier ici evite de decouvrir le jour venu qu'il ne
 * fonctionne pas.
 *
 * Suite separee parce que la valeur est lue une fois au chargement du module :
 * elle doit etre posee avant le premier import.
 */
process.env.ADMIN_MFA_REQUIRED = "false";

type QueryResult = { rows: unknown[]; rowCount: number };
const query = jest.fn<(text: string, values?: unknown[]) => Promise<QueryResult>>();

jest.unstable_mockModule("../src/services/db.js", () => ({
  default: { query, connect: jest.fn() },
}));

const ADMIN_ID = "3f1b8c2a-91d4-4e7b-8a15-2c9d4e6f7a80";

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
  delete process.env.ADMIN_MFA_REQUIRED;
});

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (text: string) => {
    if (text.includes("FROM users u WHERE u.id = $1")) {
      return {
        rows: [
          {
            id: ADMIN_ID,
            username: "eirik",
            role: "admin",
            status: "active",
            deleted_at: null,
            // Aucun facteur fort : c'est tout l'interet du test.
            strong_factors: "0",
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [{}], rowCount: 1 };
  });
});

function token() {
  return signAccessToken({ id: ADMIN_ID, username: "eirik", role: "admin" });
}

describe("ADMIN_MFA_REQUIRED=false", () => {
  it("rouvre la console a un admin sans aucun facteur fort", async () => {
    const res = await fetch(`${baseUrl}/admin/stats`, {
      headers: { Authorization: `Bearer ${token()}` },
    });

    expect(res.status).toBe(200);
  });

  it("ne desarme que cette exigence, pas les autres gardes", async () => {
    query.mockImplementation(async (text: string) => {
      if (text.includes("FROM users u WHERE u.id = $1")) {
        return {
          rows: [
            {
              id: ADMIN_ID,
              username: "eirik",
              role: "player",
              status: "active",
              deleted_at: null,
              strong_factors: "0",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [{}], rowCount: 1 };
    });

    const res = await fetch(`${baseUrl}/admin/stats`, {
      headers: { Authorization: `Bearer ${token()}` },
    });

    // Le role reste exige, l'interrupteur ne touche qu'au second facteur.
    expect(res.status).toBe(403);
  });
});
