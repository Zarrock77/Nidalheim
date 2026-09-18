import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { NextResponse } from "next/server";

const AUTH_API_URL = process.env.AUTH_API_URL || "http://localhost:3001";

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
       * Connexion en deux temps de api-auth, repliee en un seul formulaire —
       * meme approche que la console d'administration.
       *
       * Sans ce second temps, un mainteneur ayant arme son TOTP recevrait un
       * challenge la ou ce code attend une session, et se retrouverait enferme
       * hors de la documentation.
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
      }
      return token;
    },
    async session({ session, token }) {
      if (token.id) session.user.id = token.id;
      session.user.role = token.role;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (session as any).accessToken = token.accessToken;
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
});
