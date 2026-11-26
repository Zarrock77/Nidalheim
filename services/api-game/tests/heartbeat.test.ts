import { jest } from "@jest/globals";
import { EventEmitter } from "node:events";
import WebSocket from "ws";
import { startHeartbeat } from "../src/heartbeat.js";

function fakeSocket() {
  const ws = new EventEmitter() as EventEmitter & {
    readyState: number;
    ping: jest.Mock;
    terminate: jest.Mock;
  };
  ws.readyState = WebSocket.OPEN;
  ws.ping = jest.fn();
  ws.terminate = jest.fn();
  return ws;
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

test("un client qui répond au ping n'est jamais coupé", () => {
  const ws = fakeSocket();
  startHeartbeat(ws as never, 1000);
  for (let i = 0; i < 5; i++) {
    jest.advanceTimersByTime(1000);
    ws.emit("pong");
  }
  expect(ws.ping).toHaveBeenCalledTimes(5);
  expect(ws.terminate).not.toHaveBeenCalled();
});

test("un client muet est coupé au deuxième tick, puis le timer s'arrête", () => {
  const ws = fakeSocket();
  startHeartbeat(ws as never, 1000);
  jest.advanceTimersByTime(1000);
  expect(ws.ping).toHaveBeenCalledTimes(1);
  expect(ws.terminate).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1000);
  expect(ws.terminate).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(10_000);
  expect(ws.terminate).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test("le timer est libéré à la fermeture de la socket", () => {
  const ws = fakeSocket();
  startHeartbeat(ws as never, 1000);
  ws.emit("close");
  expect(jest.getTimerCount()).toBe(0);
});

test("une socket déjà fermée n'est ni pingée ni terminée", () => {
  const ws = fakeSocket();
  startHeartbeat(ws as never, 1000);
  ws.readyState = WebSocket.CLOSED;
  jest.advanceTimersByTime(1000);
  expect(ws.ping).not.toHaveBeenCalled();
  expect(ws.terminate).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});
