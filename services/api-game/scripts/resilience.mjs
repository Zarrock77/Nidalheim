import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import WebSocket from "ws";

const ROOT = process.env.NIDALHEIM_ROOT ?? path.join(os.homedir(), "Nidalheim-staging");
const BASE = process.env.WS_BASE ?? "ws://localhost:3012";
const MODE = process.argv[2] ?? "help";

const env = {};
for (const l of fs.readFileSync(path.join(ROOT, "infra/.env"), "utf8").split("\n")) {
  const m = l.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function token() {
  const pool = new pg.Pool({
    connectionString: `postgresql://${env.POSTGRES_USER}:${env.POSTGRES_PASSWORD}@localhost:5432/${env.POSTGRES_DB}${process.env.DB_SUFFIX ?? ""}`,
  });
  const { rows } = await pool.query("SELECT id, username FROM users WHERE username = $1 LIMIT 1", ["melvyn"]);
  await pool.end();
  return jwt.sign({ sub: rows[0].id, username: rows[0].username }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "30m" });
}

function open(url) {
  const ws = new WebSocket(url);
  const events = [];
  ws.on("message", (d) => {
    const s = d.toString();
    try {
      const j = JSON.parse(s);
      if (j.type === "audio") { events.push({ type: "audio", bytes: (j.data || "").length }); return; }
      events.push(j);
    } catch { events.push({ type: "text", data: s.slice(0, 160) }); }
  });
  ws.on("close", (c, r) => events.push({ type: "__closed", code: c, reason: r.toString().slice(0, 120) }));
  ws.on("error", (e) => events.push({ type: "__error", message: e.message }));
  return { ws, events };
}

async function voiceTurn(tok) {
  const { ws, events } = open(`${BASE}/audio?token=${encodeURIComponent(tok)}&npc=default`);
  await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  ws.send(JSON.stringify({ type: "audio_config", sample_rate: 16000 }));
  await sleep(400);
  const cache = path.join(os.tmpdir(), "nidalheim-latency-voices", "0.raw");
  const pcm = fs.existsSync(cache) ? fs.readFileSync(cache) : Buffer.alloc(32000);
  for (let o = 0; o < pcm.length; o += 640) { ws.send(pcm.subarray(o, o + 640).toString("base64")); await sleep(20); }
  ws.send("COMMIT");
  await sleep(25000);
  try { ws.close(); } catch { /* ignore */ }
  return events;
}

function summarise(events) {
  const counts = {};
  for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
  const audio = events.filter((e) => e.type === "audio");
  console.log("  evenements:", JSON.stringify(counts));
  if (audio.length) console.log(`  audio: ${audio.length} chunks, ${audio.reduce((a, e) => a + e.bytes, 0)} octets base64`);
  for (const e of events) {
    if (e.type === "error") console.log(`  ERREUR AU JOUEUR: ${String(e.message).slice(0, 160)}`);
    if (e.type === "__closed") console.log(`  socket fermee: code=${e.code} ${e.reason}`);
    if (e.type === "__error") console.log(`  erreur socket: ${e.message}`);
  }
}

async function malformed(tok) {
  const cases = [
    ["json invalide sur /text", `${BASE}/text`, ["{ ceci n est pas du json"]],
    ["json valide mais type inconnu", `${BASE}/text`, [JSON.stringify({ type: "type_qui_nexiste_pas", x: 1 })]],
    ["audio_config absurde", `${BASE}/audio`, [JSON.stringify({ type: "audio_config", sample_rate: -7 })]],
    ["octets aleatoires en guise d audio", `${BASE}/audio`, [Buffer.from(Array.from({ length: 4000 }, () => Math.floor(Math.random() * 256))).toString("base64")]],
    ["COMMIT sans aucun audio", `${BASE}/audio`, ["COMMIT"]],
    ["charge utile de 2 Mo", `${BASE}/text`, ["A".repeat(2 * 1024 * 1024)]],
  ];
  for (const [label, url, payloads] of cases) {
    console.log(`\n--- ${label} ---`);
    const { ws, events } = open(`${url}?token=${encodeURIComponent(tok)}&npc=default`);
    try {
      await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); setTimeout(() => j(new Error("open timeout")), 10000); });
      for (const p of payloads) ws.send(p);
      await sleep(12000);
      console.log(`  socket encore ouverte: ${ws.readyState === WebSocket.OPEN}`);
      summarise(events);
      try { ws.close(); } catch { /* ignore */ }
    } catch (err) {
      console.log(`  refus a la connexion: ${err.message}`);
    }
  }
}

async function load(tok, n) {
  console.log(`\n--- ${n} tours texte simultanes ---`);
  const run = async (i) => {
    const { ws, events } = open(`${BASE}/text?token=${encodeURIComponent(tok)}&npc=default`);
    await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
    const t0 = Date.now();
    ws.send(`Bonjour, question numero ${i}`);
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && !events.some((e) => e.type === "text")) await sleep(100);
    const dt = Date.now() - t0;
    const ok = events.some((e) => e.type === "text");
    try { ws.close(); } catch { /* ignore */ }
    return { i, dt, ok, events };
  };
  const res = await Promise.all(Array.from({ length: n }, (_, i) => run(i + 1)));
  const ok = res.filter((r) => r.ok).map((r) => r.dt).sort((a, b) => a - b);
  const q = (p) => (ok.length ? ok[Math.min(ok.length - 1, Math.floor(ok.length * p))] : -1);
  for (const r of res) console.log(`  #${r.i} ${r.ok ? "ok" : "ECHEC"} ${r.dt} ms`);
  console.log(`  reussis ${ok.length}/${n}  P50=${q(0.5)} ms  P95=${q(0.95)} ms  max=${ok[ok.length - 1] ?? -1} ms`);
}

const tok = await token();
if (MODE === "voice") { console.log("--- un tour vocal ---"); summarise(await voiceTurn(tok)); }
else if (MODE === "malformed") await malformed(tok);
else if (MODE === "load") await load(tok, Number(process.env.N ?? 10));
else console.log("usage: node scripts/resilience.mjs voice|malformed|load");
process.exit(0);
