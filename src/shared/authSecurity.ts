/**
 * Shared security utilities for Login ID / Password authentication.
 * Uses Web Crypto API (PBKDF2-SHA256 + CSPRNG + constant-time compare),
 * so the exact same cryptographic logic runs in Cloudflare Workers, browsers, and Vitest.
 */

export const PBKDF2_ITERATIONS = 100_000;
export const MAX_LOGIN_ATTEMPTS = 5;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_REGISTER_PER_WINDOW = 5;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const COMMON_WEAK_PASSWORDS = new Set([
  'password123!',
  'password1234',
  'qwerty12345!',
  'admin123456!',
  'welcome1234!',
  '1234567890ab',
  'tripsplit123',
  'letmein1234!',
]);

export interface PasswordStrengthResult {
  score: number; // 0 to 5
  label: 'Very weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  isAcceptable: boolean;
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasNumber: boolean;
    hasSymbol: boolean;
    notCommon: boolean;
  };
  error?: string;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateEmail(raw: string): { valid: boolean; email: string; error?: string } {
  const email = normalizeEmail(raw);
  if (!email) {
    return { valid: false, email, error: 'Enter your email address.' };
  }
  if (email.length > 254) {
    return { valid: false, email, error: 'Email address is too long.' };
  }
  if (!EMAIL_REGEX.test(email)) {
    return { valid: false, email, error: 'Enter a valid email address (e.g., name@example.com).' };
  }
  return { valid: true, email };
}

export function evaluatePasswordStrength(password: string, email = ''): PasswordStrengthResult {
  const normalizedEmail = normalizeEmail(email);
  const localPart = normalizedEmail.split('@')[0] || '';
  const lowerPassword = password.toLowerCase();
  const containsEmail =
    (normalizedEmail.length > 0 && lowerPassword.includes(normalizedEmail)) ||
    (localPart.length >= 3 && lowerPassword.includes(localPart));

  const checks = {
    minLength: password.length >= 10 && password.length <= 128,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /[0-9]/.test(password),
    hasSymbol: /[^A-Za-z0-9]/.test(password),
    notCommon: !COMMON_WEAK_PASSWORDS.has(lowerPassword) && !containsEmail,
  };

  let score = 0;
  if (checks.minLength) score++;
  if (checks.hasUpper) score++;
  if (checks.hasLower) score++;
  if (checks.hasNumber) score++;
  if (checks.hasSymbol) score++;
  if (!checks.notCommon) score = Math.min(score, 1);

  const isAcceptable =
    checks.minLength &&
    checks.hasUpper &&
    checks.hasLower &&
    checks.hasNumber &&
    checks.hasSymbol &&
    checks.notCommon;

  let label: PasswordStrengthResult['label'] = 'Very weak';
  if (score === 5) label = 'Very strong';
  else if (score === 4) label = 'Strong';
  else if (score === 3) label = 'Fair';
  else if (score === 2) label = 'Weak';

  let error: string | undefined;
  if (!checks.minLength) error = 'Password must be between 10 and 128 characters.';
  else if (!checks.hasUpper || !checks.hasLower) error = 'Include both uppercase and lowercase letters.';
  else if (!checks.hasNumber) error = 'Include at least one number.';
  else if (!checks.hasSymbol) error = 'Include at least one special character (e.g., !@#$%).';
  else if (!checks.notCommon) error = 'Avoid common passwords or your email address.';

  return { score, label, isAcceptable, checks, error };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Hashes a password with PBKDF2-SHA256 using a unique random 16-byte salt.
 * Format: `iterations$saltHex$hashHex`
 */
export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `${iterations}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derivedBits))}`;
}

/**
 * Verifies a password against a stored `iterations$saltHex$hashHex` digest
 * using constant-time byte comparison.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const iterations = Number(parts[0]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
    return false;
  }
  const salt = hexToBytes(parts[1]);
  const expectedHash = hexToBytes(parts[2]);
  if (salt.length < 16 || expectedHash.length !== 32) return false;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return timingSafeEqualBytes(new Uint8Array(derivedBits), expectedHash);
}

export interface RateLimitDecision {
  allowed: boolean;
  attempts: number;
  remainingAttempts: number;
  windowStartMs: number;
  blockedUntilMs: number | null;
  retryAfterSeconds: number;
}

/**
 * Pure sliding-window rate-limit check helper shared across D1 Worker and local auth.
 */
export function evaluateRateLimit(params: {
  existing?: { attempts: number; windowStartMs: number; blockedUntilMs: number | null } | null;
  nowMs: number;
  maxAttempts: number;
  windowMs: number;
  lockoutMs: number;
}): RateLimitDecision {
  const { existing, nowMs, maxAttempts, windowMs, lockoutMs } = params;

  if (existing?.blockedUntilMs && existing.blockedUntilMs > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.blockedUntilMs - nowMs) / 1000));
    return {
      allowed: false,
      attempts: existing.attempts,
      remainingAttempts: 0,
      windowStartMs: existing.windowStartMs,
      blockedUntilMs: existing.blockedUntilMs,
      retryAfterSeconds,
    };
  }

  const windowExpired = !existing || nowMs - existing.windowStartMs >= windowMs;
  const attempts = windowExpired ? 0 : existing.attempts;
  const windowStartMs = windowExpired ? nowMs : existing.windowStartMs;

  if (attempts >= maxAttempts) {
    const blockedUntilMs = nowMs + lockoutMs;
    return {
      allowed: false,
      attempts,
      remainingAttempts: 0,
      windowStartMs,
      blockedUntilMs,
      retryAfterSeconds: Math.ceil(lockoutMs / 1000),
    };
  }

  return {
    allowed: true,
    attempts,
    remainingAttempts: Math.max(0, maxAttempts - attempts),
    windowStartMs,
    blockedUntilMs: null,
    retryAfterSeconds: 0,
  };
}

export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
