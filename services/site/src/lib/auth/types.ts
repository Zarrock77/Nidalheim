export interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
}

export interface ApiError {
  error: string;
}

/** Full session, returned once every required factor has been verified. */
export interface AuthSuccess extends AuthTokens {
  user: AuthUser;
  /** Which factor closed the sign-in. Absent on a plain password sign-in. */
  method?: "totp" | "backup_code" | "passkey";
}

/**
 * Password accepted, second factor still missing. The `mfaToken` is not a
 * session: it only identifies this pending sign-in, and it dies after five
 * minutes or five wrong codes.
 */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
  expiresIn: number;
  methods: Array<"totp" | "backup_code">;
}

export type LoginResult = AuthSuccess | MfaChallenge;

export function isMfaChallenge(result: LoginResult): result is MfaChallenge {
  return (result as MfaChallenge).mfaRequired === true;
}

export interface MfaStatus {
  totpEnabled: boolean;
  backupCodesRemaining: number;
  passkeys: number;
}

export interface TotpSetup {
  secret: string;
  otpauthUri: string;
  /** PNG data URL, ready to drop into an `<img>`. */
  qrCodeDataUrl: string;
}

export interface PasskeySummary {
  id: string;
  name: string;
  deviceType: string | null;
  backedUp: boolean;
  transports: string[] | null;
  createdAt: string;
  lastUsedAt: string | null;
}
