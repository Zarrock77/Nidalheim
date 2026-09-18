import Link from "next/link";
import { getUsers } from "@/lib/api";
import { Badge, EmptyState, Notice, Panel } from "@/components/ui";
import { formatDate, formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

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

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{
    search?: string;
    status?: string;
    role?: string;
    includeDeleted?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const page = Math.max(Number.parseInt(params.page ?? "1", 10) || 1, 1);
  const includeDeleted = params.includeDeleted === "true";

  const result = await getUsers({
    search: params.search,
    status: params.status,
    role: params.role,
    includeDeleted,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  }).then(
    (data) => ({ ok: true as const, data }),
    (err: Error) => ({ ok: false as const, error: err.message }),
  );

  if (!result.ok) {
    return (
      <Panel title="Joueurs" tone="danger">
        <Notice tone="danger">Liste indisponible : {result.error}</Notice>
      </Panel>
    );
  }

  const { users, total } = result.data;
  const lastPage = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  const buildQuery = (overrides: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    const merged = {
      search: params.search,
      status: params.status,
      role: params.role,
      includeDeleted: includeDeleted ? "true" : undefined,
      ...overrides,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value) qs.set(key, value);
    }
    const query = qs.toString();
    return query ? `/users?${query}` : "/users";
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[22px] uppercase tracking-[0.15em] text-[#eaeaea]">
            Joueurs
          </h1>
          <p className="mt-1.5 text-[12px] text-[#9b9ba8]">
            {formatNumber(total)} compte{total > 1 ? "s" : ""}
            {includeDeleted ? " (supprimés compris)" : ""}
          </p>
        </div>

        <form method="get" className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            name="search"
            defaultValue={params.search ?? ""}
            placeholder="Pseudo ou email"
            className="h-9 w-[200px] border border-[#d6af36]/30 bg-[#1a1a24] px-3 text-[12px] text-[#eaeaea] outline-none focus:border-[#d6af36]"
          />
          <select
            name="status"
            defaultValue={params.status ?? ""}
            className="h-9 border border-[#d6af36]/30 bg-[#1a1a24] px-2 text-[12px] text-[#eaeaea] outline-none focus:border-[#d6af36]"
          >
            <option value="">Tout statut</option>
            <option value="active">Actif</option>
            <option value="suspended">Suspendu</option>
            <option value="banned">Banni</option>
          </select>
          <select
            name="role"
            defaultValue={params.role ?? ""}
            className="h-9 border border-[#d6af36]/30 bg-[#1a1a24] px-2 text-[12px] text-[#eaeaea] outline-none focus:border-[#d6af36]"
          >
            <option value="">Tout rôle</option>
            <option value="player">Joueur</option>
            <option value="admin">Admin</option>
          </select>
          <label className="flex items-center gap-2 text-[11px] text-[#9b9ba8]">
            <input
              type="checkbox"
              name="includeDeleted"
              value="true"
              defaultChecked={includeDeleted}
              className="accent-[#d6af36]"
            />
            Supprimés
          </label>
          <button
            type="submit"
            className="font-display h-9 border border-[#d6af36] bg-[#d6af36] px-4 text-[11px] uppercase tracking-[0.2em] text-[#0a0a0f] transition-colors hover:bg-[#b89520]"
          >
            Filtrer
          </button>
        </form>
      </div>

      <Panel>
        {users.length === 0 ? (
          <EmptyState>Aucun compte ne correspond</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[#d6af36]/15 text-left">
                  <Th>Pseudo</Th>
                  <Th>Email</Th>
                  <Th>Rôle</Th>
                  <Th>Statut</Th>
                  <Th>Inscrit</Th>
                  <Th>Dernière connexion</Th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr
                    key={user.id}
                    className="border-b border-[#ffffff]/5 transition-colors hover:bg-[#1a1a24]"
                  >
                    <td className="px-3 py-3">
                      <Link
                        href={`/users/${user.id}`}
                        className="text-[#d6af36] hover:underline"
                      >
                        {user.username}
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-[#9b9ba8]">{user.email}</td>
                    <td className="px-3 py-3">
                      {user.role === "admin" ? (
                        <Badge tone="warn">admin</Badge>
                      ) : (
                        <span className="text-[#9b9ba8]">joueur</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {user.deleted_at ? (
                        <Badge tone="neutral">supprimé</Badge>
                      ) : (
                        <Badge tone={STATUS_TONES[user.status] ?? "neutral"}>
                          {STATUS_LABELS[user.status] ?? user.status}
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[#9b9ba8]">{formatDate(user.created_at)}</td>
                    <td className="px-3 py-3 text-[#9b9ba8]">
                      {formatRelative(user.last_login_at)}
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
            <Link href={buildQuery({ page: String(page - 1) })} className="hover:text-[#d6af36]">
              ← Précédent
            </Link>
          ) : (
            <span />
          )}
          <span>
            Page {page} / {lastPage}
          </span>
          {page < lastPage ? (
            <Link href={buildQuery({ page: String(page + 1) })} className="hover:text-[#d6af36]">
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

function Th({ children }: { children: React.ReactNode }) {
  return (
    <th className="px-3 pb-3 text-[10px] font-normal uppercase tracking-[0.2em] text-[#9b9ba8]">
      {children}
    </th>
  );
}
