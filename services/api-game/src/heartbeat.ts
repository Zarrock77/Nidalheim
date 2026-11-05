import WebSocket from "ws";

export const HEARTBEAT_INTERVAL_MS = 30_000;

type HeartbeatSocket = Pick<WebSocket, "on" | "ping" | "terminate" | "readyState">;

/**
 * Ping toutes les `intervalMs` ; un client qui n'a pas répondu par un pong au tick
 * suivant est considéré mort et coupé (`terminate` déclenche "close", donc le
 * nettoyage de sa session). Sans ça, une socket à moitié ouverte (Wi-Fi coupé,
 * veille) garde sa session, ses connexions STT/TTS et son KeepAlive jusqu'au
 * timeout TCP.
 */
export function startHeartbeat(ws: HeartbeatSocket, intervalMs = HEARTBEAT_INTERVAL_MS): void {
  let alive = true;
  ws.on("pong", () => { alive = true; });

  const interval = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) {
      clearInterval(interval);
      return;
    }
    if (!alive) {
      clearInterval(interval);
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, intervalMs);

  ws.on("close", () => clearInterval(interval));
}
