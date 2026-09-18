import './loadEnv.js';

import express from 'express';
import cors from 'cors';
import registerRoute from './routes/register.js';
import loginRoute from './routes/login.js';
import refreshRoute from './routes/refresh.js';
import logoutRoute from './routes/logout.js';
import deviceRoute from './routes/device.js';
import adminRoute from './routes/admin.js';
import mfaRoute from './routes/mfa.js';
import webauthnRoute from './routes/webauthn.js';
import pool from './services/db.js';
import { purgeExpiredRefreshTokens } from './services/sessions.js';
import { purgeExpiredDevices } from './services/devices.js';
import { purgeExpiredMfaChallenges } from './services/mfa.js';
import { purgeExpiredChallenges as purgeExpiredWebauthnChallenges } from './services/webauthn.js';

const app = express();
const PORT = process.env.PORT || 3001;

const allowedOrigins = (process.env.CORS_ORIGINS || 'https://www.nidalheim.com,http://localhost:3000')
  .split(',')
  .map((o) => o.trim());

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  }),
);
app.use(express.json());

app.use(registerRoute);
app.use(loginRoute);
app.use(refreshRoute);
app.use(logoutRoute);
app.use(deviceRoute);
app.use(adminRoute);
app.use(mfaRoute);
app.use(webauthnRoute);

/**
 * Balayage des états éphémères.
 *
 * Depuis l'abandon de Redis, plus rien n'expire tout seul : device codes,
 * refresh tokens révolus, challenges WebAuthn et MFA restent en table jusqu'à
 * suppression explicite. Les lectures filtrent déjà sur `expires_at`, donc rien
 * de périmé n'est jamais accepté — ce balayage empêche seulement les tables de
 * grossir indéfiniment.
 */
const PURGE_INTERVAL_MS = 10 * 60_000;

async function purgeExpiredState(): Promise<void> {
  try {
    await Promise.all([
      purgeExpiredRefreshTokens(),
      purgeExpiredDevices(),
      purgeExpiredMfaChallenges(),
      purgeExpiredWebauthnChallenges(),
    ]);
  } catch (err) {
    // Base indisponible : la sonde /health le dira, inutile de tomber ici.
    console.error('[purge] échec du balayage des états expirés', err);
  }
}

const purgeTimer = setInterval(purgeExpiredState, PURGE_INTERVAL_MS);
purgeTimer.unref?.();

// Sonde de santé : le dashboard d'administration s'en sert pour distinguer
// « service debout » de « service debout mais base injoignable ».
app.get('/health', async (_req, res) => {
  const startedAt = Date.now();
  try {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      service: 'nidalheim-auth',
      db: 'up',
      dbLatencyMs: Date.now() - startedAt,
      uptimeSec: Math.round(process.uptime()),
    });
  } catch {
    res.status(503).json({
      status: 'degraded',
      service: 'nidalheim-auth',
      db: 'down',
      uptimeSec: Math.round(process.uptime()),
    });
  }
});

app.listen(PORT, () => {
  console.log(`Auth service running on port ${PORT}`);
});

export default app;
