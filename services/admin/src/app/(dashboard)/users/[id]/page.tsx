import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { getUser, AdminApiError } from "@/lib/api";
import { ModerationPanel } from "@/components/moderation";
import { Badge, EmptyState, Notice, Panel, StatTile } from "@/components/ui";
import { formatDate, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

const STATUS_TONES: Record<string, "ok" | "warn" | "danger" | "neutral"> = {
  active: "ok",
  suspended: "warn",
  banned: "danger",
};

const STATUS_LABELS: Record<string, string> = {
  active: "Actif",
  suspended: "Suspendu",
  banned: "Banni",
};

export default async function UserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();

  let user;
  try {
    user = await getUser(id);
  } catch (err) {
    if (err instanceof AdminApiError && (err.status === 404 || err.status === 400)) {
      notFound();
    }
    return (
      <Panel title="Fiche joueur" tone="danger">
        <Notice tone="danger">
          Chargement impossible : {err instanceof Error ? err.message : "erreur inconnue"}
        </Notice>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/users"
          className="text-[11px] uppercase tracking-[0.2em] text-[#9b9ba8] hover:text-[#d6af36]"
        >
          ← Joueurs
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-[22px] tracking-[0.1em] text-[#eaeaea]">
            {user.username}
          </h1>
          {user.deleted_at ? (
            <Badge tone="neutral">supprimé</Badge>
          ) : (
            <Badge tone={STATUS_TONES[user.status] ?? "neutral"}>
              {STATUS_LABELS[user.status] ?? user.status}
            </Badge>
          )}
          {user.role === "admin" && <Badge tone="warn">admin</Badge>}
        </div>
        <p className="mt-1.5 text-[12px] text-[#9b9ba8]">{user.email}</p>
      </div>

      {user.status_reason && !user.deleted_at && (
        <Notice tone={user.status === "banned" ? "danger" : "warn"}>
          Motif : {user.status_reason}
          {user.suspended_until && ` — jusqu'au ${formatDate(user.suspended_until)}`}
          {user.status_changed_at && ` (décidé le ${formatDate(user.status_changed_at)})`}
        </Notice>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Niveau"
          value={user.profile?.level ?? "—"}
          hint={user.profile ? `${formatNumber(user.profile.xp)} XP` : "aucun profil"}
        />
        <StatTile
          label="Quêtes"
          value={formatNumber(user.counts.quests)}
          hint={`${user.counts.questsCompleted} terminées`}
        />
        <StatTile label="Messages PNJ" value={formatNumber(user.counts.chatMessages)} />
        <StatTile
          label="Sessions actives"
          value={user.counts.activeSessions}
          tone={user.counts.activeSessions > 0 ? "ok" : "default"}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Panel title="Compte">
          <dl className="flex flex-col gap-3 text-[12px]">
            <Row label="Identifiant" value={user.id} mono />
            <Row label="Inscrit le" value={formatDate(user.created_at)} />
            <Row label="Dernière connexion" value={formatRelative(user.last_login_at)} />
            <Row label="Faction" value={user.profile?.faction ?? "—"} />
            {user.deleted_at && (
              <Row label="Supprimé le" value={formatDate(user.deleted_at)} />
            )}
          </dl>
        </Panel>

        <ModerationPanel
          userId={user.id}
          username={user.username}
          status={user.status}
          role={user.role}
          isSelf={session?.user?.id === user.id}
          deleted={Boolean(user.deleted_at)}
          hasFactors={user.factors.totpEnabled || user.factors.passkeys.length > 0}
        />
      </div>

      <Panel
        title="Authentification forte"
        subtitle="Ce que ce compte oppose à un mot de passe volé"
      >
        <div className="flex flex-col gap-4">
          <dl className="flex flex-col gap-3 text-[12px]">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[#9b9ba8]">Double authentification (TOTP)</dt>
              <dd className="flex items-center gap-3">
                <Badge tone={user.factors.totpEnabled ? "ok" : "neutral"}>
                  {user.factors.totpEnabled ? "activée" : "inactive"}
                </Badge>
                {user.factors.totpEnabled && user.factors.totpConfirmedAt && (
                  <span className="text-[11px] text-[#9b9ba8]">
                    depuis le {formatDate(user.factors.totpConfirmedAt)}
                  </span>
                )}
              </dd>
            </div>
            {user.factors.totpEnabled && (
              <Row
                label="Codes de secours restants"
                value={String(user.factors.backupCodesRemaining)}
              />
            )}
          </dl>

          {user.factors.totpEnabled && user.factors.backupCodesRemaining === 0 && (
            <Notice tone="warn">
              Plus aucun code de secours. Si ce joueur perd son authentificateur, seule une
              révocation depuis cette console lui rendra son compte.
            </Notice>
          )}

          <div className="h-px bg-[#d6af36]/10" />

          <div>
            <p className="mb-2 text-[11px] uppercase tracking-[0.2em] text-[#9b9ba8]">
              Passkeys ({user.factors.passkeys.length})
            </p>
            {user.factors.passkeys.length === 0 ? (
              <EmptyState>Aucune passkey enrôlée</EmptyState>
            ) : (
              <ul className="flex flex-col gap-2 text-[12px]">
                {user.factors.passkeys.map((passkey) => (
                  <li
                    key={passkey.id}
                    className="flex items-center justify-between gap-3 border-b border-[#ffffff]/5 pb-2"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[#eaeaea]">{passkey.name}</span>
                      {passkey.backed_up && <Badge tone="neutral">synchronisée</Badge>}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#9b9ba8]">
                      {passkey.last_used_at
                        ? `utilisée ${formatRelative(passkey.last_used_at)}`
                        : "jamais utilisée"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Quêtes récentes">
          {user.recentQuests.length === 0 ? (
            <EmptyState>Aucune quête</EmptyState>
          ) : (
            <ul className="flex flex-col gap-2 text-[12px]">
              {user.recentQuests.map((quest) => (
                <li
                  key={`${quest.quest_id}-${quest.created_at}`}
                  className="flex items-center justify-between gap-3 border-b border-[#ffffff]/5 pb-2"
                >
                  <span className="truncate text-[#eaeaea]">{quest.quest_id}</span>
                  <span className="flex shrink-0 items-center gap-3">
                    <Badge tone={quest.status === "completed" ? "ok" : "neutral"}>
                      {quest.status}
                    </Badge>
                    <span className="text-[11px] text-[#9b9ba8]">
                      {formatRelative(quest.created_at)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Derniers échanges PNJ" subtitle="20 messages les plus récents">
          {user.recentMessages.length === 0 ? (
            <EmptyState>Aucun échange</EmptyState>
          ) : (
            <ul className="flex max-h-[420px] flex-col gap-3 overflow-y-auto pr-2 text-[12px]">
              {user.recentMessages.map((message, index) => (
                <li key={`${message.created_at}-${index}`}>
                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.15em] text-[#9b9ba8]">
                    <span className={message.role === "user" ? "text-[#d6af36]" : ""}>
                      {message.role === "user" ? "Joueur" : message.npc_id}
                    </span>
                    <span>·</span>
                    <span>{formatRelative(message.created_at)}</span>
                    {message.channel && <span>· {message.channel}</span>}
                  </div>
                  <p className="mt-1 text-[#eaeaea]">{message.content}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[#9b9ba8]">{label}</dt>
      <dd className={`truncate text-right text-[#eaeaea] ${mono ? "font-mono text-[11px]" : ""}`}>
        {value}
      </dd>
    </div>
  );
}
