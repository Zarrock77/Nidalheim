import Link from "next/link";
import { getAudit } from "@/lib/api";
import { Badge, EmptyState, Notice, Panel } from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const ACTION_LABELS: Record<string, string> = {
  "user.role.set": "Changement de rôle",
  "user.status.active": "Réactivation",
  "user.status.suspended": "Suspension",
  "user.status.banned": "Bannissement",
  "user.sessions.revoke": "Révocation de sessions",
  "user.password.reset": "Réinitialisation de mot de passe",
  "user.delete": "Suppression RGPD",
};

function toneOf(action: string): "ok" | "warn" | "danger" | "neutral" {
  if (action === "user.delete" || action === "user.status.banned") return "danger";
  if (action.startsWith("user.status") || action === "user.password.reset") return "warn";
  if (action === "user.status.active") return "ok";
  return "neutral";
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page: rawPage } = await searchParams;
  const page = Math.max(Number.parseInt(rawPage ?? "1", 10) || 1, 1);

  const result = await getAudit(PAGE_SIZE, (page - 1) * PAGE_SIZE).then(
    (data) => ({ ok: true as const, data }),
    (err: Error) => ({ ok: false as const, error: err.message }),
  );

  if (!result.ok) {
    return (
      <Panel title="Journal" tone="danger">
        <Notice tone="danger">Journal indisponible : {result.error}</Notice>
      </Panel>
    );
  }

  const { entries, total } = result.data;
  const lastPage = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-[22px] uppercase tracking-[0.15em] text-[#eaeaea]">
          Journal d&apos;administration
        </h1>
        <p className="mt-1.5 text-[12px] text-[#9b9ba8]">
          {formatNumber(total)} entrée{total > 1 ? "s" : ""} · toute écriture passée par cette
          console y figure
        </p>
      </div>

      <Panel>
        {entries.length === 0 ? (
          <EmptyState>Aucune action enregistrée</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[#d6af36]/15 text-left">
                  <Th>Date</Th>
                  <Th>Action</Th>
                  <Th>Cible</Th>
                  <Th>Auteur</Th>
                  <Th>Détail</Th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} className="border-b border-[#ffffff]/5 align-top">
                    <td className="px-3 py-3 whitespace-nowrap text-[#9b9ba8]">
                      {formatDate(entry.created_at)}
                    </td>
                    <td className="px-3 py-3">
                      <Badge tone={toneOf(entry.action)}>
                        {ACTION_LABELS[entry.action] ?? entry.action}
                      </Badge>
                    </td>
                    <td className="px-3 py-3">
                      {entry.target_type === "user" && entry.target_id ? (
                        <Link
                          href={`/users/${entry.target_id}`}
                          className="text-[#d6af36] hover:underline"
                        >
                          {entry.target_label ?? entry.target_id.slice(0, 8)}
                        </Link>
                      ) : (
                        <span className="text-[#9b9ba8]">{entry.target_label ?? "—"}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[#eaeaea]">
                      {entry.actor_username}
                      {entry.ip && (
                        <span className="ml-2 font-mono text-[10px] text-[#9b9ba8]">
                          {entry.ip}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[#9b9ba8]">
                      <Metadata value={entry.metadata} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {lastPage > 1 && (
        <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.2em] text-[#9b9ba8]">
          {page > 1 ? (
            <Link href={`/audit?page=${page - 1}`} className="hover:text-[#d6af36]">
              ← Précédent
            </Link>
          ) : (
            <span />
          )}
          <span>
            Page {page} / {lastPage}
          </span>
          {page < lastPage ? (
            <Link href={`/audit?page=${page + 1}`} className="hover:text-[#d6af36]">
              Suivant →
            </Link>
          ) : (
            <span />
          )}
        </div>
      )}
    </div>
  );
}

function Metadata({ value }: { value: Record<string, unknown> }) {
  const entries = Object.entries(value).filter(
    ([, item]) => item !== null && item !== undefined && item !== "",
  );

  if (entries.length === 0) return <span>—</span>;

  return (
    <span className="flex flex-col gap-0.5">
      {entries.map(([key, item]) => (
        <span key={key} className="text-[11px]">
          <span className="text-[#9b9ba8]/70">{key}</span>{" "}
          <span className="text-[#eaeaea]">{String(item)}</span>
        </span>
      ))}
    </span>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return (
    <th className="px-3 pb-3 text-[10px] font-normal uppercase tracking-[0.2em] text-[#9b9ba8]">
      {children}
    </th>
  );
}
