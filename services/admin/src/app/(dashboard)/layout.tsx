import Link from "next/link";
import { auth } from "@/lib/auth";
import { logout } from "@/app/login/actions";
import { Nav } from "@/components/nav";
import { Notice } from "@/components/ui";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  return (
    <div className="min-h-screen">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 h-px"
        style={{
          background:
            "linear-gradient(90deg, transparent, rgba(214, 175, 54, 0.4), transparent)",
        }}
      />

      <header className="border-b border-[#d6af36]/15 bg-[#0a0a0f]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-4">
            <Link href="/" className="flex items-center gap-3">
              <span className="h-1.5 w-1.5 rotate-45 border border-[#d6af36]" aria-hidden />
              <span className="font-display text-[13px] uppercase tracking-[0.3em] text-[#d6af36]">
                Nidalheim
              </span>
            </Link>
            <span className="hidden text-[11px] uppercase tracking-[0.25em] text-[#9b9ba8] sm:inline">
              Administration
            </span>
          </div>

          <div className="flex items-center gap-4">
            <span className="text-[11px] text-[#9b9ba8]">
              {session?.user?.name}
              <span className="ml-2 border border-[#d6af36]/40 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.15em] text-[#d6af36]">
                admin
              </span>
            </span>
            <form action={logout}>
              <button
                type="submit"
                className="border border-[#9b9ba8]/30 px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] text-[#9b9ba8] transition-colors hover:border-[#d6af36] hover:text-[#d6af36]"
              >
                Quitter
              </button>
            </form>
          </div>
        </div>

        <div className="mx-auto max-w-[1400px] px-6">
          <Nav />
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] px-6 py-8">
        {session?.error === "RefreshFailed" && (
          <div className="mb-6">
            <Notice tone="danger">
              La session auprès de api-auth n&apos;a pas pu être renouvelée. Déconnectez-vous
              puis reconnectez-vous — les données affichées peuvent être incomplètes.
            </Notice>
          </div>
        )}
        {children}
      </main>

      <footer className="border-t border-[#d6af36]/10 px-6 py-6">
        <p className="mx-auto max-w-[1400px] text-[11px] text-[#9b9ba8]">
          Console en lecture seule sur l&apos;infrastructure — aucune commande n&apos;est
          exécutée sur le VPS depuis cette interface. Les actions de modération sont
          journalisées.
        </p>
      </footer>
    </div>
  );
}
