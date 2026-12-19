import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  evaluateRateLimit,
  formatCountdown,
  generateOpaqueToken,
  hashPassword,
  LOCKOUT_DURATION_MS,
  MAX_LOGIN_ATTEMPTS,
  RATE_LIMIT_WINDOW_MS,
  sha256Hex,
  timingSafeEqualBytes,
  validateEmail,
  verifyPassword,
} from '../authSecurity';

describe('validateEmail', () => {
  it('normalizes uppercase input and accepts valid email addresses', () => {
    const res = validateEmail('  Trip.Admin+01@Example.COM  ');
    expect(res.valid).toBe(true);
    expect(res.email).toBe('trip.admin+01@example.com');
  });

  it('rejects empty, malformed, and overly long emails', () => {
    expect(validateEmail('').valid).toBe(false);
    expect(validateEmail('plainuser').valid).toBe(false);
    expect(validateEmail('bad space@example.com').valid).toBe(false);
    expect(validateEmail('user@domain').valid).toBe(false);
    expect(validateEmail(`${'a'.repeat(250)}@example.com`).valid).toBe(false);
  });
});

describe('evaluatePasswordStrength', () => {
  it('accepts strong unique passwords', () => {
    const res = evaluatePasswordStrength('Kaveri#2026!Trail', 'arjun@example.com');
    expect(res.isAcceptable).toBe(true);
    expect(res.score).toBe(5);
    expect(res.label).toBe('Very strong');
  });

  it('rejects weak, common, or email-containing passwords', () => {
    expect(evaluatePasswordStrength('Short1!a', 'arjun@example.com').isAcceptable).toBe(false);
    expect(evaluatePasswordStrength('lowercase123!@', 'arjun@example.com').isAcceptable).toBe(false);
    expect(evaluatePasswordStrength('Password123!', 'arjun@example.com').isAcceptable).toBe(false);
    expect(evaluatePasswordStrength('MyArjun#2026!', 'arjun@example.com').isAcceptable).toBe(false);
  });
});

describe('PBKDF2 password hashing and verification', () => {
  it('uses unique random salts and verifies accurately', async () => {
    const h1 = await hashPassword('Sahyadri#99!Pass', 10_000);
    const h2 = await hashPassword('Sahyadri#99!Pass', 10_000);
    expect(h1).not.toBe(h2);
    expect(h1.startsWith('10000$')).toBe(true);

    expect(await verifyPassword('Sahyadri#99!Pass', h1)).toBe(true);
    expect(await verifyPassword('WrongPass#99!Pass', h1)).toBe(false);
  });

  it('rejects malformed or out-of-range stored hashes', async () => {
    expect(await verifyPassword('Sahyadri#99!Pass', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('Sahyadri#99!Pass', '100$aa$bb')).toBe(false);
  });
});

describe('crypto helpers', () => {
  it('compares equal and unequal byte arrays safely', () => {
    expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('produces deterministic SHA-256 hex digests and random opaque tokens', async () => {
    const digest = await sha256Hex('tripsplit-token');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const t1 = generateOpaqueToken(32);
    const t2 = generateOpaqueToken(32);
    expect(t1).toMatch(/^[0-9a-f]{64}$/);
    expect(t1).not.toBe(t2);
  });
});

describe('evaluateRateLimit & formatCountdown', () => {
  const baseTime = 1_700_000_000_000;

  it('allows attempts below the threshold and blocks once reached', () => {
    const allowed = evaluateRateLimit({
      existing: { attempts: 3, windowStartMs: baseTime, blockedUntilMs: null },
      nowMs: baseTime + 5_000,
      maxAttempts: MAX_LOGIN_ATTEMPTS,
      windowMs: RATE_LIMIT_WINDOW_MS,
      lockoutMs: LOCKOUT_DURATION_MS,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.remainingAttempts).toBe(2);

    const blocked = evaluateRateLimit({
      existing: { attempts: MAX_LOGIN_ATTEMPTS, windowStartMs: baseTime, blockedUntilMs: null },
      nowMs: baseTime + 5_000,
      maxAttempts: MAX_LOGIN_ATTEMPTS,
      windowMs: RATE_LIMIT_WINDOW_MS,
      lockoutMs: LOCKOUT_DURATION_MS,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.remainingAttempts).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(Math.ceil(LOCKOUT_DURATION_MS / 1000));
  });

  it('enforces active lockout countdown and resets after window expires', () => {
    const locked = evaluateRateLimit({
      existing: {
        attempts: MAX_LOGIN_ATTEMPTS,
        windowStartMs: baseTime,
        blockedUntilMs: baseTime + 125_000,
      },
      nowMs: baseTime + 5_000,
      maxAttempts: MAX_LOGIN_ATTEMPTS,
      windowMs: RATE_LIMIT_WINDOW_MS,
      lockoutMs: LOCKOUT_DURATION_MS,
    });
    expect(locked.allowed).toBe(false);
    expect(locked.retryAfterSeconds).toBe(120);
    expect(formatCountdown(locked.retryAfterSeconds)).toBe('2:00');

    const reset = evaluateRateLimit({
      existing: {
        attempts: MAX_LOGIN_ATTEMPTS,
        windowStartMs: baseTime,
        blockedUntilMs: baseTime + 10_000,
      },
      nowMs: baseTime + RATE_LIMIT_WINDOW_MS + 1_000,
      maxAttempts: MAX_LOGIN_ATTEMPTS,
      windowMs: RATE_LIMIT_WINDOW_MS,
      lockoutMs: LOCKOUT_DURATION_MS,
    });
    expect(reset.allowed).toBe(true);
    expect(reset.attempts).toBe(0);
    expect(reset.remainingAttempts).toBe(MAX_LOGIN_ATTEMPTS);
  });

  it('formats countdown timers cleanly', () => {
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(65)).toBe('1:05');
    expect(formatCountdown(900)).toBe('15:00');
    expect(formatCountdown(-12)).toBe('0:00');
  });
});
