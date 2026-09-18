"use client";

import { useActionState, useState } from "react";
import { moderate, type ModerationState } from "@/app/(dashboard)/users/[id]/actions";
import { Notice, Panel } from "@/components/ui";

const INITIAL: ModerationState = { ok: false, message: "" };

export function ModerationPanel({
  userId,
  username,
  status,
  role,
  isSelf,
  deleted,
  hasFactors,
}: {
  userId: string;
  username: string;
  status: string;
  role: string;
  isSelf: boolean;
  deleted: boolean;
  /** Le compte a au moins un facteur fort : sans cela, le bouton n'aurait rien à retirer. */
  hasFactors: boolean;
}) {
  const [state, formAction, pending] = useActionState(moderate, INITIAL);
  const [confirmation, setConfirmation] = useState("");

  if (deleted) {
    return (
      <Panel title="Modération">
        <Notice>
          Ce compte est supprimé. Ses données personnelles ont été effacées de façon
          irréversible : aucune action n&apos;est disponible.
        </Notice>
      </Panel>
    );
  }

  if (isSelf) {
    return (
      <Panel title="Modération">
        <Notice>
          Il s&apos;agit de votre propre compte. Les actions de modération sont refusées sur
          soi-même, ce garde-fou évite de se verrouiller hors de la console.
        </Notice>
      </Panel>
    );
  }

  const sanctioned = status !== "active";

  return (
    <Panel title="Modération" subtitle="Chaque action est inscrite au journal">
      {state.message && (
        <div className="mb-5">
          <Notice tone={state.ok ? "neutral" : "danger"}>
            {state.message}
            {state.temporaryPassword && (
              <code className="mt-3 block bg-[#0a0a0f] px-3 py-2 font-mono text-[13px] break-all text-[#d6af36] select-all">
                {state.temporaryPassword}
              </code>
            )}
          </Notice>
        </div>
      )}

      <div className="flex flex-col gap-6">
        {sanctioned ? (
          <form action={formAction} className="flex flex-col gap-3">
            <input type="hidden" name="userId" value={userId} />
            <input type="hidden" name="intent" value="reinstate" />
            <Label>Lever la sanction</Label>
            <button type="submit" disabled={pending} className={primaryButton}>
              Réactiver le compte
            </button>
          </form>
        ) : (
          <>
            <form action={formAction} className="flex flex-col gap-3">
              <input type="hidden" name="userId" value={userId} />
              <input type="hidden" name="intent" value="suspend" />
              <Label>Suspendre temporairement</Label>
              <div className="flex flex-wrap gap-2">
                <input
                  name="reason"
                  required
                  placeholder="Motif (obligatoire)"
                  className={`${input} flex-1`}
                />
                <input
                  name="days"
                  type="number"
                  min={1}
                  max={365}
                  defaultValue={7}
                  className={`${input} w-[90px]`}
                  aria-label="Durée en jours"
                />
              </div>
              <p className="text-[11px] text-[#9b9ba8]">
                La suspension se lève d&apos;elle-même à l&apos;échéance. Laisser la durée vide
                la rend indéfinie.
              </p>
              <button type="submit" disabled={pending} className={secondaryButton}>
                Suspendre
              </button>
            </form>

            <form action={formAction} className="flex flex-col gap-3">
              <input type="hidden" name="userId" value={userId} />
              <input type="hidden" name="intent" value="ban" />
              <Label>Bannir définitivement</Label>
              <input
                name="reason"
                required
                placeholder="Motif (obligatoire)"
                className={input}
              />
              <button type="submit" disabled={pending} className={dangerButton}>
                Bannir
              </button>
            </form>
          </>
        )}

        <div className="h-px bg-[#d6af36]/10" />

        <div className="flex flex-wrap gap-3">
          <form action={formAction}>
            <input type="hidden" name="userId" value={userId} />
            <input type="hidden" name="intent" value="revoke-sessions" />
            <button type="submit" disabled={pending} className={secondaryButton}>
              Révoquer les sessions
            </button>
          </form>

          <form action={formAction}>
            <input type="hidden" name="userId" value={userId} />
            <input type="hidden" name="intent" value="reset-password" />
            <button type="submit" disabled={pending} className={secondaryButton}>
              Réinitialiser le mot de passe
            </button>
          </form>

          <form action={formAction}>
            <input type="hidden" name="userId" value={userId} />
            <input type="hidden" name="intent" value="set-role" />
            <input type="hidden" name="role" value={role === "admin" ? "player" : "admin"} />
            <button type="submit" disabled={pending} className={secondaryButton}>
              {role === "admin" ? "Retirer le rôle admin" : "Promouvoir administrateur"}
            </button>
          </form>

          {hasFactors && (
            <form action={formAction}>
              <input type="hidden" name="userId" value={userId} />
              <input type="hidden" name="intent" value="revoke-mfa" />
              <button type="submit" disabled={pending} className={secondaryButton}>
                Retirer les facteurs forts
              </button>
            </form>
          )}
        </div>

        {hasFactors && (
          <p className="text-[11px] text-[#9b9ba8]">
            Retirer les facteurs forts sert au joueur qui a perdu son téléphone et épuisé
            ses codes de secours. C&apos;est aussi la manœuvre qui abaisse le plus la
            sécurité d&apos;un compte : elle coupe les sessions et ramène la connexion au
            mot de passe seul.
          </p>
        )}

        <div className="h-px bg-[#7d152c]/40" />

        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="userId" value={userId} />
          <input type="hidden" name="intent" value="delete" />
          <input type="hidden" name="username" value={username} />
          <Label tone="danger">Suppression RGPD</Label>
          <p className="text-[11px] text-[#9b9ba8]">
            Irréversible. Identifiants et historique de dialogue sont effacés ; les quêtes
            restent, détachées de toute identité. Saisissez{" "}
            <span className="text-[#e0687f]">{username}</span> pour confirmer.
          </p>
          <input
            name="confirmation"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            placeholder="Pseudo du compte"
            className={input}
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={pending || confirmation !== username}
            className={dangerButton}
          >
            Supprimer définitivement
          </button>
        </form>
      </div>
    </Panel>
  );
}

function Label({ children, tone }: { children: React.ReactNode; tone?: "danger" }) {
  return (
    <span
      className={`font-display text-[11px] uppercase tracking-[0.2em] ${
        tone === "danger" ? "text-[#e0687f]" : "text-[#9b9ba8]"
      }`}
    >
      {children}
    </span>
  );
}

const input =
  "h-9 border border-[#d6af36]/30 bg-[#1a1a24] px-3 text-[12px] text-[#eaeaea] outline-none focus:border-[#d6af36]";

const primaryButton =
  "font-display h-10 border border-[#d6af36] bg-[#d6af36] px-4 text-[11px] uppercase tracking-[0.2em] text-[#0a0a0f] transition-colors hover:bg-[#b89520] disabled:opacity-40";

const secondaryButton =
  "font-display h-10 border border-[#d6af36]/40 bg-[#1a1a24] px-4 text-[11px] uppercase tracking-[0.2em] text-[#eaeaea] transition-colors hover:border-[#d6af36] disabled:opacity-40";

const dangerButton =
  "font-display h-10 border border-[#7d152c] bg-[#25131c] px-4 text-[11px] uppercase tracking-[0.2em] text-[#e0687f] transition-colors hover:bg-[#7d152c] hover:text-[#eaeaea] disabled:opacity-40";
