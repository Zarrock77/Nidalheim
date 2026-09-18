import Link from "next/link";
import { auth } from "@/lib/auth";
import { logout } from "@/app/login/actions";
import { Nav } from "@/components/nav";
import { Notice, Panel } from "@/components/ui";
import { getMe, AdminApiError, ADMIN_MFA_ERROR_CODE } from "@/lib/api";

/** Le site porte les réglages de sécurité ; la console ne sait pas les éditer. */
const SITE_URL = process.env.SITE_URL || "https://www.nidalheim.com";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  /**
   * Une seule requête sentinelle plutôt que de laisser chaque page échouer
   * séparément : un admin sans facteur fort verrait autrement une console
   * criblée d'erreurs, sans jamais apprendre ce qu'on attend de lui.
   *
   * Les autres erreurs sont laissées aux pages, qui savent les présenter dans
   * leur contexte.
   */
  let needsSecondFactor = false;
  try {
    await getMe();
  } catch (err) {
    needsSecondFactor =
      err instanceof AdminApiError && err.code === ADMIN_MFA_ERROR_CODE;
  }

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

        {!needsSecondFactor && (
          <div className="mx-auto max-w-[1400px] px-6">
            <Nav />
          </div>
        )}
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
        {needsSecondFactor ? <SecondFactorRequired /> : children}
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

/**
 * Écran opposé à un administrateur qui n'a pas encore de facteur fort.
 *
 * Il dit où aller plutôt que de se contenter de refuser : l'enrôlement se fait
 * sur le site, la console ne sait pas éditer les réglages de sécurité. Rien
 * n'est définitivement fermé — c'est une porte à ouvrir, pas un mur.
 */
function SecondFactorRequired() {
  return (
    <Panel title="Double authentification requise" tone="danger">
      <div className="flex flex-col gap-4 text-[13px] text-[#eaeaea]">
        <p>
          Cette console permet de bannir des comptes, de réinitialiser des mots de passe
          et de lire les échanges des joueurs. Un mot de passe seul n&apos;y donne plus
          accès.
        </p>
        <p className="text-[#9b9ba8]">
          Activez une <strong className="text-[#eaeaea]">passkey</strong> ou la{" "}
          <strong className="text-[#eaeaea]">double authentification</strong> sur votre
          compte, puis rechargez cette page. L&apos;une ou l&apos;autre suffit.
        </p>

        <a
          href={`${SITE_URL}/settings/security`}
          target="_blank"
          rel="noreferrer"
          className="reverse-radius-sm font-display inline-flex h-11 w-fit items-center border border-[#d6af36] bg-[#d6af36] px-5 text-[12px] uppercase tracking-[0.2em] text-[#0a0a0f] transition-colors hover:border-[#b89520] hover:bg-[#b89520]"
        >
          Régler ma sécurité
        </a>

        <p className="border-t border-[#d6af36]/10 pt-4 text-[11px] text-[#9b9ba8]">
          Plus aucun administrateur ne peut s&apos;enrôler — site indisponible, par
          exemple ? La variable <code className="text-[#d6af36]">ADMIN_MFA_REQUIRED</code>{" "}
          d&apos;<code className="text-[#d6af36]">api-auth</code>, mise à{" "}
          <code className="text-[#d6af36]">false</code>, lève cette exigence le temps de
          rétablir la situation.
        </p>
      </div>
    </Panel>
  );
}
