/**
 * Cloudflare Worker API for TripSplit
 * - D1-backed Email / Password authentication (PBKDF2-SHA256 + opaque hashed session tokens)
 * - IP + Email sliding-window rate limiting and 15-minute brute-force account lockout
 * - Read-only public Web Viewer endpoint
 * - Authenticated batch sync with strict per-owner isolation
 *
 * Local testing:
 *   npx wrangler d1 execute tripspilt --local --file=worker/schema.sql
 *   npx wrangler dev worker/index.ts
 */

import {
  evaluatePasswordStrength,
  evaluateRateLimit,
  generateOpaqueToken,
  hashPassword,
  LOCKOUT_DURATION_MS,
  MAX_LOGIN_ATTEMPTS,
  MAX_REGISTER_PER_WINDOW,
  RATE_LIMIT_WINDOW_MS,
  sha256Hex,
  validateEmail,
  verifyPassword,
} from '../src/shared/authSecurity';

export interface D1DatabaseLike {
  prepare(sql: string): {
    bind(...args: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      run(): Promise<{ success: boolean }>;
    };
  };
}

export interface Env {
  DB: D1DatabaseLike;
  ALLOWED_ORIGIN?: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_REQUEST_BODY_BYTES = 256 * 1024;
const IP_LOGIN_MAX_ATTEMPTS = 10;

// Pre-computed dummy PBKDF2 hash used only to equalize timing when an email does not exist
const DUMMY_PASSWORD_HASH =
  '100000$000102030405060708090a0b0c0d0e0f$0000000000000000000000000000000000000000000000000000000000000000';

function makeViewerCode(tripName: string): string {
  const prefix = (tripName.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3) || 'TRP').padEnd(3, 'X');
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

function makeUserId(): string {
  return `usr_${generateOpaqueToken(8)}`;
}

function resolveAllowedOrigin(request: Request, env: Env, allowPublicWildcard: boolean): string | null {
  const reqOrigin = request.headers.get('Origin');
  const configured = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (reqOrigin && configured.includes(reqOrigin)) {
    return reqOrigin;
  }
  if (configured.length > 0 && !reqOrigin) {
    return configured[0];
  }
  return allowPublicWildcard ? '*' : null;
}

function securityHeaders(
  request: Request,
  env: Env,
  options?: { allowPublicCors?: boolean; noStore?: boolean; retryAfterSeconds?: number }
): HeadersInit {
  const origin = resolveAllowedOrigin(request, env, Boolean(options?.allowPublicCors));
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Vary': 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
  }
  if (options?.noStore) {
    headers['Cache-Control'] = 'no-store';
  }
  if (options?.retryAfterSeconds) {
    headers['Retry-After'] = String(options.retryAfterSeconds);
  }
  return headers;
}

function json(
  request: Request,
  env: Env,
  body: unknown,
  status = 200,
  options?: { allowPublicCors?: boolean; noStore?: boolean; retryAfterSeconds?: number }
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...securityHeaders(request, env, options),
    },
  });
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded) return forwarded.split(',')[0].trim();
  return 'unknown';
}

async function readRateLimitBucket(env: Env, bucketKey: string) {
  const row = await env.DB.prepare(
    'SELECT attempts, window_start_ms, blocked_until_ms FROM auth_rate_limits WHERE bucket_key = ?'
  )
    .bind(bucketKey)
    .first<{ attempts: number; window_start_ms: number; blocked_until_ms: number | null }>();

  if (!row) return null;
  return {
    attempts: row.attempts,
    windowStartMs: row.window_start_ms,
    blockedUntilMs: row.blocked_until_ms,
  };
}

async function saveRateLimitBucket(
  env: Env,
  bucketKey: string,
  attempts: number,
  windowStartMs: number,
  blockedUntilMs: number | null
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO auth_rate_limits (bucket_key, attempts, window_start_ms, blocked_until_ms)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(bucket_key) DO UPDATE SET
       attempts = excluded.attempts,
       window_start_ms = excluded.window_start_ms,
       blocked_until_ms = excluded.blocked_until_ms`
  )
    .bind(bucketKey, attempts, windowStartMs, blockedUntilMs)
    .run();
}

async function clearRateLimitBucket(env: Env, bucketKey: string): Promise<void> {
  await env.DB.prepare('DELETE FROM auth_rate_limits WHERE bucket_key = ?').bind(bucketKey).run();
}

async function createSessionToken(env: Env, userId: string): Promise<{ token: string; expiresAt: string }> {
  const token = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  await env.DB.prepare(
    `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, NULL)`
  )
    .bind(tokenHash, userId, now.toISOString(), expiresAt)
    .run();

  return { token, expiresAt };
}

async function verifySessionBearer(
  request: Request,
  env: Env
): Promise<{ userId: string; email: string; displayName: string; tokenHash: string } | null> {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const rawToken = auth.slice(7).trim();
  if (!rawToken || rawToken.length < 32) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT s.user_id, s.expires_at, s.revoked_at, u.email, u.display_name
     FROM auth_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? LIMIT 1`
  )
    .bind(tokenHash)
    .first<{
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
      email: string;
      display_name: string;
    }>();

  if (!row || row.revoked_at) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;

  return {
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    tokenHash,
  };
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentLen = Number(request.headers.get('Content-Length') || '0');
  if (contentLen > MAX_REQUEST_BODY_BYTES) return null;
  try {
    const text = await request.text();
    if (text.length > MAX_REQUEST_BODY_BYTES) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 1_000_000_000_00;
}

function isSafeString(val: unknown, maxLen = 200): val is string {
  return typeof val === 'string' && val.length <= maxLen;
}

function mapTripRow(trip: Record<string, unknown>, sanitizeOwner = false) {
  return {
    id: trip.id,
    ownerId: sanitizeOwner ? '' : trip.owner_id,
    name: trip.name,
    currency: trip.currency,
    viewerCode: trip.viewer_code,
    viewerCodeVerifiedRemote: Boolean(trip.viewer_code),
    startDate: trip.start_date,
    icon: trip.icon,
    createdAt: trip.created_at,
    updatedAt: trip.updated_at,
    syncStatus: 'synced' as const,
    version: trip.version,
  };
}

function mapMemberRow(m: Record<string, unknown>, sanitizeOwner = false) {
  return {
    id: m.id,
    tripId: m.trip_id,
    ownerId: sanitizeOwner ? '' : m.owner_id,
    name: m.name,
    avatarTone: m.avatar_tone,
    isActive: Boolean(m.is_active),
    joinedAt: m.joined_at,
    updatedAt: m.updated_at,
    syncStatus: 'synced' as const,
  };
}

function mapExpenseRow(e: Record<string, unknown>, sanitizeOwner = false) {
  return {
    id: e.id,
    tripId: e.trip_id,
    ownerId: sanitizeOwner ? '' : e.owner_id,
    title: e.title,
    totalAmountMinor: e.total_amount_minor,
    date: e.date,
    category: e.category,
    splitMode: e.split_mode,
    payers: safeJsonParse(e.payers_json, []),
    items: e.items_json ? safeJsonParse(e.items_json, undefined) : undefined,
    notes: e.notes ?? undefined,
    createdBy: sanitizeOwner ? '' : e.created_by,
    createdAt: e.created_at,
    updatedAt: e.updated_at,
    syncStatus: 'synced' as const,
    version: e.version,
  };
}

function mapParticipantRow(p: Record<string, unknown>) {
  return {
    id: p.id,
    tripId: p.trip_id,
    expenseId: p.expense_id,
    memberId: p.member_id,
    isSelected: Boolean(p.is_selected),
    shareAmountMinor: p.share_amount_minor,
    percentBps: p.percent_bps ?? undefined,
    updatedAt: p.updated_at,
    syncStatus: 'synced' as const,
  };
}

function mapSettlementRow(s: Record<string, unknown>, sanitizeOwner = false) {
  return {
    id: s.id,
    tripId: s.trip_id,
    ownerId: sanitizeOwner ? '' : s.owner_id,
    fromMemberId: s.from_member_id,
    toMemberId: s.to_member_id,
    amountMinor: s.amount_minor,
    note: s.note,
    paidAt: s.paid_at,
    createdBy: sanitizeOwner ? '' : s.created_by,
    syncStatus: 'synced' as const,
  };
}

function mapAuditLogRow(l: Record<string, unknown>, sanitizeOwner = false) {
  return {
    id: l.id,
    tripId: l.trip_id,
    ownerId: sanitizeOwner ? '' : l.owner_id,
    timestamp: l.timestamp,
    userId: sanitizeOwner ? '' : l.user_id,
    userName: l.user_name,
    actionType: l.action_type,
    targetType: l.target_type,
    targetId: l.target_id,
    summary: l.summary,
    previousValue: sanitizeOwner ? null : l.previous_value_json ? safeJsonParse(l.previous_value_json, null) : null,
    newValue: sanitizeOwner ? null : l.new_value_json ? safeJsonParse(l.new_value_json, null) : null,
    syncStatus: 'synced' as const,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const isPublicRoute = url.pathname.startsWith('/api/viewer/') || url.pathname === '/api/health';

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: securityHeaders(request, env, { allowPublicCors: isPublicRoute }),
      });
    }

    try {

    // ------------------------------------------------------------------
    // 0. Health check (verifies Worker + D1 connectivity & schema)
    // ------------------------------------------------------------------
    if (url.pathname === '/api/health' && request.method === 'GET') {
      await env.DB.prepare('SELECT id FROM trips LIMIT ?').bind(1).all();
      return json(request, env, { ok: true, db: 'connected' }, 200, {
        allowPublicCors: true,
        noStore: true,
      });
    }

    // ------------------------------------------------------------------
    // 1. Auth: Create Account (D1 PBKDF2-SHA256 + IP rate limit)
    // ------------------------------------------------------------------
    if (url.pathname === '/api/auth/register' && request.method === 'POST') {
      const ip = getClientIp(request);
      const ipBucket = `ip:${ip}:register`;
      const nowMs = Date.now();
      const existingRate = await readRateLimitBucket(env, ipBucket);
      const decision = evaluateRateLimit({
        existing: existingRate,
        nowMs,
        maxAttempts: MAX_REGISTER_PER_WINDOW,
        windowMs: RATE_LIMIT_WINDOW_MS,
        lockoutMs: LOCKOUT_DURATION_MS,
      });

      if (!decision.allowed) {
        await saveRateLimitBucket(
          env,
          ipBucket,
          decision.attempts,
          decision.windowStartMs,
          decision.blockedUntilMs
        );
        return json(
          request,
          env,
          {
            error: `Too many account requests. Please wait ${decision.retryAfterSeconds} seconds.`,
            retryAfterSeconds: decision.retryAfterSeconds,
          },
          429,
          { noStore: true, retryAfterSeconds: decision.retryAfterSeconds }
        );
      }

      const body = await parseJsonBody(request);
      if (!body) {
        return json(request, env, { error: 'Invalid request body.' }, 400, { noStore: true });
      }

      // Honeypot bot check
      if (typeof body.website === 'string' && body.website.trim().length > 0) {
        return json(request, env, { error: 'Unable to create account.' }, 400, { noStore: true });
      }

      const emailCheck = validateEmail(String(body.email ?? ''));
      if (!emailCheck.valid) {
        return json(request, env, { error: emailCheck.error }, 400, { noStore: true });
      }

      const displayName = String(body.displayName ?? '').trim();
      if (displayName.length < 2 || displayName.length > 40) {
        return json(
          request,
          env,
          { error: 'Display name must be between 2 and 40 characters.' },
          400,
          { noStore: true }
        );
      }

      const password = String(body.password ?? '');
      const strength = evaluatePasswordStrength(password, emailCheck.email);
      if (!strength.isAcceptable) {
        return json(
          request,
          env,
          { error: strength.error || 'Password does not meet security requirements.' },
          400,
          { noStore: true }
        );
      }

      await saveRateLimitBucket(env, ipBucket, decision.attempts + 1, decision.windowStartMs, null);

      const passwordHash = await hashPassword(password);
      const userId = makeUserId();
      const nowIso = new Date().toISOString();

      try {
        await env.DB.prepare(
          `INSERT INTO users (id, email, display_name, password_hash, failed_attempts, locked_until, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`
        )
          .bind(userId, emailCheck.email, displayName, passwordHash, nowIso, nowIso)
          .run();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/UNIQUE constraint failed/i.test(msg)) {
          return json(
            request,
            env,
            { error: 'An account with this email already exists.' },
            409,
            { noStore: true }
          );
        }
        return json(
          request,
          env,
          {
            error:
              'Database schema is out of date. Run worker/schema.sql against your Cloudflare D1 database and try again.',
          },
          500,
          { noStore: true }
        );
      }

      const { token, expiresAt } = await createSessionToken(env, userId);

      return json(
        request,
        env,
        {
          token,
          expiresAt,
          session: {
            userId,
            email: emailCheck.email,
            name: displayName,
            provider: 'd1',
            signedInAt: nowIso,
            lastVerifiedAt: nowIso,
            isOfflineSession: false,
          },
        },
        201,
        { noStore: true }
      );
    }

    // ------------------------------------------------------------------
    // 2. Auth: Sign In (Dual IP + Email rate limit + 15-min lockout)
    // ------------------------------------------------------------------
    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      const ip = getClientIp(request);
      const nowMs = Date.now();
      const ipBucket = `ip:${ip}:login`;
      const ipRate = await readRateLimitBucket(env, ipBucket);
      const ipDecision = evaluateRateLimit({
        existing: ipRate,
        nowMs,
        maxAttempts: IP_LOGIN_MAX_ATTEMPTS,
        windowMs: RATE_LIMIT_WINDOW_MS,
        lockoutMs: LOCKOUT_DURATION_MS,
      });

      if (!ipDecision.allowed) {
        await saveRateLimitBucket(
          env,
          ipBucket,
          ipDecision.attempts,
          ipDecision.windowStartMs,
          ipDecision.blockedUntilMs
        );
        return json(
          request,
          env,
          {
            error: 'Too many login attempts from this network. Please try again later.',
            retryAfterSeconds: ipDecision.retryAfterSeconds,
          },
          429,
          { noStore: true, retryAfterSeconds: ipDecision.retryAfterSeconds }
        );
      }

      const body = await parseJsonBody(request);
      if (!body) {
        return json(request, env, { error: 'Invalid request body.' }, 400, { noStore: true });
      }

      if (typeof body.website === 'string' && body.website.trim().length > 0) {
        return json(request, env, { error: 'Invalid email or password.' }, 401, { noStore: true });
      }

      const emailCheck = validateEmail(String(body.email ?? ''));
      const password = String(body.password ?? '');
      if (!emailCheck.valid || !password || password.length > 128) {
        return json(request, env, { error: 'Invalid email or password.' }, 401, { noStore: true });
      }

      const userBucket = `user:${emailCheck.email}:login`;
      const userRate = await readRateLimitBucket(env, userBucket);
      const userDecision = evaluateRateLimit({
        existing: userRate,
        nowMs,
        maxAttempts: MAX_LOGIN_ATTEMPTS,
        windowMs: RATE_LIMIT_WINDOW_MS,
        lockoutMs: LOCKOUT_DURATION_MS,
      });

      if (!userDecision.allowed) {
        await saveRateLimitBucket(
          env,
          userBucket,
          userDecision.attempts,
          userDecision.windowStartMs,
          userDecision.blockedUntilMs
        );
        return json(
          request,
          env,
          {
            error: `Account temporarily locked after too many failed attempts. Try again in ${Math.ceil(userDecision.retryAfterSeconds / 60)} min.`,
            retryAfterSeconds: userDecision.retryAfterSeconds,
          },
          429,
          { noStore: true, retryAfterSeconds: userDecision.retryAfterSeconds }
        );
      }

      const user = await env.DB.prepare(
        'SELECT id, email, display_name, password_hash, failed_attempts, locked_until FROM users WHERE email = ? LIMIT 1'
      )
        .bind(emailCheck.email)
        .first<{
          id: string;
          email: string;
          display_name: string;
          password_hash: string;
          failed_attempts: number;
          locked_until: string | null;
        }>();

      // Equalize timing even when account is absent
      const validPassword = user
        ? await verifyPassword(password, user.password_hash)
        : await verifyPassword(password, DUMMY_PASSWORD_HASH).then(() => false);

      if (!user || !validPassword) {
        const nextIpAttempts = ipDecision.attempts + 1;
        const nextUserAttempts = userDecision.attempts + 1;
        const userBlockedUntil =
          nextUserAttempts >= MAX_LOGIN_ATTEMPTS ? nowMs + LOCKOUT_DURATION_MS : null;
        const ipBlockedUntil =
          nextIpAttempts >= IP_LOGIN_MAX_ATTEMPTS ? nowMs + LOCKOUT_DURATION_MS : null;

        await Promise.all([
          saveRateLimitBucket(env, ipBucket, nextIpAttempts, ipDecision.windowStartMs, ipBlockedUntil),
          saveRateLimitBucket(env, userBucket, nextUserAttempts, userDecision.windowStartMs, userBlockedUntil),
        ]);

        if (user) {
          await env.DB.prepare(
            'UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?'
          )
            .bind(
              nextUserAttempts,
              userBlockedUntil ? new Date(userBlockedUntil).toISOString() : null,
              new Date().toISOString(),
              user.id
            )
            .run();
        }

        const remaining = Math.max(0, MAX_LOGIN_ATTEMPTS - nextUserAttempts);
        return json(
          request,
          env,
          {
            error:
              userBlockedUntil
                ? 'Too many failed attempts. Account locked for 15 minutes.'
                : 'Invalid email or password.',
            remainingAttempts: remaining,
            retryAfterSeconds: userBlockedUntil ? Math.ceil(LOCKOUT_DURATION_MS / 1000) : undefined,
          },
          userBlockedUntil ? 429 : 401,
          {
            noStore: true,
            retryAfterSeconds: userBlockedUntil ? Math.ceil(LOCKOUT_DURATION_MS / 1000) : undefined,
          }
        );
      }

      // Successful login -> reset rate-limit counters and issue opaque bearer token
      const nowIso = new Date().toISOString();
      await Promise.all([
        clearRateLimitBucket(env, userBucket),
        env.DB.prepare(
          'UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
        )
          .bind(nowIso, user.id)
          .run(),
      ]);

      const { token, expiresAt } = await createSessionToken(env, user.id);

      return json(
        request,
        env,
        {
          token,
          expiresAt,
          session: {
            userId: user.id,
            email: user.email,
            name: user.display_name,
            provider: 'd1',
            signedInAt: nowIso,
            lastVerifiedAt: nowIso,
            isOfflineSession: false,
          },
        },
        200,
        { noStore: true }
      );
    }

    // ------------------------------------------------------------------
    // 3. Auth: Logout (server-side session revocation)
    // ------------------------------------------------------------------
    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      const user = await verifySessionBearer(request, env);
      if (user) {
        await env.DB.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ?')
          .bind(new Date().toISOString(), user.tokenHash)
          .run();
      }
      return json(request, env, { ok: true }, 200, { noStore: true });
    }

    // ------------------------------------------------------------------
    // 4. Auth: Verify current session
    // ------------------------------------------------------------------
    if (url.pathname === '/api/auth/me' && request.method === 'GET') {
      const user = await verifySessionBearer(request, env);
      if (!user) {
        return json(request, env, { error: 'Unauthorized' }, 401, { noStore: true });
      }
      return json(
        request,
        env,
        {
          userId: user.userId,
          email: user.email,
          name: user.displayName,
        },
        200,
        { noStore: true }
      );
    }

    // ------------------------------------------------------------------
    // 5. Public Read-Only Web Viewer endpoint (strictly by viewer_code)
    // ------------------------------------------------------------------
    const viewerMatch = url.pathname.match(/^\/api\/viewer\/([A-Za-z0-9-]+)$/);
    if (viewerMatch && request.method === 'GET') {
      const code = viewerMatch[1].toUpperCase();
      const trip = await env.DB.prepare(
        'SELECT * FROM trips WHERE viewer_code IS NOT NULL AND UPPER(viewer_code) = ? LIMIT 1'
      )
        .bind(code)
        .first<Record<string, unknown>>();

      if (!trip) {
        return json(request, env, { error: 'Trip not found' }, 404, {
          allowPublicCors: true,
          noStore: true,
        });
      }
      const tripId = String(trip.id);

      const [members, expenses, participants, settlements, auditLogs] = await Promise.all([
        env.DB.prepare('SELECT * FROM members WHERE trip_id = ? ORDER BY joined_at ASC').bind(tripId).all(),
        env.DB.prepare('SELECT * FROM expenses WHERE trip_id = ? ORDER BY date DESC, created_at DESC').bind(tripId).all(),
        env.DB.prepare('SELECT * FROM expense_participants WHERE trip_id = ?').bind(tripId).all(),
        env.DB.prepare('SELECT * FROM settlements WHERE trip_id = ? ORDER BY paid_at DESC').bind(tripId).all(),
        env.DB.prepare('SELECT * FROM audit_logs WHERE trip_id = ? ORDER BY timestamp DESC LIMIT 100').bind(tripId).all(),
      ]);

      return json(
        request,
        env,
        {
          trip: mapTripRow(trip, true),
          members: members.results.map((m) => mapMemberRow(m, true)),
          expenses: expenses.results.map((e) => mapExpenseRow(e, true)),
          participants: participants.results.map((p) => mapParticipantRow(p)),
          settlements: settlements.results.map((s) => mapSettlementRow(s, true)),
          auditLogs: auditLogs.results.map((l) => mapAuditLogRow(l, true)),
        },
        200,
        { allowPublicCors: true, noStore: true }
      );
    }

    // ------------------------------------------------------------------
    // 6. Collision-safe Viewer Code assignment (session authenticated)
    // ------------------------------------------------------------------
    const codeMatch = url.pathname.match(/^\/api\/trips\/([A-Za-z0-9_-]+)\/viewer-code$/);
    if (codeMatch && request.method === 'POST') {
      const user = await verifySessionBearer(request, env);
      if (!user) return json(request, env, { error: 'Sign in required' }, 401, { noStore: true });

      const tripId = codeMatch[1];
      const trip = await env.DB.prepare('SELECT id, name, owner_id, viewer_code FROM trips WHERE id = ?')
        .bind(tripId)
        .first<{ id: string; name: string; owner_id: string; viewer_code: string | null }>();

      if (!trip || trip.owner_id !== user.userId) {
        return json(request, env, { error: 'Trip not found or forbidden' }, 403, { noStore: true });
      }
      if (trip.viewer_code) {
        return json(request, env, { viewerCode: trip.viewer_code, verifiedRemote: true }, 200, { noStore: true });
      }

      for (let attempt = 0; attempt < 10; attempt++) {
        const candidate = makeViewerCode(trip.name);
        try {
          await env.DB.prepare('UPDATE trips SET viewer_code = ?, updated_at = ? WHERE id = ?')
            .bind(candidate, new Date().toISOString(), tripId)
            .run();
          return json(request, env, { viewerCode: candidate, verifiedRemote: true }, 200, { noStore: true });
        } catch {
          // UNIQUE constraint collision -> retry with fresh code
        }
      }
      return json(request, env, { error: 'Failed to allocate unique viewer code' }, 500, { noStore: true });
    }

    // ------------------------------------------------------------------
    // 7. Authenticated Pull Sync (restores trips on new devices/browsers)
    // ------------------------------------------------------------------
    if (url.pathname === '/api/sync' && request.method === 'GET') {
      const user = await verifySessionBearer(request, env);
      if (!user) return json(request, env, { error: 'Sign in required' }, 401, { noStore: true });

      const tripsRes = await env.DB.prepare(
        'SELECT * FROM trips WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100'
      )
        .bind(user.userId)
        .all<Record<string, unknown>>();

      const snapshots = await Promise.all(
        tripsRes.results.map(async (trip) => {
          const tripId = String(trip.id);
          const [members, expenses, participants, settlements, auditLogs] = await Promise.all([
            env.DB.prepare('SELECT * FROM members WHERE trip_id = ? ORDER BY joined_at ASC').bind(tripId).all(),
            env.DB.prepare('SELECT * FROM expenses WHERE trip_id = ? ORDER BY date DESC, created_at DESC').bind(tripId).all(),
            env.DB.prepare('SELECT * FROM expense_participants WHERE trip_id = ?').bind(tripId).all(),
            env.DB.prepare('SELECT * FROM settlements WHERE trip_id = ? ORDER BY paid_at DESC').bind(tripId).all(),
            env.DB.prepare('SELECT * FROM audit_logs WHERE trip_id = ? ORDER BY timestamp DESC LIMIT 200').bind(tripId).all(),
          ]);

          return {
            trip: mapTripRow(trip),
            members: members.results.map((m) => mapMemberRow(m)),
            expenses: expenses.results.map((e) => mapExpenseRow(e)),
            participants: participants.results.map((p) => mapParticipantRow(p)),
            settlements: settlements.results.map((s) => mapSettlementRow(s)),
            auditLogs: auditLogs.results.map((l) => mapAuditLogRow(l)),
          };
        })
      );

      return json(request, env, { ok: true, snapshots }, 200, { noStore: true });
    }

    // ------------------------------------------------------------------
    // 8. Batch offline-first sync endpoint (session authenticated + owner checked)
    // ------------------------------------------------------------------
    if (url.pathname === '/api/sync' && request.method === 'POST') {
      const user = await verifySessionBearer(request, env);
      if (!user) return json(request, env, { error: 'Sign in required' }, 401, { noStore: true });

      const body = await parseJsonBody(request);
      if (!body || !Array.isArray(body.mutations)) {
        return json(request, env, { error: 'Invalid sync payload.' }, 400, { noStore: true });
      }
      if (body.mutations.length > 200) {
        return json(request, env, { error: 'Too many mutations in one batch (max 200).' }, 400, { noStore: true });
      }

      const mutations = body.mutations as Array<{
        entityType: string;
        entityId: string;
        operation: 'upsert' | 'delete';
        payload: Record<string, unknown>;
      }>;

      let applied = 0;

      for (const m of mutations) {
        const p = m.payload;
        if (!p || typeof p !== 'object') continue;
        if (!isSafeString(m.entityId, 128)) continue;

        if (m.entityType === 'trip') {
          if (m.operation === 'delete') {
            await env.DB.prepare('DELETE FROM trips WHERE id = ? AND owner_id = ?')
              .bind(m.entityId, user.userId)
              .run();
            applied++;
          } else if (p.ownerId === user.userId && isSafeString(p.id, 64) && isSafeString(p.name, 120)) {
            await env.DB.prepare(
              `INSERT INTO trips (id, owner_id, name, currency, viewer_code, start_date, icon, version, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 name=excluded.name, currency=excluded.currency,
                 viewer_code=COALESCE(excluded.viewer_code, trips.viewer_code),
                 start_date=excluded.start_date, icon=excluded.icon,
                 version=excluded.version, updated_at=excluded.updated_at
               WHERE trips.owner_id = excluded.owner_id`
            )
              .bind(
                p.id,
                user.userId,
                p.name,
                isSafeString(p.currency, 8) ? p.currency : 'INR',
                p.viewerCode ? String(p.viewerCode) : null,
                isSafeString(p.startDate, 20) ? p.startDate : new Date().toISOString().slice(0, 10),
                isSafeString(p.icon, 24) ? p.icon : 'landscape',
                typeof p.version === 'number' && Number.isInteger(p.version) ? p.version : 1,
                isSafeString(p.createdAt, 40) ? p.createdAt : new Date().toISOString(),
                isSafeString(p.updatedAt, 40) ? p.updatedAt : new Date().toISOString()
              )
              .run();
            applied++;
          }
        } else if (m.entityType === 'member') {
          if (m.operation === 'delete') {
            await env.DB.prepare(
              `DELETE FROM expense_participants
               WHERE member_id = ? AND is_selected = 0 AND share_amount_minor = 0
               AND trip_id IN (SELECT id FROM trips WHERE owner_id = ?)`
            )
              .bind(m.entityId, user.userId)
              .run();
            try {
              await env.DB.prepare('DELETE FROM members WHERE id = ? AND owner_id = ?')
                .bind(m.entityId, user.userId)
                .run();
            } catch {
              // Referenced by historical settlement; ignore delete safely
            }
            applied++;
          } else if (p.ownerId === user.userId && isSafeString(p.id, 64) && isSafeString(p.tripId, 64) && isSafeString(p.name, 80)) {
            const ownedTrip = await env.DB.prepare('SELECT id FROM trips WHERE id = ? AND owner_id = ?')
              .bind(p.tripId, user.userId)
              .first();
            if (!ownedTrip) continue;
            await env.DB.prepare(
              `INSERT INTO members (id, trip_id, owner_id, name, avatar_tone, is_active, joined_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET name=excluded.name, is_active=excluded.is_active, updated_at=excluded.updated_at
               WHERE members.owner_id = excluded.owner_id`
            )
              .bind(
                p.id,
                p.tripId,
                user.userId,
                p.name,
                isSafeString(p.avatarTone, 24) ? p.avatarTone : 'dark',
                p.isActive ? 1 : 0,
                isSafeString(p.joinedAt, 40) ? p.joinedAt : new Date().toISOString(),
                isSafeString(p.updatedAt, 40) ? p.updatedAt : new Date().toISOString()
              )
              .run();
            applied++;
          }
        } else if (m.entityType === 'expense') {
          if (m.operation === 'delete') {
            await env.DB.prepare('DELETE FROM expenses WHERE id = ? AND owner_id = ?')
              .bind(m.entityId, user.userId)
              .run();
            applied++;
          } else if (
            p.ownerId === user.userId &&
            isSafeString(p.id, 64) &&
            isSafeString(p.tripId, 64) &&
            isSafeString(p.title, 160) &&
            isNonNegativeInt(p.totalAmountMinor)
          ) {
            const ownedTrip = await env.DB.prepare('SELECT id FROM trips WHERE id = ? AND owner_id = ?')
              .bind(p.tripId, user.userId)
              .first();
            if (!ownedTrip) continue;
            await env.DB.prepare(
              `INSERT INTO expenses (id, trip_id, owner_id, title, total_amount_minor, date, category, split_mode, payers_json, items_json, notes, created_by, version, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 title=excluded.title, total_amount_minor=excluded.total_amount_minor, date=excluded.date,
                 category=excluded.category, split_mode=excluded.split_mode, payers_json=excluded.payers_json,
                 items_json=excluded.items_json, notes=excluded.notes, version=excluded.version, updated_at=excluded.updated_at
               WHERE expenses.owner_id = excluded.owner_id`
            )
              .bind(
                p.id,
                p.tripId,
                user.userId,
                p.title,
                p.totalAmountMinor,
                isSafeString(p.date, 20) ? p.date : new Date().toISOString().slice(0, 10),
                isSafeString(p.category, 32) ? p.category : 'Other',
                isSafeString(p.splitMode, 24) ? p.splitMode : 'equal',
                JSON.stringify(Array.isArray(p.payers) ? p.payers : []),
                p.items ? JSON.stringify(p.items) : null,
                isSafeString(p.notes, 500) ? p.notes : null,
                user.userId,
                typeof p.version === 'number' && Number.isInteger(p.version) ? p.version : 1,
                isSafeString(p.createdAt, 40) ? p.createdAt : new Date().toISOString(),
                isSafeString(p.updatedAt, 40) ? p.updatedAt : new Date().toISOString()
              )
              .run();
            applied++;
          }
        } else if (m.entityType === 'expense_participant') {
          if (m.operation === 'delete') {
            await env.DB.prepare(
              `DELETE FROM expense_participants
               WHERE id = ? AND trip_id IN (SELECT id FROM trips WHERE owner_id = ?)`
            )
              .bind(m.entityId, user.userId)
              .run();
            applied++;
          } else if (
            isSafeString(p.id, 128) &&
            isSafeString(p.tripId, 64) &&
            isSafeString(p.expenseId, 64) &&
            isSafeString(p.memberId, 64) &&
            isNonNegativeInt(p.shareAmountMinor)
          ) {
            const ownedExpense = await env.DB.prepare(
              'SELECT id FROM expenses WHERE id = ? AND trip_id = ? AND owner_id = ?'
            )
              .bind(p.expenseId, p.tripId, user.userId)
              .first();
            if (!ownedExpense) continue;
            await env.DB.prepare(
              `INSERT INTO expense_participants (id, trip_id, expense_id, member_id, is_selected, share_amount_minor, percent_bps, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 is_selected=excluded.is_selected,
                 share_amount_minor=excluded.share_amount_minor,
                 percent_bps=excluded.percent_bps,
                 updated_at=excluded.updated_at
               WHERE expense_participants.trip_id = excluded.trip_id
                 AND expense_participants.expense_id = excluded.expense_id`
            )
              .bind(
                p.id,
                p.tripId,
                p.expenseId,
                p.memberId,
                p.isSelected ? 1 : 0,
                p.shareAmountMinor,
                typeof p.percentBps === 'number' && Number.isInteger(p.percentBps) ? p.percentBps : null,
                isSafeString(p.updatedAt, 40) ? p.updatedAt : new Date().toISOString()
              )
              .run();
            applied++;
          }
        } else if (m.entityType === 'settlement') {
          if (m.operation === 'delete') {
            await env.DB.prepare('DELETE FROM settlements WHERE id = ? AND owner_id = ?')
              .bind(m.entityId, user.userId)
              .run();
            applied++;
          } else if (
            p.ownerId === user.userId &&
            isSafeString(p.id, 64) &&
            isSafeString(p.tripId, 64) &&
            isSafeString(p.fromMemberId, 64) &&
            isSafeString(p.toMemberId, 64) &&
            p.fromMemberId !== p.toMemberId &&
            isNonNegativeInt(p.amountMinor) &&
            p.amountMinor > 0
          ) {
            const ownedTrip = await env.DB.prepare('SELECT id FROM trips WHERE id = ? AND owner_id = ?')
              .bind(p.tripId, user.userId)
              .first();
            if (!ownedTrip) continue;
            await env.DB.prepare(
              `INSERT OR IGNORE INTO settlements (id, trip_id, owner_id, from_member_id, to_member_id, amount_minor, note, paid_at, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
              .bind(
                p.id,
                p.tripId,
                user.userId,
                p.fromMemberId,
                p.toMemberId,
                p.amountMinor,
                isSafeString(p.note, 200) ? p.note : 'UPI',
                isSafeString(p.paidAt, 40) ? p.paidAt : new Date().toISOString(),
                user.userId
              )
              .run();
            applied++;
          }
        } else if (m.entityType === 'audit_log' && m.operation === 'upsert') {
          if (p.ownerId !== user.userId || !isSafeString(p.id, 64) || !isSafeString(p.tripId, 64)) continue;
          const ownedTrip = await env.DB.prepare('SELECT id FROM trips WHERE id = ? AND owner_id = ?')
            .bind(p.tripId, user.userId)
            .first();
          if (!ownedTrip) continue;
          await env.DB.prepare(
            `INSERT OR IGNORE INTO audit_logs (id, trip_id, owner_id, timestamp, user_id, user_name, action_type, target_type, target_id, summary, previous_value_json, new_value_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              p.id,
              p.tripId,
              user.userId,
              isSafeString(p.timestamp, 40) ? p.timestamp : new Date().toISOString(),
              user.userId,
              isSafeString(p.userName, 80) ? p.userName : user.displayName,
              isSafeString(p.actionType, 40) ? p.actionType : 'trip_updated',
              isSafeString(p.targetType, 32) ? p.targetType : 'trip',
              isSafeString(p.targetId, 64) ? p.targetId : p.tripId,
              isSafeString(p.summary, 400) ? p.summary : '',
              p.previousValue ? JSON.stringify(p.previousValue) : null,
              p.newValue ? JSON.stringify(p.newValue) : null
            )
            .run();
          applied++;
        }
      }

      return json(request, env, { ok: true, applied }, 200, { noStore: true });
    }

    return json(request, env, { error: 'Not found' }, 404, { noStore: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no such table|no such column/i.test(msg)) {
        return json(
          request,
          env,
          {
            error:
              'Database tables are missing or outdated. Apply worker/schema.sql to your Cloudflare D1 database.',
          },
          500,
          { allowPublicCors: isPublicRoute, noStore: true }
        );
      }
      return json(
        request,
        env,
        { error: 'Unexpected server error while contacting the database.' },
        500,
        { allowPublicCors: isPublicRoute, noStore: true }
      );
    }
  },
};
