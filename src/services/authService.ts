import { db } from '../db/tripsplitDb';
import {
  evaluatePasswordStrength,
  evaluateRateLimit,
  hashPassword,
  LOCKOUT_DURATION_MS,
  MAX_LOGIN_ATTEMPTS,
  MAX_REGISTER_PER_WINDOW,
  RATE_LIMIT_WINDOW_MS,
  validateEmail,
  verifyPassword,
} from '../shared/authSecurity';
import { generateLocalId } from '../shared/ids';
import type { AuthSession, LocalAccountRecord } from '../shared/types';

const D1_API_URL = (import.meta.env.VITE_D1_API_URL as string | undefined)?.replace(/\/+$/, '');

// Session bearer token lives strictly in JS memory (never persisted in localStorage/sessionStorage).
let inMemoryBearerToken: string | null = null;
let activeProfileUserId: string | null = null;

export function isD1AuthConfigured(): boolean {
  return Boolean(D1_API_URL && D1_API_URL.length > 0);
}

export function getInMemoryAccessToken(): string | null {
  return inMemoryBearerToken;
}

export class AuthRequestError extends Error {
  remainingAttempts?: number;
  retryAfterSeconds?: number;
  status?: number;

  constructor(
    message: string,
    options?: { remainingAttempts?: number; retryAfterSeconds?: number; status?: number }
  ) {
    super(message);
    this.name = 'AuthRequestError';
    this.remainingAttempts = options?.remainingAttempts;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.status = options?.status;
  }
}

interface AuthApiPayload {
  error?: string;
  remainingAttempts?: number;
  retryAfterSeconds?: number;
  token?: string;
  session?: AuthSession;
}

async function callAuthEndpoint(
  path: '/api/auth/register' | '/api/auth/login',
  body: Record<string, unknown>,
  fallbackMessage: string
): Promise<{ session: AuthSession; token: string }> {
  let res: Response;
  try {
    res = await fetch(`${D1_API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthRequestError(
      'Could not reach the D1 auth API. Check VITE_D1_API_URL and ALLOWED_ORIGIN on your Cloudflare Worker.'
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new AuthRequestError(
      res.ok
        ? 'Auth endpoint returned a web page instead of the API. Check that VITE_D1_API_URL points to your Cloudflare Worker.'
        : `Auth server returned HTTP ${res.status}. Verify your Worker is deployed and worker/schema.sql is applied to D1.`,
      { status: res.status }
    );
  }

  const data = (await res.json().catch(() => ({}))) as AuthApiPayload;
  if (!res.ok || !data.session || !data.token) {
    throw new AuthRequestError(data.error || fallbackMessage, {
      remainingAttempts: data.remainingAttempts,
      retryAfterSeconds: data.retryAfterSeconds,
      status: res.status,
    });
  }

  return { session: data.session, token: data.token };
}

/**
 * Restores non-secret session metadata from IndexedDB so an already signed-in
 * admin maintains offline local-first access. No bearer token or password is ever persisted.
 */
export async function restoreOfflineSession(): Promise<AuthSession | null> {
  try {
    const sessions = await db.sessions.toArray();
    if (sessions.length > 0) {
      const latest = sessions.sort((a, b) =>
        b.lastVerifiedAt.localeCompare(a.lastVerifiedAt)
      )[0];
      activeProfileUserId = latest.userId;
      return {
        ...latest,
        isOfflineSession: !navigator.onLine || (latest.provider === 'd1' && !inMemoryBearerToken),
      };
    }
  } catch {
    // Ignore storage read error
  }
  return null;
}

async function saveSessionMetadata(session: AuthSession): Promise<void> {
  activeProfileUserId = session.userId;
  await db.sessions.put(session);
}

export async function signOutAdmin(): Promise<void> {
  const token = inMemoryBearerToken;
  inMemoryBearerToken = null;

  if (D1_API_URL && token && navigator.onLine) {
    try {
      await fetch(`${D1_API_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // Proceed with local sign-out even if network call fails
    }
  }

  try {
    if (activeProfileUserId) {
      await db.sessions.delete(activeProfileUserId);
      activeProfileUserId = null;
    } else {
      await db.sessions.clear();
    }
  } catch {
    // Ignore
  }
}

const LOCAL_DUMMY_HASH =
  '100000$000102030405060708090a0b0c0d0e0f$0000000000000000000000000000000000000000000000000000000000000000';

async function readLocalBucket(bucketKey: string) {
  const rec = await db.local_rate_limits.get(bucketKey);
  if (!rec) return null;
  return {
    attempts: rec.attempts,
    windowStartMs: rec.windowStartMs,
    blockedUntilMs: rec.blockedUntilMs,
  };
}

async function saveLocalBucket(
  bucketKey: string,
  attempts: number,
  windowStartMs: number,
  blockedUntilMs: number | null
) {
  await db.local_rate_limits.put({ bucketKey, attempts, windowStartMs, blockedUntilMs });
}

export async function getActiveLoginLockoutSeconds(rawEmail: string): Promise<number> {
  const { email } = validateEmail(rawEmail);
  if (!email) return 0;
  const bucket = await readLocalBucket(`local_user:${email}:login`);
  if (bucket?.blockedUntilMs && bucket.blockedUntilMs > Date.now()) {
    return Math.ceil((bucket.blockedUntilMs - Date.now()) / 1000);
  }
  return 0;
}

/**
 * Registers a new admin account using Display Name + Email + Password.
 * Uses Cloudflare D1 Worker when configured & online; otherwise stores a real
 * PBKDF2-SHA256 hashed account in IndexedDB with sliding-window rate limiting.
 */
export async function registerAdminAccount(params: {
  displayName: string;
  email: string;
  password: string;
  honeypot?: string;
}): Promise<AuthSession> {
  if (params.honeypot && params.honeypot.trim().length > 0) {
    throw new AuthRequestError('Unable to create account.');
  }

  const cleanName = params.displayName.trim();
  if (cleanName.length < 2 || cleanName.length > 40) {
    throw new AuthRequestError('Display name must be between 2 and 40 characters.');
  }

  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) {
    throw new AuthRequestError(emailCheck.error || 'Enter a valid email address.');
  }

  const strength = evaluatePasswordStrength(params.password, emailCheck.email);
  if (!strength.isAcceptable) {
    throw new AuthRequestError(strength.error || 'Choose a stronger password.');
  }

  if (D1_API_URL && navigator.onLine) {
    const data = await callAuthEndpoint(
      '/api/auth/register',
      {
        displayName: cleanName,
        email: emailCheck.email,
        password: params.password,
        website: params.honeypot ?? '',
      },
      'Could not create account.'
    );
    inMemoryBearerToken = data.token;
    await saveSessionMetadata(data.session);
    return data.session;
  }

  // Local-first IndexedDB account registration with rate limiting & PBKDF2-SHA256
  const nowMs = Date.now();
  const regBucket = 'local_device:register';
  const regDecision = evaluateRateLimit({
    existing: await readLocalBucket(regBucket),
    nowMs,
    maxAttempts: MAX_REGISTER_PER_WINDOW,
    windowMs: RATE_LIMIT_WINDOW_MS,
    lockoutMs: LOCKOUT_DURATION_MS,
  });

  if (!regDecision.allowed) {
    await saveLocalBucket(
      regBucket,
      regDecision.attempts,
      regDecision.windowStartMs,
      regDecision.blockedUntilMs
    );
    throw new AuthRequestError('Too many account attempts. Please wait before trying again.', {
      retryAfterSeconds: regDecision.retryAfterSeconds,
      status: 429,
    });
  }

  const existingAccount = await db.local_accounts
    .where('email')
    .equals(emailCheck.email)
    .first();
  if (existingAccount) {
    await saveLocalBucket(regBucket, regDecision.attempts + 1, regDecision.windowStartMs, null);
    throw new AuthRequestError('An account with this email already exists.', {
      status: 409,
    });
  }

  const passwordHash = await hashPassword(params.password);
  const nowIso = new Date().toISOString();
  const userId = `usr_${generateLocalId(8)}`;

  const account: LocalAccountRecord = {
    userId,
    email: emailCheck.email,
    displayName: cleanName,
    passwordHash,
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await saveLocalBucket(regBucket, regDecision.attempts + 1, regDecision.windowStartMs, null);
  await db.local_accounts.put(account);

  const session: AuthSession = {
    userId,
    email: emailCheck.email,
    name: cleanName,
    provider: 'local',
    signedInAt: nowIso,
    lastVerifiedAt: nowIso,
    isOfflineSession: !navigator.onLine,
  };

  await saveSessionMetadata(session);
  return session;
}

/**
 * Authenticates an admin using Email + Password with brute-force rate limiting
 * and 15-minute lockout after 5 failed attempts.
 */
export async function signInWithEmailPassword(params: {
  email: string;
  password: string;
  honeypot?: string;
}): Promise<AuthSession> {
  if (params.honeypot && params.honeypot.trim().length > 0) {
    throw new AuthRequestError('Invalid email or password.', { status: 401 });
  }

  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid || !params.password) {
    throw new AuthRequestError('Invalid email or password.', { status: 401 });
  }

  if (D1_API_URL && navigator.onLine) {
    const data = await callAuthEndpoint(
      '/api/auth/login',
      {
        email: emailCheck.email,
        password: params.password,
        website: params.honeypot ?? '',
      },
      'Invalid email or password.'
    );
    inMemoryBearerToken = data.token;
    await saveSessionMetadata(data.session);
    return data.session;
  }

  // Local-first PBKDF2-SHA256 verification with sliding-window lockout
  const nowMs = Date.now();
  const userBucket = `local_user:${emailCheck.email}:login`;
  const decision = evaluateRateLimit({
    existing: await readLocalBucket(userBucket),
    nowMs,
    maxAttempts: MAX_LOGIN_ATTEMPTS,
    windowMs: RATE_LIMIT_WINDOW_MS,
    lockoutMs: LOCKOUT_DURATION_MS,
  });

  if (!decision.allowed) {
    await saveLocalBucket(
      userBucket,
      decision.attempts,
      decision.windowStartMs,
      decision.blockedUntilMs
    );
    throw new AuthRequestError(
      'Too many failed attempts. Account temporarily locked.',
      {
        remainingAttempts: 0,
        retryAfterSeconds: decision.retryAfterSeconds,
        status: 429,
      }
    );
  }

  const account = await db.local_accounts
    .where('email')
    .equals(emailCheck.email)
    .first();

  // Equalize timing when account does not exist
  const valid = account
    ? await verifyPassword(params.password, account.passwordHash)
    : await verifyPassword(params.password, LOCAL_DUMMY_HASH).then(() => false);

  if (!account || !valid) {
    const nextAttempts = decision.attempts + 1;
    const blockedUntilMs = nextAttempts >= MAX_LOGIN_ATTEMPTS ? nowMs + LOCKOUT_DURATION_MS : null;
    await saveLocalBucket(userBucket, nextAttempts, decision.windowStartMs, blockedUntilMs);

    if (account) {
      await db.local_accounts.update(account.userId, {
        failedAttempts: nextAttempts,
        lockedUntil: blockedUntilMs ? new Date(blockedUntilMs).toISOString() : null,
        updatedAt: new Date().toISOString(),
      });
    }

    const remainingAttempts = Math.max(0, MAX_LOGIN_ATTEMPTS - nextAttempts);
    throw new AuthRequestError(
      blockedUntilMs
        ? 'Too many failed attempts. Account locked for 15 minutes.'
        : 'Invalid email or password.',
      {
        remainingAttempts,
        retryAfterSeconds: blockedUntilMs ? Math.ceil(LOCKOUT_DURATION_MS / 1000) : undefined,
        status: blockedUntilMs ? 429 : 401,
      }
    );
  }

  // Successful login -> reset failure counter & lockout bucket
  await db.local_rate_limits.delete(userBucket);
  const nowIso = new Date().toISOString();
  await db.local_accounts.update(account.userId, {
    failedAttempts: 0,
    lockedUntil: null,
    updatedAt: nowIso,
  });

  const session: AuthSession = {
    userId: account.userId,
    email: account.email,
    name: account.displayName,
    provider: 'local',
    signedInAt: account.createdAt,
    lastVerifiedAt: nowIso,
    isOfflineSession: !navigator.onLine,
  };

  await saveSessionMetadata(session);
  return session;
}
