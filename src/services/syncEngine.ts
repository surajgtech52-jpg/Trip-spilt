import {
  assignLocalViewerCodeIfMissing,
  db,
  getTripSnapshotByViewerCodeLocal,
} from '../db/tripsplitDb';
import { normalizeViewerCode } from '../shared/ids';
import type { AuthSession, TripSnapshotPayload } from '../shared/types';
import { getInMemoryAccessToken } from './authService';

const D1_API_URL = (import.meta.env.VITE_D1_API_URL as string | undefined)?.replace(/\/+$/, '');

export function isD1SyncConfigured(): boolean {
  return Boolean(D1_API_URL && D1_API_URL.length > 0);
}

export interface SyncRunResult {
  syncedCount: number;
  failedCount: number;
  pendingCount: number;
  mode: 'remote_d1' | 'local_only' | 'offline';
  message: string;
}

export async function getPendingSyncCount(ownerId: string): Promise<number> {
  return db.sync_queue.where('ownerId').equals(ownerId).count();
}

/**
 * Syncs pending Dexie.js mutations to the Cloudflare D1 Worker when configured & online.
 * Leaves queue intact when offline or on transient network errors so retry is lossless.
 */
export async function syncPendingMutations(session: AuthSession): Promise<SyncRunResult> {
  const pending = await db.sync_queue.where('ownerId').equals(session.userId).toArray();

  if (!navigator.onLine) {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: pending.length,
      mode: 'offline',
      message: 'Offline — changes saved safely in IndexedDB.',
    };
  }

  if (!D1_API_URL) {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: pending.length,
      mode: 'local_only',
      message:
        pending.length > 0
          ? `${pending.length} local change(s) ready to sync once Cloudflare D1 Worker URL is configured.`
          : 'Stored locally in IndexedDB.',
    };
  }

  if (pending.length === 0) {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: 0,
      mode: 'remote_d1',
      message: 'All changes synced with Cloudflare D1.',
    };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const token = getInMemoryAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(`${D1_API_URL}/api/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ownerId: session.userId,
        mutations: pending,
      }),
    });

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Please sign in again to sync changes.');
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Sync failed (HTTP ${res.status}).`);
      }
      throw new Error(`Sync failed (HTTP ${res.status}). Check your Worker URL.`);
    }

    const syncedIds = pending.map((item) => item.id).filter((id): id is number => id !== undefined);
    await db.sync_queue.bulkDelete(syncedIds);

    return {
      syncedCount: syncedIds.length,
      failedCount: 0,
      pendingCount: 0,
      mode: 'remote_d1',
      message: `Synced ${syncedIds.length} change(s) to Cloudflare D1.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sync failed';
    for (const item of pending) {
      if (item.id !== undefined) {
        await db.sync_queue.update(item.id, {
          attempts: item.attempts + 1,
          lastError: msg,
        });
      }
    }
    return {
      syncedCount: 0,
      failedCount: pending.length,
      pendingCount: pending.length,
      mode: 'remote_d1',
      message: msg,
    };
  }
}

/**
 * Assigns a unique Viewer Code strictly when online.
 * If Cloudflare D1 Worker is configured, verifies uniqueness against D1's UNIQUE constraint
 * and retries automatically on collision. Otherwise assigns a collision-safe local code.
 */
export async function ensureViewerCodeOnline(
  session: AuthSession,
  tripId: string
): Promise<{ viewerCode: string; verifiedRemote: boolean }> {
  if (!navigator.onLine) {
    throw new Error('Connect to the internet to assign a shareable Viewer Code.');
  }

  if (D1_API_URL) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = getInMemoryAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${D1_API_URL}/api/trips/${encodeURIComponent(tripId)}/viewer-code`, {
      method: 'POST',
      headers,
    });
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Please sign in again to get a Viewer Code.');
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Could not assign Viewer Code.');
      }
      throw new Error('Could not reach the sync server.');
    }
    const data = (await res.json()) as { viewerCode: string };
    await assignLocalViewerCodeIfMissing(session, tripId, data.viewerCode, true);
    return { viewerCode: data.viewerCode, verifiedRemote: true };
  }

  const updated = await assignLocalViewerCodeIfMissing(session, tripId, undefined, false);
  if (!updated || !updated.viewerCode) {
    throw new Error('Trip not found or unauthorized.');
  }
  return { viewerCode: updated.viewerCode, verifiedRemote: false };
}

/**
 * Read-Only Web Viewer lookup.
 * Queries Cloudflare D1 Worker when configured & online; otherwise reads from local IndexedDB
 * so guests can test Viewer Mode directly on the same device.
 */
export async function fetchReadOnlyTripByViewerCode(
  rawCode: string
): Promise<{ snapshot: TripSnapshotPayload; source: 'remote_d1' | 'local_db' } | null> {
  const code = normalizeViewerCode(rawCode);
  if (!code) return null;

  if (D1_API_URL && navigator.onLine) {
    try {
      const res = await fetch(`${D1_API_URL}/api/viewer/${encodeURIComponent(code)}`);
      if (res.ok) {
        const snapshot = (await res.json()) as TripSnapshotPayload;
        return { snapshot, source: 'remote_d1' };
      }
      if (res.status === 404) {
        // Fall through to check local IndexedDB for unsynced local-only trips
      }
    } catch {
      // Fallback to local DB when remote worker unreachable
    }
  }

  const local = await getTripSnapshotByViewerCodeLocal(code);
  if (!local) return null;
  return { snapshot: local, source: 'local_db' };
}
