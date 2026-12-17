import { randomBytes } from "node:crypto";

/** Identifiant court d'une connexion WebSocket, repris dans chaque ligne de journal pour la suivre de bout en bout. */
export function newSessionId(): string {
  return randomBytes(4).toString("hex");
}
