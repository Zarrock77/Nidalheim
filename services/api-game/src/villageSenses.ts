import { PLAYER_ID, type Around, type WorldView } from "./villageTypes.js";

export const SHOUT_RANGE_M = 40;

export function aroundOf(world: WorldView, id: string): Around[] | null {
  return world.npcs.find((n) => n.id === id)?.around ?? null;
}

export function sensed(world: WorldView, observer: string, other: string): Around | null | undefined {
  const around = aroundOf(world, observer);
  if (!around) return undefined;
  return around.find((a) => a.id === other) ?? null;
}

export function listens(world: WorldView, id: string): boolean {
  if (id === PLAYER_ID) return true;
  const npc = world.npcs.find((n) => n.id === id);
  return !npc || (npc.alive && npc.activity !== "sleep");
}

export function reaches(entry: Around, loud: boolean): boolean {
  return loud ? entry.distance === null || entry.distance <= SHOUT_RANGE_M : entry.voice;
}

export function hearersOf(world: WorldView, speaker: string, loud: boolean): Around[] | null {
  const around = aroundOf(world, speaker);
  if (!around) return null;
  return around.filter((a) => reaches(a, loud) && listens(world, a.id));
}
