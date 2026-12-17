/** @type {import("jest").Config} */
module.exports = {
  preset: "ts-jest/presets/default-esm",
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  testMatch: ["<rootDir>/tests/**/*.test.ts"],
  collectCoverageFrom: ["src/**/*.ts"],
  coverageDirectory: "coverage",
  coverageReporters: ["text", "json-summary"],
  // Planchers = niveau mesure le 2026-10-17 (arrondi vers le bas). « global » ne compte que les fichiers SANS plancher
  // propre (Jest les exclut) : 22 % ici, contre 29,7 % pour l'ensemble. Le chemin critique de la voie vocale
  // (moteur de chat, authentification du WebSocket, pipeline vocal) a son propre plancher par fichier.
  coverageThreshold: {
    global: { statements: 22, branches: 18, functions: 26, lines: 23 },
    "./src/providers/chatEngine.ts": { statements: 85, branches: 70, functions: 80, lines: 88 },
    "./src/auth.ts": { statements: 70, branches: 38, functions: 70, lines: 73 },
    "./src/voicePipeline.ts": { statements: 60, branches: 38, functions: 52, lines: 62 },
    // Serveur WebSocket (tests/server.test.ts, 2026-11-26) : cible 60 %, mesure 90 % des lignes.
    "./src/index.ts": { statements: 89, branches: 67, functions: 71, lines: 90 },
  },
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      { useESM: true, tsconfig: { rootDir: "." }, diagnostics: { ignoreCodes: [151002] } },
    ],
  },
};
