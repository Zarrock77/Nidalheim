import { readdirSync, readFileSync } from "node:fs";
import { SpeechTurn } from "nidalheim-voice-turn-pipeline";
import { gruntFor, moodOf, readingSeconds, SAMPLE_RATE, timbreOf } from "../src/gruntVoice.js";

const GUARDS = ["sten", "bjorn", "leif", "torvald", "eirik", "harald", "ivar", "ulf", "knut"];
const MERCHANTS = ["hallvard", "asmund", "frode", "orm", "ketil", "rolf"];
const FISHERS = ["njal", "halfdan", "egil", "vidar"];
const WOODCUTTERS = ["hakon", "grim", "toke", "skarde"];
const FARMERS = ["steinar", "arne", "odd"];
const KEEPERS = ["eyvind", "runar", "hjalmar"];
const sten = { id: "sten", grunt: "male" };

/** Le vrai tour de parole du paquet vocal, comme au village. */
async function say(npc: { id: string; grunt?: string | null }, text: string) {
  const events: Array<Record<string, any>> = [];
  const turn = new SpeechTurn(gruntFor(npc)!, (event) => events.push(event), true);
  for (const word of text.split(/(?<= )/)) turn.write(word);
  await turn.finishText();
  const pcm = Buffer.concat(events.filter((e) => e.type === "audio").map((e) => Buffer.from(e.data, "base64")));
  return { events, samples: new Int16Array(new Uint8Array(pcm).buffer) };
}

test("a grunt opens the line, then silence leaves time to read it", async () => {
  const text = "Passe ton chemin, voyageur, la porte ferme à la nuit tombée.";
  const { events, samples } = await say(sten, text);
  expect(events[0]).toMatchObject({ type: "audio_start", sample_rate: SAMPLE_RATE });
  expect(events.at(-1)).toMatchObject({ type: "audio_end", status: "ok" });
  expect(samples.length / SAMPLE_RATE).toBeCloseTo(text.length / 15, 2);
  expect(Math.max(...samples.subarray(0, SAMPLE_RATE / 2).map(Math.abs))).toBeGreaterThan(5000);
  expect(samples.subarray(SAMPLE_RATE * 1.2).every((s) => s === 0)).toBe(true);
});

test("the sound follows the line", () => {
  expect(moodOf("Halte ! Qui va là ?")).toBe("loud");
  expect(moodOf("Tu cherches quelqu'un ? ")).toBe("ask");
  expect(moodOf("Il fait froid.")).toBe("calm");
  expect(readingSeconds("Oui.")).toBe(1.6);
});

test.each([
  ["Nidalheim", GUARDS], ["Hrafnborg", MERCHANTS], ["Eikstad", FISHERS], ["Skogby", WOODCUTTERS], ["Elvdal", FARMERS], ["Frosthaug", KEEPERS],
])("each grunting villager of %s keeps his own timbre, and no two sound the same", (_village, people) => {
  const timbres = people.map((id) => timbreOf(id, 3));
  expect(timbreOf(people[0], 3)).toEqual(timbres[0]);
  for (let i = 0; i < timbres.length; i++) {
    expect(timbres[i].pitch).toBeGreaterThanOrEqual(0.84);
    expect(timbres[i].pitch).toBeLessThanOrEqual(1.12);
    for (let j = 0; j < i; j++) {
      if (timbres[i].voice === timbres[j].voice) expect(Math.abs(timbres[i].pitch - timbres[j].pitch)).toBeGreaterThan(0.08);
    }
  }
});

test("a villager without grunts, or whose sounds are missing, keeps a real voice", () => {
  expect(gruntFor({ id: "olaf", grunt: null })).toBeNull();
  expect(gruntFor({ id: "olaf" })).toBeNull();
  expect(gruntFor({ id: "x", grunt: "absent" })).toBeNull();
});

test("every recording is 24 kHz mono 16 bits, and each voice has the three moods", () => {
  const folder = new URL("../sounds/grunts/male/", import.meta.url);
  const files = readdirSync(folder);
  for (const file of files) {
    const wav = readFileSync(new URL(file, folder));
    expect([file, wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34), wav.toString("ascii", 36, 40)]).toEqual([file, 1, SAMPLE_RATE, 16, "data"]);
  }
  for (const voice of ["a", "b", "c"]) for (const mood of ["calm", "ask", "loud"]) expect(files.some((f) => f.startsWith(mood) && f.endsWith(`_${voice}.wav`))).toBe(true);
});
