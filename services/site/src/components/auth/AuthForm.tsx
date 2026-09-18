"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { KeyRound, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { isMfaChallenge } from "@/lib/auth/types";
import type { MfaChallenge } from "@/lib/auth/types";

type Mode = "login" | "register";

interface AuthFormProps {
  mode: Mode;
  returnTo?: string;
}

function sanitizeReturnTo(rt: string | undefined): string {
  if (!rt) return "/";
  if (!rt.startsWith("/") || rt.startsWith("//")) return "/";
  return rt;
}

function withReturnTo(path: string, returnTo?: string): string {
  if (!returnTo) return path;
  return `${path}?returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * A cancelled or dismissed WebAuthn prompt throws like any other failure, but
 * the person simply changed their mind — showing them a red error would be
 * wrong.
 */
function isAbortedByUser(err: unknown): boolean {
  const name = (err as { name?: string })?.name;
  return name === "NotAllowedError" || name === "AbortError";
}

export const AuthForm: React.FC<AuthFormProps> = ({ mode, returnTo }) => {
  const { login, register, completeMfa, loginWithPasskey } = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Set once the password has been accepted but a second factor is still due.
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const [code, setCode] = useState("");

  const [passkeysSupported, setPasskeysSupported] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);

  const isLogin = mode === "login";

  useEffect(() => {
    if (!isLogin) return;
    // Feature-detected rather than assumed: the button would otherwise dead-end
    // on browsers without WebAuthn.
    let cancelled = false;
    void import("@simplewebauthn/browser").then(({ browserSupportsWebAuthn }) => {
      if (!cancelled) setPasskeysSupported(browserSupportsWebAuthn());
    });
    return () => {
      cancelled = true;
    };
  }, [isLogin]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (isLogin) {
        const result = await login(username.trim(), password);
        if (isMfaChallenge(result)) {
          setChallenge(result);
          setPassword("");
          return;
        }
      } else {
        await register(username.trim(), email.trim(), password);
      }
      router.push(sanitizeReturnTo(returnTo));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!challenge) return;

    setError(null);
    setLoading(true);
    try {
      await completeMfa(challenge, code.trim());
      router.push(sanitizeReturnTo(returnTo));
    } catch (err) {
      setCode("");
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  }

  async function onPasskey() {
    setError(null);
    setPasskeyLoading(true);
    try {
      await loginWithPasskey();
      router.push(sanitizeReturnTo(returnTo));
    } catch (err) {
      if (!isAbortedByUser(err)) {
        setError(err instanceof Error ? err.message : "Passkey sign-in failed");
      }
    } finally {
      setPasskeyLoading(false);
    }
  }

  const acceptsBackupCode = challenge?.methods.includes("backup_code") ?? false;

  return (
    <div className="reverse-radius w-full max-w-[440px] bg-[#d6af36] p-px">
      <div className="reverse-radius-inner bg-[#121218] p-8 sm:p-10">
      <div className="mb-8 text-center">
        <span className="text-[11px] tracking-[0.35em] uppercase text-[#d6af36]">
          Nidalheim
        </span>
        <div className="mt-3 flex items-center justify-center gap-3">
          <div className="h-px w-10 bg-gradient-to-r from-transparent to-[#d6af36]/50" />
          <div className="h-1.5 w-1.5 rotate-45 border border-[#d6af36]" />
          <div className="h-px w-10 bg-gradient-to-l from-transparent to-[#d6af36]/50" />
        </div>
        <h1 className="mt-4 font-['Cinzel'] text-[28px] leading-tight text-foreground">
          {challenge
            ? "One more seal"
            : isLogin
              ? "Enter the realm"
              : "Forge your path"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {challenge
            ? "Enter the code from your authenticator app."
            : isLogin
              ? "Return to your saga."
              : "Begin your story in Nidalheim."}
        </p>
      </div>

      {challenge ? (
        <form onSubmit={onVerify} className="flex flex-col gap-5">
          <label className="flex flex-col gap-2">
            <span className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
              Verification code
            </span>
            <input
              name="code"
              type="text"
              inputMode={acceptsBackupCode ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              className="h-11 w-full border border-[#d6af36]/30 bg-[#1a1a24] px-3.5 text-center font-mono text-lg tracking-[0.4em] text-foreground outline-none transition-colors duration-200 focus:border-[#d6af36] focus:bg-[#1f1f2a]"
            />
            <span className="text-[11px] text-muted-foreground">
              {acceptsBackupCode
                ? "Six digits, or one of your backup codes."
                : "Six digits from your authenticator app."}
            </span>
          </label>

          {error && <ErrorBox>{error}</ErrorBox>}

          <button
            type="submit"
            disabled={loading}
            className="reverse-radius-sm mt-2 h-12 border border-[#d6af36] bg-[#d6af36] px-6 font-['Cinzel'] text-[13px] uppercase tracking-[0.25em] text-[#0a0a0f] transition-colors duration-200 hover:bg-[#b89520] hover:border-[#b89520] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Verifying…" : "Verify"}
          </button>

          <button
            type="button"
            onClick={() => {
              setChallenge(null);
              setCode("");
              setError(null);
            }}
            className="text-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Back to sign in
          </button>
        </form>
      ) : (
        <>
          <form onSubmit={onSubmit} className="flex flex-col gap-5">
            <Field
              label="Username"
              name="username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={setUsername}
              required
              autoFocus
            />
            {!isLogin && (
              <Field
                label="Email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={setEmail}
                required
              />
            )}
            <Field
              label="Password"
              name="password"
              type="password"
              autoComplete={isLogin ? "current-password" : "new-password"}
              value={password}
              onChange={setPassword}
              required
              minLength={isLogin ? undefined : 8}
              hint={isLogin ? undefined : "At least 8 characters."}
            />

            {error && <ErrorBox>{error}</ErrorBox>}

            <button
              type="submit"
              disabled={loading}
              className="reverse-radius-sm mt-2 h-12 border border-[#d6af36] bg-[#d6af36] px-6 font-['Cinzel'] text-[13px] uppercase tracking-[0.25em] text-[#0a0a0f] transition-colors duration-200 hover:bg-[#b89520] hover:border-[#b89520] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Please wait…" : isLogin ? "Sign In" : "Create Account"}
            </button>
          </form>

          {isLogin && passkeysSupported && (
            <>
              <div className="my-6 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#d6af36]/20" />
                <span className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                  or
                </span>
                <div className="h-px flex-1 bg-[#d6af36]/20" />
              </div>

              <button
                type="button"
                onClick={onPasskey}
                disabled={passkeyLoading}
                className="reverse-radius-sm flex h-12 w-full items-center justify-center gap-2.5 border border-[#d6af36]/40 bg-transparent px-6 font-['Cinzel'] text-[13px] uppercase tracking-[0.25em] text-[#d6af36] transition-colors duration-200 hover:border-[#d6af36] hover:bg-[#d6af36]/10 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <KeyRound size={15} />
                {passkeyLoading ? "Waiting…" : "Use a passkey"}
              </button>

              <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
                <ShieldCheck size={12} className="text-[#d6af36]/70" />
                No password to steal, no code to phish.
              </p>
            </>
          )}
        </>
      )}

      {!challenge && (
        <p className="mt-8 text-center text-sm text-muted-foreground">
          {isLogin ? (
            <>
              New to Nidalheim?{" "}
              <Link
                href={withReturnTo("/register", returnTo)}
                className="text-[#d6af36] underline-offset-4 hover:underline"
              >
                Create an account
              </Link>
            </>
          ) : (
            <>
              Already a villager?{" "}
              <Link
                href={withReturnTo("/login", returnTo)}
                className="text-[#d6af36] underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            </>
          )}
        </p>
      )}
      </div>
    </div>
  );
};

const ErrorBox: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="reverse-radius-sm bg-[#7d152c] p-px">
    <div className="reverse-radius-sm-inner bg-[#25131c] px-3 py-2 text-sm text-foreground">
      {children}
    </div>
  </div>
);

interface FieldProps {
  label: string;
  name: string;
  type: string;
  autoComplete?: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  autoFocus?: boolean;
  minLength?: number;
  hint?: string;
}

const Field: React.FC<FieldProps> = ({
  label,
  name,
  type,
  autoComplete,
  value,
  onChange,
  required,
  autoFocus,
  minLength,
  hint,
}) => (
  <label className="flex flex-col gap-2">
    <span className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
      {label}
    </span>
    <input
      name={name}
      type={type}
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required={required}
      minLength={minLength}
      className="h-11 w-full border border-[#d6af36]/30 bg-[#1a1a24] px-3.5 text-foreground outline-none transition-colors duration-200 focus:border-[#d6af36] focus:bg-[#1f1f2a]"
    />
    {hint && (
      <span className="text-[11px] text-muted-foreground">{hint}</span>
    )}
  </label>
);
