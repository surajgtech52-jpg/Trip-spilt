import {
  assignLocalViewerCodeIfMissing,
  db,
  getTripSnapshotByViewerCodeLocal,
  mergeRemoteSnapshotsInDb,
} from '../db/tripsplitDb';
import { normalizeViewerCode } from '../shared/ids';
import type { AuthSession, TripSnapshotPayload } from '../shared/types';
import { getInMemoryAccessToken } from './authService';

const D1_API_URL = (import.meta.env.VITE_D1_API_URL as string | undefined)?.replace(/\/+$/, '');
const SYNC_BATCH_SIZE = 50;

export function isD1SyncConfigured(): boolean {
  return Boolean(D1_API_URL && D1_API_URL.length > 0);
}

export function hasActiveCloudToken(): boolean {
  return Boolean(getInMemoryAccessToken());
}

export interface SyncRunResult {
  syncedCount: number;
  failedCount: number;
  pendingCount: number;
  mode: 'remote_d1' | 'local_only' | 'offline';
  needsReauth?: boolean;
  message: string;
}

export async function getPendingSyncCount(ownerId: string): Promise<number> {
  return db.sync_queue.where('ownerId').equals(ownerId).count();
}

/**
 * Syncs pending Dexie.js mutations to the Cloudflare D1 Worker in safe chunks.
 * Leaves unsynced items intact when offline, signed out, or on transient errors.
 */
export async function syncPendingMutations(session: AuthSession): Promise<SyncRunResult> {
  const pending = await db.sync_queue.where('ownerId').equals(session.userId).toArray();

  if (!navigator.onLine) {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: pending.length,
      mode: 'offline',
      message: 'Offline — changes saved on this device.',
    };
  }

  if (!D1_API_URL || session.provider !== 'd1') {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: pending.length,
      mode: 'local_only',
      message:
        pending.length > 0
          ? 'Saved on this device. Connect database & cloud account to sync.'
          : 'Saved on this device.',
    };
  }

  const token = getInMemoryAccessToken();
  if (!token) {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: pending.length,
      mode: 'remote_d1',
      needsReauth: true,
      message: 'Sign in again to sync changes.',
    };
  }

  if (pending.length === 0) {
    return {
      syncedCount: 0,
      failedCount: 0,
      pendingCount: 0,
      mode: 'remote_d1',
      message: 'All changes saved online.',
    };
  }

  let totalSynced = 0;

  for (let i = 0; i < pending.length; i += SYNC_BATCH_SIZE) {
    const chunk = pending.slice(i, i + SYNC_BATCH_SIZE);
    try {
      const res = await fetch(`${D1_API_URL}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ownerId: session.userId,
          mutations: chunk,
        }),
      });

      if (!res.ok) {
        if (res.status === 401) {
          return {
            syncedCount: totalSynced,
            failedCount: pending.length - totalSynced,
            pendingCount: pending.length - totalSynced,
            mode: 'remote_d1',
            needsReauth: true,
            message: 'Sign in again to sync changes.',
          };
        }
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Sync failed (HTTP ${res.status}).`);
        }
        throw new Error(`Sync failed (HTTP ${res.status}). Check your Worker URL.`);
      }

      const syncedIds = chunk.map((item) => item.id).filter((id): id is number => id !== undefined);
      await db.sync_queue.bulkDelete(syncedIds);
      totalSynced += syncedIds.length;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      for (const item of chunk) {
        if (item.id !== undefined) {
          await db.sync_queue.update(item.id, {
            attempts: item.attempts + 1,
            lastError: msg,
          });
        }
      }
      const remaining = pending.length - totalSynced;
      return {
        syncedCount: totalSynced,
        failedCount: remaining,
        pendingCount: remaining,
        mode: 'remote_d1',
        message: msg,
      };
    }
  }

  return {
    syncedCount: totalSynced,
    failedCount: 0,
    pendingCount: 0,
    mode: 'remote_d1',
    message: `Saved ${totalSynced} ${totalSynced === 1 ? 'change' : 'changes'} online.`,
  };
}

/**
 * Pulls all trips owned by the signed-in D1 account so signing in on a new
 * phone or browser restores all cloud trips immediately.
 */
export async function pullTripsFromD1(session: AuthSession): Promise<number> {
  if (!navigator.onLine || !D1_API_URL || session.provider !== 'd1') return 0;
  const token = getInMemoryAccessToken();
  if (!token) return 0;

  try {
    const res = await fetch(`${D1_API_URL}/api/sync`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return 0;
    const data = (await res.json()) as { snapshots?: TripSnapshotPayload[] };
    if (!Array.isArray(data.snapshots)) return 0;
    return await mergeRemoteSnapshotsInDb(session.userId, data.snapshots);
  } catch {
    return 0;
  }
}

/**
 * Assigns a unique Viewer Code strictly when online AND connected to Cloudflare D1.
 * First syncs pending local mutations so the trip exists in D1, then requests a
 * collision-safe code from D1's UNIQUE constraint so it works in Read-Only Web View.
 */
export async function ensureViewerCodeOnline(
  session: AuthSession,
  tripId: string
): Promise<{ viewerCode: string; verifiedRemote: boolean }> {
  if (!navigator.onLine) {
    throw new Error('Connect to the internet first to create a Share Code.');
  }

  if (!D1_API_URL) {
    throw new Error(
      'Database is not connected yet. Set VITE_D1_API_URL so Share Codes work in Read-Only Web View.'
    );
  }

  if (session.provider !== 'd1') {
    throw new Error('Sign in with a cloud account to create a Share Code for Web View.');
  }

  const token = getInMemoryAccessToken();
  if (!token) {
    throw new Error('Please sign in again to get a Share Code.');
  }

  // Ensure the trip exists in Cloudflare D1 before requesting its unique code
  const syncResult = await syncPendingMutations(session);
  if (syncResult.needsReauth) {
    throw new Error('Please sign in again to get a Share Code.');
  }
  if (syncResult.failedCount > 0) {
    throw new Error(syncResult.message || 'Could not save this trip to the database yet.');
  }

  const res = await fetch(`${D1_API_URL}/api/trips/${encodeURIComponent(tripId)}/viewer-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Please sign in again to get a Share Code.');
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errJson.error || 'Could not create Share Code.');
    }
    throw new Error('Could not reach the database server.');
  }
  const data = (await res.json()) as { viewerCode: string };
  await assignLocalViewerCodeIfMissing(session, tripId, data.viewerCode, true);
  return { viewerCode: data.viewerCode, verifiedRemote: true };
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
        // Fall through to check local IndexedDB for local demo/device trips
      }
    } catch {
      // Fallback to local DB when remote worker unreachable
    }
  }

  const local = await getTripSnapshotByViewerCodeLocal(code);
  if (!local) return null;
  return { snapshot: local, source: 'local_db' };
}
