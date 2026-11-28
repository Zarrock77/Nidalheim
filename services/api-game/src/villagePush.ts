import WebSocket from "ws";

const sockets = new Map<string, Set<WebSocket>>();

export function registerVillageSocket(userId: string, ws: WebSocket): void {
  let set = sockets.get(userId);
  if (!set) {
    set = new Set();
    sockets.set(userId, set);
  }
  set.add(ws);
}

export function unregisterVillageSocket(userId: string, ws: WebSocket): void {
  const set = sockets.get(userId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) sockets.delete(userId);
}

export function villageSocketCount(userId: string): number {
  return sockets.get(userId)?.size ?? 0;
}

export function resetVillageSockets(): void {
  sockets.clear();
}

export function sendToSocket(ws: WebSocket, payload: object): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(payload));
  return true;
}

export function pushToUser(userId: string, payload: object): number {
  const set = sockets.get(userId);
  if (!set) return 0;
  const text = JSON.stringify(payload);
  let sent = 0;
  for (const ws of set) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    ws.send(text);
    sent++;
  }
  return sent;
}
