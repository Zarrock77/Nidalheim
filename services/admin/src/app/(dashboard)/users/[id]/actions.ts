"use server";

import { revalidatePath } from "next/cache";
import { adminFetch, AdminApiError } from "@/lib/api";

export interface ModerationState {
  ok: boolean;
  message: string;
  /** Renseigné uniquement après une réinitialisation : à montrer une seule fois. */
  temporaryPassword?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Point d'entrée unique des écritures de modération. L'autorisation réelle est
 * faite par api-auth (qui relit le rôle en base) : cette action ne fait que
 * relayer la requête avec le bearer de session.
 */
export async function moderate(
  _prev: ModerationState,
  formData: FormData,
): Promise<ModerationState> {
  const id = String(formData.get("userId") ?? "");
  const intent = String(formData.get("intent") ?? "");

  if (!UUID_RE.test(id)) {
    return { ok: false, message: "Identifiant de compte invalide." };
  }

  try {
    switch (intent) {
      case "set-role": {
        const role = String(formData.get("role") ?? "");
        await adminFetch(`/admin/users/${id}/role`, {
          method: "PATCH",
          body: JSON.stringify({ role }),
        });
        revalidatePath(`/users/${id}`);
        return { ok: true, message: `Rôle changé en « ${role} ».` };
      }

      case "suspend": {
        const reason = String(formData.get("reason") ?? "").trim();
        const days = Number.parseInt(String(formData.get("days") ?? ""), 10);

        if (!reason) {
          return { ok: false, message: "Un motif est requis pour une suspension." };
        }

        const suspendedUntil =
          Number.isFinite(days) && days > 0
            ? new Date(Date.now() + days * 86_400_000).toISOString()
            : null;

        await adminFetch(`/admin/users/${id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: "suspended", reason, suspendedUntil }),
        });
        revalidatePath(`/users/${id}`);
        return {
          ok: true,
          message: suspendedUntil
            ? `Compte suspendu pour ${days} jour${days > 1 ? "s" : ""}.`
            : "Compte suspendu sans échéance.",
        };
      }

      case "ban": {
        const reason = String(formData.get("reason") ?? "").trim();
        if (!reason) {
          return { ok: false, message: "Un motif est requis pour un bannissement." };
        }

        await adminFetch(`/admin/users/${id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: "banned", reason }),
        });
        revalidatePath(`/users/${id}`);
        return { ok: true, message: "Compte banni et sessions coupées." };
      }

      case "reinstate": {
        await adminFetch(`/admin/users/${id}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: "active", reason: null }),
        });
        revalidatePath(`/users/${id}`);
        return { ok: true, message: "Sanction levée, compte réactivé." };
      }

      case "revoke-sessions": {
        const result = await adminFetch<{ revoked: number }>(
          `/admin/users/${id}/sessions/revoke`,
          { method: "POST" },
        );
        revalidatePath(`/users/${id}`);
        return {
          ok: true,
          message: `${result.revoked} session${result.revoked > 1 ? "s" : ""} révoquée${
            result.revoked > 1 ? "s" : ""
          }.`,
        };
      }

      case "revoke-mfa": {
        const result = await adminFetch<{
          totp: boolean;
          passkeys: number;
          sessionsRevoked: number;
        }>(`/admin/users/${id}/mfa`, { method: "DELETE" });

        revalidatePath(`/users/${id}`);

        const removed = [
          result.totp ? "double authentification" : null,
          result.passkeys > 0
            ? `${result.passkeys} passkey${result.passkeys > 1 ? "s" : ""}`
            : null,
        ].filter(Boolean);

        return {
          ok: true,
          message:
            removed.length === 0
              ? "Ce compte n'avait aucun facteur fort. Ses sessions ont été coupées par précaution."
              : `Retiré : ${removed.join(" et ")}. Sessions coupées. Le compte se reconnecte au mot de passe seul — dites-lui de réarmer ses facteurs.`,
        };
      }

      case "reset-password": {
        const result = await adminFetch<{ temporaryPassword: string }>(
          `/admin/users/${id}/password-reset`,
          { method: "POST" },
        );
        revalidatePath(`/users/${id}`);
        return {
          ok: true,
          message:
            "Mot de passe réinitialisé et sessions coupées. Transmettez ce secret au joueur par un canal sûr, il ne sera plus affiché.",
          temporaryPassword: result.temporaryPassword,
        };
      }

      case "delete": {
        const confirmation = String(formData.get("confirmation") ?? "").trim();
        const expected = String(formData.get("username") ?? "").trim();

        if (confirmation !== expected) {
          return {
            ok: false,
            message: "Saisissez exactement le pseudo du compte pour confirmer la suppression.",
          };
        }

        await adminFetch(`/admin/users/${id}`, { method: "DELETE" });
        revalidatePath(`/users/${id}`);
        revalidatePath("/users");
        return {
          ok: true,
          message:
            "Compte anonymisé : identifiants et historique de dialogue effacés, quêtes conservées de façon anonyme.",
        };
      }

      default:
        return { ok: false, message: "Action inconnue." };
    }
  } catch (err) {
    if (err instanceof AdminApiError) {
      return { ok: false, message: err.message };
    }
    return { ok: false, message: "L'action a échoué." };
  }
}
