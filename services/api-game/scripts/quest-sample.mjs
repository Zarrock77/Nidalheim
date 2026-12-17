import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.env.NIDALHEIM_ROOT ?? path.join(os.homedir(), "Nidalheim-staging");
for (const line of fs.readFileSync(path.join(ROOT, "infra/.env"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

const { QuestGenerator } = await import("../src/questGenerator.js");

const N = Number(process.env.N ?? 10);
const USER = { id: "f05-sample", sub: "f05-sample", username: "melvyn", role: "player" };
const CONTEXT = {
  playerLevel: 5,
  location: "Nidalheim",
};

const warnings = [];
const origWarn = console.warn;
console.warn = (...a) => { warnings.push(a.join(" ")); origWarn(...a); };

const gen = new QuestGenerator();
const out = [];
for (let i = 0; i < N; i++) {
  const before = warnings.length;
  const q = await gen.generateStructuredQuest({ user: USER, context: CONTEXT, issuerNpcId: "olaf", fallbackVariant: i });
  const w = warnings.slice(before);
  out.push({ index: i + 1, fellBack: w.length > 0, warnings: w, quest: q });
  console.log(`--- generation ${i + 1}/${N} ${w.length ? "REPLI" : "LLM"} ---`);
  console.log(JSON.stringify(q, null, 2));
}

const file = path.join(os.tmpdir(), "f05-quests.json");
fs.writeFileSync(file, JSON.stringify({ context: CONTEXT, model: process.env.QUEST_LLM_MODEL || process.env.LLM_MODEL, generated: out }, null, 2));
console.log(`\n=== ${out.filter(o => !o.fellBack).length}/${N} issues du LLM, ${out.filter(o => o.fellBack).length}/${N} en repli ===`);
console.log(`titres: ${[...new Set(out.map(o => o.quest?.title))].join(" | ")}`);
console.log(`echantillon ecrit dans ${file}`);
