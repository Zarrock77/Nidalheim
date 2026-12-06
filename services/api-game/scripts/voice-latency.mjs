import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import WebSocket from "ws";

const ROOT = process.env.NIDALHEIM_ROOT ?? path.join(os.homedir(), "Nidalheim-staging");
const WS_URL = process.env.VOICE_WS_URL ?? "ws://localhost:3012/audio";
const TURNS = Number(process.env.TURNS ?? 50);
const NPC = process.env.NPC ?? "default";
const CACHE = path.join(os.tmpdir(), "nidalheim-latency-voices");

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, "infra/.env"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const PHRASES = [
  "Bonjour, qui es-tu ?",
  "Peux-tu me parler du village ?",
  "Ou se trouve le donjon ?",
  "Que sais-tu des loups de la foret ?",
  "As-tu quelque chose a me confier ?",
  "Qui dirige ce village ?",
  "Ou puis-je trouver de la nourriture ?",
  "Parle moi des pillards.",
  "Comment va la forge aujourd hui ?",
  "Y a-t-il un danger cette nuit ?",
];

async function synth(text, index) {
  const file = path.join(CACHE, `${index}.raw`);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file);
  const res = await fetch("https://api.cartesia.ai/tts/bytes", {
    method: "POST",
    headers: {
      "Cartesia-Version": "2024-06-10",
      "X-API-Key": env.CARTESIA_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model_id: "sonic-3.6",
      transcript: text,
      voice: { mode: "id", id: env.CARTESIA_VOICE_ID },
      language: "fr",
      output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 16000 },
    }),
  });
  if (!res.ok) throw new Error(`cartesia ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, buf);
  return buf;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const pool = new pg.Pool({
    connectionString: `postgresql://${env.POSTGRES_USER}:${env.POSTGRES_PASSWORD}@localhost:5432/${env.POSTGRES_DB}${process.env.DB_SUFFIX ?? ""}`,
  });
  const { rows } = await pool.query("SELECT id, username FROM users WHERE username = $1 LIMIT 1", ["melvyn"]);
  await pool.end();
  if (!rows.length) throw new Error("user melvyn introuvable");
  const token = jwt.sign({ sub: rows[0].id, username: rows[0].username }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "60m" });

  console.log(`synthese de ${PHRASES.length} phrases d entree...`);
  const voices = [];
  for (let i = 0; i < PHRASES.length; i++) voices.push(await synth(PHRASES[i], i));
  console.log(`ok, tailles: ${voices.map((v) => v.length).join(", ")}`);

  const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}&npc=${NPC}`);
  const waiters = [];
  ws.on("message", (d) => {
    let ev;
    try { ev = JSON.parse(d.toString()); } catch { return; }
    for (const w of [...waiters]) {
      if (w.match(ev)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(ev); }
    }
  });
  const waitFor = (match, ms, what) => new Promise((resolve, reject) => {
    const w = { match, resolve };
    waiters.push(w);
    setTimeout(() => {
      const i = waiters.indexOf(w);
      if (i >= 0) { waiters.splice(i, 1); reject(new Error(`timeout ${what}`)); }
    }, ms);
  });

  await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  ws.send(JSON.stringify({ type: "audio_config", sample_rate: 16000 }));
  await sleep(500);

  const clientTotals = [];
  let failures = 0;
  for (let t = 0; t < TURNS; t++) {
    const pcm = voices[t % voices.length];
    const FRAME = 640;
    for (let o = 0; o < pcm.length; o += FRAME) {
      ws.send(pcm.subarray(o, o + FRAME).toString("base64"));
      await sleep(20);
    }
    const t0 = Date.now();
    ws.send("COMMIT");
    try {
      await waitFor((e) => e.type === "audio", 30000, "premier chunk audio");
      const dt = Date.now() - t0;
      clientTotals.push(dt);
      process.stdout.write(`tour ${t + 1}/${TURNS}: ${dt} ms\n`);
      await waitFor((e) => e.type === "audio_end", 60000, "audio_end").catch(() => {});
    } catch (err) {
      failures += 1;
      console.log(`tour ${t + 1}/${TURNS}: ECHEC ${err.message}`);
    }
    await sleep(800);
  }
  ws.close();

  const sorted = [...clientTotals].sort((a, b) => a - b);
  const q = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : -1;
  console.log(`\n=== cote client, ${sorted.length} tours reussis, ${failures} echecs ===`);
  console.log(`P50=${q(0.5)} ms  P95=${q(0.95)} ms  max=${sorted[sorted.length - 1]} ms`);
  console.log("Les valeurs par etape sont dans les lignes [latency] du log serveur.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
