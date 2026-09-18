import { Request } from 'express';
import pool from './db.js';
import type { AdminActor } from '../middleware/requireAdmin.js';

export interface AuditEntry {
  action: string;
  targetType: 'user' | 'npc' | 'system';
  targetId?: string | null;
  targetLabel?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditRow {
  id: string;
  actor_id: string;
  actor_username: string;
  action: string;
  target_type: string;
  target_id: string | null;
  target_label: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  created_at: Date;
}

function clientIp(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]!.trim().slice(0, 45);
  }
  return req.ip?.slice(0, 45) ?? null;
}

/**
 * Trace une écriture d'administration. Volontairement non bloquant à l'échec :
 * une erreur d'écriture du journal ne doit pas annuler une sanction déjà
 * appliquée, mais elle doit rester visible dans les logs du service.
 */
export async function recordAudit(req: Request, actor: AdminActor, entry: AuditEntry): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO admin_audit_log
         (actor_id, actor_username, action, target_type, target_id, target_label, metadata, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        actor.id,
        actor.username,
        entry.action,
        entry.targetType,
        entry.targetId ?? null,
        entry.targetLabel ?? null,
        JSON.stringify(entry.metadata ?? {}),
        clientIp(req),
        (req.headers['user-agent'] ?? '').toString().slice(0, 500) || null,
      ],
    );
  } catch (err) {
    console.error('[audit] failed to record entry', entry.action, err);
  }
}

export async function listAudit(limit: number, offset: number): Promise<{ entries: AuditRow[]; total: number }> {
  const { rows } = await pool.query<AuditRow>(
    `SELECT id, actor_id, actor_username, action, target_type, target_id, target_label, metadata, ip, created_at
       FROM admin_audit_log
      ORDER BY created_at DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset],
  );

  const { rows: countRows } = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM admin_audit_log');

  return { entries: rows, total: Number(countRows[0]?.count ?? 0) };
}
