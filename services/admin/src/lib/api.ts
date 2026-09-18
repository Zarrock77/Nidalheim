import { headers } from "next/headers";
import { auth } from "@/lib/auth";

const AUTH_API_URL = process.env.AUTH_API_URL || "http://localhost:3001";

/**
 * Le dashboard appelle api-auth de serveur a serveur : sans relais explicite,
 * le journal d'audit n'enregistrerait que l'IP du conteneur admin. On repropage
 * donc la chaine que nginx a construite. C'est une trace, jamais un controle
 * d'acces — l'autorisation tient au bearer.
 */
async function forwardedFor(): Promise<string | null> {
  try {
    const incoming = await headers();
    return incoming.get("x-forwarded-for") ?? incoming.get("x-real-ip");
  } catch {
    return null;
  }
}

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /**
     * Code machine rendu par api-auth quand le refus appelle une conduite
     * particuliere. Aujourd'hui un seul : `admin_mfa_required`, qui distingue
     * « equipez-vous » de « vous n'avez rien a faire ici ».
     */
    public readonly code?: string,
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

/** Le compte est bien administrateur, mais il lui manque un facteur fort. */
export const ADMIN_MFA_ERROR_CODE = "admin_mfa_required";

/**
 * Appelle une route /admin de api-auth avec le bearer de la session courante.
 * Le dashboard n'ouvre jamais de connexion directe a Postgres : toute lecture
 * comme toute ecriture repasse par api-auth, qui revalide le role en base.
 */
export async function adminFetch<T>(
  path: string,
  init: RequestInit & { parseJson?: boolean } = {},
): Promise<T> {
  const session = await auth();
  const token = session?.accessToken;

  if (!token) {
    throw new AdminApiError(401, "Session expired");
  }

  const clientIp = await forwardedFor();

  const res = await fetch(`${AUTH_API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });

  if (!res.ok) {
    let message = `Request failed with ${res.status}`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body.error) message = body.error;
      code = body.code;
    } catch {
      // Corps non JSON : on garde le message par defaut.
    }
    throw new AdminApiError(res.status, message, code);
  }

  return (await res.json()) as T;
}

// ------------------------------------------------------------------ types

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  role: string;
  status: string;
  status_reason: string | null;
  status_changed_at: string | null;
  suspended_until: string | null;
  last_login_at: string | null;
  deleted_at: string | null;
  created_at: string;
}

export interface AdminUserDetail extends AdminUser {
  profile: {
    xp: number;
    level: number;
    faction: string | null;
    reputation: Record<string, unknown>;
    quests_done: unknown[];
    updated_at: string;
  } | null;
  counts: {
    quests: number;
    questsCompleted: number;
    chatMessages: number;
    activeSessions: number;
  };
  recentQuests: Array<{
    quest_id: string;
    status: string;
    created_at: string;
    completed_at: string | null;
  }>;
  recentMessages: Array<{
    npc_id: string;
    role: string;
    content: string;
    channel: string | null;
    created_at: string;
  }>;
  /**
   * Facteurs forts du compte, tels que api-auth accepte de les exposer : ni
   * seed TOTP ni clé publique, la console n'en a aucun usage.
   */
  factors: {
    totpEnabled: boolean;
    totpConfirmedAt: string | null;
    backupCodesRemaining: number;
    passkeys: Array<{
      id: string;
      name: string;
      device_type: string | null;
      backed_up: boolean;
      created_at: string;
      last_used_at: string | null;
    }>;
  };
}

export interface AdminStats {
  users: {
    total: number;
    active: number;
    suspended: number;
    banned: number;
    deleted: number;
    admins: number;
  };
  signups: { last24h: number; last7d: number };
  activity: {
    activeSessions: number;
    messages24h: number;
    questsCreated24h: number;
    questsCompleted24h: number;
  };
  content: { npcs: number; quests: number; chatMessages: number };
  series: Array<{ day: string; signups: number; messages: number; quests: number }>;
}

export interface AuditEntry {
  id: string;
  actor_id: string;
  actor_username: string;
  action: string;
  target_type: string;
  target_id: string | null;
  target_label: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  created_at: string;
}

export interface AdminNpc {
  id: string;
  name: string;
  voice_id: string | null;
  llm_model: string | null;
  tts_model: string | null;
  updated_at: string;
  message_count: number;
}

// ---------------------------------------------------------------- lectures

export function getStats() {
  return adminFetch<AdminStats>("/admin/stats");
}

export function getUsers(params: {
  search?: string;
  status?: string;
  role?: string;
  includeDeleted?: boolean;
  limit?: number;
  offset?: number;
}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  if (params.role) qs.set("role", params.role);
  if (params.includeDeleted) qs.set("includeDeleted", "true");
  qs.set("limit", String(params.limit ?? 25));
  qs.set("offset", String(params.offset ?? 0));

  return adminFetch<{ users: AdminUser[]; total: number; limit: number; offset: number }>(
    `/admin/users?${qs.toString()}`,
  );
}

export function getUser(id: string) {
  return adminFetch<AdminUserDetail>(`/admin/users/${id}`);
}

export function getAudit(limit = 50, offset = 0) {
  return adminFetch<{ entries: AuditEntry[]; total: number }>(
    `/admin/audit?limit=${limit}&offset=${offset}`,
  );
}

export function getNpcs() {
  return adminFetch<{ npcs: AdminNpc[] }>("/admin/npcs");
}

export interface AdminMe {
  id: string;
  username: string;
  role: string;
  factors: {
    totpEnabled: boolean;
    backupCodesRemaining: number;
    passkeys: number;
  };
}

/**
 * Sentinelle : la route /admin la moins couteuse. Le layout l'appelle pour
 * savoir s'il peut afficher un tableau de bord — un refus `admin_mfa_required`
 * y repond mieux qu'une page d'erreur par section.
 */
export function getMe() {
  return adminFetch<AdminMe>("/admin/me");
}
