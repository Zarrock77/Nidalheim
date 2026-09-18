process.env.JWT_SECRET =
  process.env.JWT_SECRET || "test-secret-at-least-32-bytes-long-for-hs256";
process.env.JWT_ACCESS_TOKEN_EXPIRY = process.env.JWT_ACCESS_TOKEN_EXPIRY || "15m";
process.env.JWT_REFRESH_TOKEN_EXPIRY = process.env.JWT_REFRESH_TOKEN_EXPIRY || "7d";

// Clef dediee au chiffrement des seeds TOTP : sans elle, secretBox se rabat
// sur une derivation de JWT_SECRET et l'annonce a chaque test.
process.env.MFA_ENCRYPTION_KEY =
  process.env.MFA_ENCRYPTION_KEY ||
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
