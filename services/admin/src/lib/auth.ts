import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { NextResponse } from "next/server";

const AUTH_API_URL = process.env.AUTH_API_URL || "http://localhost:3001";

// L'access token vit 15 minutes, la session NextAuth bien davantage. Sans
// rotation le dashboard se mettrait a repondre 401 au bout d'un quart d'heure,
// on rafraichit donc silencieusement un peu avant l'echeance.
const REFRESH_MARGIN_MS = 60_000;

function expiryOf(accessToken: string): number {
  try {
    const payload = JSON.parse(
      Buffer.from(accessToken.split(".")[1], "base64").toString("utf8"),
    ) as { exp?: number };
    return payload.exp ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

async function rotate(refreshToken: string) {
  const res = await fetch(`${AUTH_API_URL}/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  });

  if (!res.ok) return null;
  return (await res.json()) as { accessToken: string; refreshToken: string };
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Credentials({
      name: "Nidalheim",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        code: { label: "Code", type: "text" },
      },
      /**
       * Connexion en deux temps de api-auth, repliee en un seul formulaire.
       *
       * Le code du second facteur est saisi d'emblee plutot que demande apres
       * coup : un provider Credentials ne sait pas rendre un etat intermediaire
       * a la page sans le confondre avec un echec, et le detecter en amont
       * coûterait un second bcrypt a chaque connexion. Sur une console
       * reservee aux mainteneurs, qui savent s'ils ont arme leur TOTP, le
       * champ toujours visible est le compromis le plus honnete.
       */
      async authorize(credentials) {
        const res = await fetch(`${AUTH_API_URL}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: credentials.email,
            password: credentials.password,
          }),
        });

        if (!res.ok) {
          return null;
        }

        let data = await res.json();

        if (data.mfaRequired) {
          const code = typeof credentials.code === "string" ? credentials.code.trim() : "";
          if (!code) {
            return null;
          }

          const verified = await fetch(`${AUTH_API_URL}/mfa/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mfaToken: data.mfaToken, code }),
          });

          if (!verified.ok) {
            return null;
          }

          data = await verified.json();
        }

        return {
          id: data.user.id,
          name: data.user.username,
          email: data.user.email,
          role: data.user.role,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        };
      },
    }),
  ],
  callbacks: {
    authorized({ auth, request }) {
      if (!auth?.user) return false;
      if (auth.user.role !== "admin") {
        const url = new URL("/login?error=forbidden", request.nextUrl);
        return NextResponse.redirect(url);
      }
      return true;
    },
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.accessToken = user.accessToken;
        token.refreshToken = user.refreshToken;
        token.accessTokenExpires = expiryOf(user.accessToken ?? "");
        return token;
      }

      const expires = token.accessTokenExpires ?? 0;
      if (Date.now() < expires - REFRESH_MARGIN_MS) {
        return token;
      }

      if (!token.refreshToken) {
        return { ...token, error: "RefreshFailed" };
      }

      const rotated = await rotate(token.refreshToken);
      if (!rotated) {
        // Sanction ou revocation cote api-auth : la session doit tomber.
        return { ...token, accessToken: undefined, error: "RefreshFailed" };
      }

      return {
        ...token,
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        accessTokenExpires: expiryOf(rotated.accessToken),
        error: undefined,
      };
    },
    async session({ session, token }) {
      if (token.id) session.user.id = token.id;
      session.user.role = token.role;
      session.accessToken = token.accessToken;
      session.error = token.error;
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
});
