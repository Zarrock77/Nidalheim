import type WebSocket from "ws";
import { pushToUser, registerVillageSocket, resetVillageSockets, sendToSocket, unregisterVillageSocket, villageSocketCount } from "../src/villagePush.js";

function fakeWs(readyState = 1): { ws: WebSocket; sent: string[] } {
  const sent: string[] = [];
  const ws = { readyState, send: (s: string) => sent.push(s) } as unknown as WebSocket;
  return { ws, sent };
}

beforeEach(() => resetVillageSockets());

test("every open socket of the player receives the payload", () => {
  const a = fakeWs();
  const b = fakeWs();
  registerVillageSocket("u", a.ws);
  registerVillageSocket("u", b.ws);
  expect(pushToUser("u", { type: "village_state", revision: 4 })).toBe(2);
  expect(JSON.parse(a.sent[0])).toEqual({ type: "village_state", revision: 4 });
  expect(b.sent).toHaveLength(1);
});

test("closed sockets, other players and unregistered sockets are skipped", () => {
  const open = fakeWs();
  const closed = fakeWs(3);
  const other = fakeWs();
  registerVillageSocket("u", open.ws);
  registerVillageSocket("u", closed.ws);
  registerVillageSocket("v", other.ws);
  expect(pushToUser("u", { type: "village_state" })).toBe(1);
  expect(closed.sent).toHaveLength(0);
  expect(other.sent).toHaveLength(0);
  expect(pushToUser("nobody", { type: "village_state" })).toBe(0);
  unregisterVillageSocket("u", open.ws);
  expect(villageSocketCount("u")).toBe(1);
  expect(pushToUser("u", { type: "village_state" })).toBe(0);
  unregisterVillageSocket("u", closed.ws);
  expect(villageSocketCount("u")).toBe(0);
  unregisterVillageSocket("u", closed.ws);
});

test("registering the same socket twice sends once", () => {
  const a = fakeWs();
  registerVillageSocket("u", a.ws);
  registerVillageSocket("u", a.ws);
  expect(pushToUser("u", { type: "village_state" })).toBe(1);
});

test("sendToSocket only writes to an open socket", () => {
  const open = fakeWs();
  const closing = fakeWs(2);
  expect(sendToSocket(open.ws, { type: "village_state" })).toBe(true);
  expect(sendToSocket(closing.ws, { type: "village_state" })).toBe(false);
  expect(open.sent).toHaveLength(1);
  expect(closing.sent).toHaveLength(0);
});
