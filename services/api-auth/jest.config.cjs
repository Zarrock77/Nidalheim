/** @type {import("jest").Config} */
module.exports = {
  preset: "ts-jest/presets/default-esm",
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  setupFiles: ["<rootDir>/jest.setup.ts"],
  testMatch: ["<rootDir>/tests/**/*.test.ts"],
  collectCoverageFrom: ["src/**/*.ts"],
  coverageDirectory: "coverage",
  coverageReporters: ["text", "json-summary"],
  // Planchers = niveau mesure le 2026-10-17 (arrondi vers le bas). « global » ne compte que les fichiers SANS plancher
  // propre (Jest les exclut) : 46,7 % ici, contre 51,8 % pour l'ensemble. Le parcours d'authentification
  // (inscription, connexion, refresh, deconnexion) a son propre plancher par fichier.
  coverageThreshold: {
    global: { statements: 46, branches: 35, functions: 56, lines: 47 },
    "./src/routes/login.ts": { statements: 80, branches: 60, functions: 100, lines: 80 },
    "./src/routes/register.ts": { statements: 90, branches: 80, functions: 100, lines: 90 },
    "./src/routes/refresh.ts": { statements: 95, branches: 95, functions: 100, lines: 95 },
    "./src/routes/logout.ts": { statements: 95, branches: 95, functions: 100, lines: 95 },
    "./src/services/user.ts": { statements: 85, branches: 70, functions: 100, lines: 88 },
    "./src/services/sessions.ts": { statements: 80, branches: 45, functions: 60, lines: 80 },
    // Device flow du client UE5 (tests/device-flow.test.ts, 2026-11-26) : cible 70 %.
    "./src/routes/device.ts": { statements: 95, branches: 82, functions: 100, lines: 95 },
    "./src/services/devices.ts": { statements: 92, branches: 54, functions: 100, lines: 96 },
  },
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      { useESM: true, diagnostics: { ignoreCodes: [151002] } },
    ],
  },
};
