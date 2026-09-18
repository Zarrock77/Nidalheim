import type {
  AuthSuccess,
  AuthTokens,
  LoginResult,
  MfaStatus,
  PasskeySummary,
  TotpSetup,
} from "./types";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
} from "@simplewebauthn/browser";

const API_URL =
  process.env.NEXT_PUBLIC_API_AUTH_URL || "https://api-auth.nidalheim.com";

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const message =
      (data as { error?: string }).error || `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data as T;
}

/**
 * A correct password no longer means a session: an account with a second factor
 * gets an `MfaChallenge` back instead. Callers must narrow with `isMfaChallenge`.
 */
export async function login(
  username: string,
  password: string,
): Promise<LoginResult> {
  return request("/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

/** Second step: trade the `mfaToken` plus a TOTP or backup code for a session. */
export async function verifyMfa(
  mfaToken: string,
  code: string,
): Promise<AuthSuccess> {
  return request("/mfa/verify", {
    method: "POST",
    body: JSON.stringify({ mfaToken, code }),
  });
}

export async function register(
  username: string,
  email: string,
  password: string,
): Promise<AuthTokens> {
  return request("/register", {
    method: "POST",
    body: JSON.stringify({ username, email, password }),
  });
}

export async function logout(refreshToken: string): Promise<void> {
  await request("/logout", {
    method: "POST",
    body: JSON.stringify({ refreshToken }),
  });
}

export async function refresh(refreshToken: string): Promise<AuthTokens> {
  return request("/refresh", {
    method: "POST",
    body: JSON.stringify({ refreshToken }),
  });
}

export interface DeviceLookupInfo {
  user_code: string;
  client_name: string;
  expires_in: number;
}

export async function deviceLookup(
  accessToken: string,
  userCode: string,
): Promise<DeviceLookupInfo> {
  return request("/device/lookup", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ user_code: userCode }),
  });
}

export async function deviceApprove(
  accessToken: string,
  userCode: string,
): Promise<{ status: string }> {
  return request("/device/approve", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ user_code: userCode }),
  });
}

export async function deviceDeny(
  accessToken: string,
  userCode: string,
): Promise<{ status: string }> {
  return request("/device/deny", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ user_code: userCode }),
  });
}

// ------------------------------------------------------------ second factor

function authed(accessToken: string): HeadersInit {
  return { Authorization: `Bearer ${accessToken}` };
}

export async function getMfaStatus(accessToken: string): Promise<MfaStatus> {
  return request("/mfa/status", { method: "GET", headers: authed(accessToken) });
}

/** Starts an enrolment. Nothing is enabled until `activateTotp` succeeds. */
export async function setupTotp(accessToken: string): Promise<TotpSetup> {
  return request("/mfa/totp/setup", {
    method: "POST",
    headers: authed(accessToken),
    body: JSON.stringify({}),
  });
}

/** Returns the backup codes — the only time they are ever readable. */
export async function activateTotp(
  accessToken: string,
  code: string,
): Promise<{ enabled: boolean; backupCodes: string[] }> {
  return request("/mfa/totp/activate", {
    method: "POST",
    headers: authed(accessToken),
    body: JSON.stringify({ code }),
  });
}

export async function disableTotp(
  accessToken: string,
  password: string,
): Promise<{ enabled: boolean }> {
  return request("/mfa/totp/disable", {
    method: "POST",
    headers: authed(accessToken),
    body: JSON.stringify({ password }),
  });
}

export async function regenerateBackupCodes(
  accessToken: string,
  password: string,
): Promise<{ backupCodes: string[] }> {
  return request("/mfa/backup-codes", {
    method: "POST",
    headers: authed(accessToken),
    body: JSON.stringify({ password }),
  });
}

// ----------------------------------------------------------------- passkeys

export async function passkeyRegisterOptions(
  accessToken: string,
): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; challengeId: string }> {
  return request("/webauthn/register/options", {
    method: "POST",
    headers: authed(accessToken),
    body: JSON.stringify({}),
  });
}

export async function passkeyRegisterVerify(
  accessToken: string,
  challengeId: string,
  response: RegistrationResponseJSON,
  name: string,
): Promise<{ credential: PasskeySummary }> {
  return request("/webauthn/register/verify", {
    method: "POST",
    headers: authed(accessToken),
    body: JSON.stringify({ challengeId, response, name }),
  });
}

/** No token and no username: the browser offers whatever it holds for this domain. */
export async function passkeyLoginOptions(): Promise<{
  options: PublicKeyCredentialRequestOptionsJSON;
  challengeId: string;
}> {
  return request("/webauthn/login/options", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function passkeyLoginVerify(
  challengeId: string,
  response: AuthenticationResponseJSON,
): Promise<AuthSuccess> {
  return request("/webauthn/login/verify", {
    method: "POST",
    body: JSON.stringify({ challengeId, response }),
  });
}

export async function listPasskeys(
  accessToken: string,
): Promise<{ credentials: PasskeySummary[] }> {
  return request("/webauthn/credentials", {
    method: "GET",
    headers: authed(accessToken),
  });
}

export async function renamePasskey(
  accessToken: string,
  id: string,
  name: string,
): Promise<{ credential: PasskeySummary }> {
  return request(`/webauthn/credentials/${id}`, {
    method: "PATCH",
    headers: authed(accessToken),
    body: JSON.stringify({ name }),
  });
}

export async function deletePasskey(
  accessToken: string,
  id: string,
): Promise<{ deleted: boolean }> {
  return request(`/webauthn/credentials/${id}`, {
    method: "DELETE",
    headers: authed(accessToken),
  });
}
