"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import * as api from "@/lib/auth/api";
import type { MfaStatus, PasskeySummary, TotpSetup } from "@/lib/auth/types";

/**
 * Account security: passkeys and two-factor authentication.
 *
 * Every write goes through `authedFetch`, which renews an expired access token
 * once and retries — these flows involve typing and reading from a phone, so a
 * fifteen-minute token is easily outlived.
 */
export const SecuritySettings: React.FC = () => {
  const { user, isReady, authedFetch } = useAuth();
  const router = useRouter();

  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [nextStatus, list] = await Promise.all([
      authedFetch((token) => api.getMfaStatus(token)),
      authedFetch((token) => api.listPasskeys(token)),
    ]);
    setStatus(nextStatus);
    setPasskeys(list.credentials);
  }, [authedFetch]);

  useEffect(() => {
    if (!isReady) return;
    if (!user) {
      router.replace("/login?returnTo=%2Fsettings%2Fsecurity");
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        await refresh();
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Could not load your security settings",
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isReady, user, router, refresh]);

  if (!isReady || !user) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="animate-spin" size={20} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <header>
        <span className="text-[11px] tracking-[0.35em] uppercase text-[#d6af36]">
          Account
        </span>
        <h1 className="mt-3 font-['Cinzel'] text-[32px] leading-tight text-foreground">
          Security
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Add a passkey to sign in without a password, or a second factor to
          protect the one you have.
        </p>
      </header>

      {error && <Banner tone="error">{error}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}

      <PasskeySection
        passkeys={passkeys}
        onChanged={refresh}
        onError={setError}
        onNotice={setNotice}
      />

      <TotpSection
        status={status}
        onChanged={refresh}
        onError={setError}
        onNotice={setNotice}
      />
    </div>
  );
};

// ------------------------------------------------------------------ passkeys

interface SectionProps {
  onChanged: () => Promise<void>;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
}

const PasskeySection: React.FC<SectionProps & { passkeys: PasskeySummary[] }> = ({
  passkeys,
  onChanged,
  onError,
  onNotice,
}) => {
  const { authedFetch } = useAuth();
  const [adding, setAdding] = useState(false);
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void import("@simplewebauthn/browser").then(({ browserSupportsWebAuthn }) => {
      if (!cancelled) setSupported(browserSupportsWebAuthn());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function addPasskey() {
    onError(null);
    onNotice(null);
    setAdding(true);
    try {
      const { startRegistration } = await import("@simplewebauthn/browser");

      const { options, challengeId } = await authedFetch((token) =>
        api.passkeyRegisterOptions(token),
      );
      const attestation = await startRegistration({ optionsJSON: options });

      // A readable default beats an empty name; it can be changed right after.
      const name = defaultPasskeyName();
      await authedFetch((token) =>
        api.passkeyRegisterVerify(token, challengeId, attestation, name),
      );

      await onChanged();
      onNotice("Passkey added. You can now sign in without a password.");
    } catch (err) {
      const name = (err as { name?: string })?.name;
      // The person dismissed the system prompt: not an error worth shouting about.
      if (name !== "NotAllowedError" && name !== "AbortError") {
        onError(err instanceof Error ? err.message : "Could not add that passkey");
      }
    } finally {
      setAdding(false);
    }
  }

  async function removePasskey(id: string, name: string) {
    onError(null);
    onNotice(null);
    try {
      await authedFetch((token) => api.deletePasskey(token, id));
      await onChanged();
      onNotice(`“${name}” removed.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not remove that passkey");
    }
  }

  return (
    <Panel
      icon={<KeyRound size={16} />}
      title="Passkeys"
      subtitle="Sign in with your fingerprint, face or device PIN. Nothing to type, nothing to phish."
    >
      {!supported ? (
        <p className="text-sm text-muted-foreground">
          This browser does not support passkeys.
        </p>
      ) : (
        <>
          {passkeys.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No passkey yet.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-[#d6af36]/10">
              {passkeys.map((passkey) => (
                <li
                  key={passkey.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Smartphone size={13} className="shrink-0 text-[#d6af36]/70" />
                      <span className="truncate text-sm text-foreground">
                        {passkey.name}
                      </span>
                      {passkey.backedUp && (
                        <span className="shrink-0 border border-[#d6af36]/30 px-1.5 py-0.5 text-[9px] uppercase tracking-[0.15em] text-[#d6af36]/80">
                          Synced
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Added {formatDate(passkey.createdAt)}
                      {passkey.lastUsedAt
                        ? ` · last used ${formatDate(passkey.lastUsedAt)}`
                        : " · never used"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removePasskey(passkey.id, passkey.name)}
                    aria-label={`Remove ${passkey.name}`}
                    className="shrink-0 p-2 text-muted-foreground transition-colors hover:text-[#e0556f]"
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            onClick={addPasskey}
            disabled={adding}
            className="reverse-radius-sm mt-4 flex h-11 items-center justify-center gap-2 self-start border border-[#d6af36]/40 px-5 font-['Cinzel'] text-[12px] uppercase tracking-[0.2em] text-[#d6af36] transition-colors duration-200 hover:border-[#d6af36] hover:bg-[#d6af36]/10 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Plus size={14} />
            {adding ? "Waiting…" : "Add a passkey"}
          </button>
        </>
      )}
    </Panel>
  );
};

// ---------------------------------------------------------------------- TOTP

const TotpSection: React.FC<SectionProps & { status: MfaStatus | null }> = ({
  status,
  onChanged,
  onError,
  onNotice,
}) => {
  const { authedFetch } = useAuth();
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);

  async function startSetup() {
    onError(null);
    onNotice(null);
    setBusy(true);
    try {
      setSetup(await authedFetch((token) => api.setupTotp(token)));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not start enrolment");
    } finally {
      setBusy(false);
    }
  }

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    onError(null);
    setBusy(true);
    try {
      const result = await authedFetch((token) => api.activateTotp(token, code.trim()));
      setSetup(null);
      setCode("");
      setBackupCodes(result.backupCodes);
      await onChanged();
      onNotice("Two-factor authentication is on.");
    } catch (err) {
      setCode("");
      onError(err instanceof Error ? err.message : "That code was not accepted");
    } finally {
      setBusy(false);
    }
  }

  async function disable(e: React.FormEvent) {
    e.preventDefault();
    onError(null);
    onNotice(null);
    setBusy(true);
    try {
      await authedFetch((token) => api.disableTotp(token, password));
      setPassword("");
      setDisabling(false);
      setBackupCodes(null);
      await onChanged();
      onNotice("Two-factor authentication is off.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not turn it off");
    } finally {
      setBusy(false);
    }
  }

  async function regenerate(e: React.FormEvent) {
    e.preventDefault();
    onError(null);
    onNotice(null);
    setBusy(true);
    try {
      const result = await authedFetch((token) => api.regenerateBackupCodes(token, password));
      setPassword("");
      setBackupCodes(result.backupCodes);
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not generate new codes");
    } finally {
      setBusy(false);
    }
  }

  if (backupCodes) {
    return (
      <Panel
        icon={<ShieldCheck size={16} />}
        title="Your backup codes"
        subtitle="Each one works once, and they are shown only now. Store them where you keep your passwords — on paper, or in your password manager."
      >
        <BackupCodes codes={backupCodes} />
        <button
          type="button"
          onClick={() => setBackupCodes(null)}
          className="reverse-radius-sm mt-5 h-11 self-start border border-[#d6af36] bg-[#d6af36] px-6 font-['Cinzel'] text-[12px] uppercase tracking-[0.2em] text-[#0a0a0f] transition-colors duration-200 hover:border-[#b89520] hover:bg-[#b89520]"
        >
          I have saved them
        </button>
      </Panel>
    );
  }

  return (
    <Panel
      icon={status?.totpEnabled ? <ShieldCheck size={16} /> : <ShieldOff size={16} />}
      title="Two-factor authentication"
      subtitle="A six-digit code from an authenticator app, asked for after your password."
    >
      {status?.totpEnabled ? (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="border border-[#3f7d52] bg-[#14251a] px-2.5 py-1 text-[11px] uppercase tracking-[0.15em] text-[#7fd6a0]">
              Enabled
            </span>
            <span className="text-muted-foreground">
              {status.backupCodesRemaining} backup code
              {status.backupCodesRemaining === 1 ? "" : "s"} left
            </span>
          </div>

          {status.backupCodesRemaining <= 2 && (
            <p className="mt-3 text-sm text-[#e0a355]">
              You are running low on backup codes. Generate a new set while you
              still can.
            </p>
          )}

          <form onSubmit={disabling ? disable : regenerate} className="mt-5 flex flex-col gap-3">
            <label className="flex flex-col gap-2">
              <span className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
                Confirm with your password
              </span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-11 w-full max-w-[320px] border border-[#d6af36]/30 bg-[#1a1a24] px-3.5 text-foreground outline-none transition-colors duration-200 focus:border-[#d6af36] focus:bg-[#1f1f2a]"
              />
            </label>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={busy}
                onClick={() => setDisabling(false)}
                className="reverse-radius-sm h-11 border border-[#d6af36]/40 px-5 font-['Cinzel'] text-[12px] uppercase tracking-[0.2em] text-[#d6af36] transition-colors duration-200 hover:border-[#d6af36] hover:bg-[#d6af36]/10 disabled:cursor-not-allowed disabled:opacity-60"
              >
                New backup codes
              </button>
              <button
                type="submit"
                disabled={busy}
                onClick={() => setDisabling(true)}
                className="reverse-radius-sm h-11 border border-[#7d152c]/60 px-5 font-['Cinzel'] text-[12px] uppercase tracking-[0.2em] text-[#e0556f] transition-colors duration-200 hover:border-[#7d152c] hover:bg-[#7d152c]/15 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Turn off
              </button>
            </div>
          </form>
        </>
      ) : setup ? (
        <form onSubmit={activate} className="flex flex-col gap-5">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={setup.qrCodeDataUrl}
              alt="QR code for your authenticator app"
              width={180}
              height={180}
              className="shrink-0 border border-[#d6af36]/20 bg-white p-2"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted-foreground">
                Scan this with your authenticator app, or enter the key by hand:
              </p>
              <code className="mt-2 block break-all border border-[#d6af36]/20 bg-[#1a1a24] px-3 py-2 font-mono text-xs text-[#d6af36]">
                {setup.secret}
              </code>
            </div>
          </div>

          <label className="flex flex-col gap-2">
            <span className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
              Enter the code it shows
            </span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              className="h-11 w-full max-w-[220px] border border-[#d6af36]/30 bg-[#1a1a24] px-3.5 text-center font-mono text-lg tracking-[0.4em] text-foreground outline-none transition-colors duration-200 focus:border-[#d6af36] focus:bg-[#1f1f2a]"
            />
          </label>

          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={busy}
              className="reverse-radius-sm h-11 border border-[#d6af36] bg-[#d6af36] px-6 font-['Cinzel'] text-[12px] uppercase tracking-[0.2em] text-[#0a0a0f] transition-colors duration-200 hover:border-[#b89520] hover:bg-[#b89520] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? "Checking…" : "Turn on"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSetup(null);
                setCode("");
              }}
              className="h-11 px-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={startSetup}
          disabled={busy}
          className="reverse-radius-sm h-11 self-start border border-[#d6af36]/40 px-5 font-['Cinzel'] text-[12px] uppercase tracking-[0.2em] text-[#d6af36] transition-colors duration-200 hover:border-[#d6af36] hover:bg-[#d6af36]/10 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Preparing…" : "Set up"}
        </button>
      )}
    </Panel>
  );
};

// ------------------------------------------------------------------- pieces

const BackupCodes: React.FC<{ codes: string[] }> = ({ codes }) => {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard denied: the codes are on screen anyway.
    }
  }

  return (
    <>
      <ul className="grid grid-cols-2 gap-2 font-mono text-sm text-foreground">
        {codes.map((code) => (
          <li key={code} className="border border-[#d6af36]/20 bg-[#1a1a24] px-3 py-2 text-center">
            {code}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={copy}
        className="mt-4 flex items-center gap-2 self-start text-sm text-[#d6af36] underline-offset-4 hover:underline"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? "Copied" : "Copy all"}
      </button>
    </>
  );
};

const Panel: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}> = ({ icon, title, subtitle, children }) => (
  <section className="reverse-radius bg-[#d6af36]/40 p-px">
    <div className="reverse-radius-inner flex flex-col bg-[#121218] p-6 sm:p-8">
      <div className="mb-5">
        <div className="flex items-center gap-2 text-[#d6af36]">
          {icon}
          <h2 className="font-['Cinzel'] text-[18px] text-foreground">{title}</h2>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {children}
    </div>
  </section>
);

const Banner: React.FC<{ tone: "error" | "success"; children: React.ReactNode }> = ({
  tone,
  children,
}) => (
  <div className={`reverse-radius-sm p-px ${tone === "error" ? "bg-[#7d152c]" : "bg-[#3f7d52]"}`}>
    <div
      className={`reverse-radius-sm-inner px-4 py-2.5 text-sm text-foreground ${
        tone === "error" ? "bg-[#25131c]" : "bg-[#14251a]"
      }`}
    >
      {children}
    </div>
  </div>
);

/** Something recognisable in the list — the device, not a serial number. */
function defaultPasskeyName(): string {
  if (typeof navigator === "undefined") return "Passkey";

  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone or iPad";
  if (/Android/.test(ua)) return "Android device";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows device";
  if (/Linux/.test(ua)) return "Linux device";
  return "Passkey";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
