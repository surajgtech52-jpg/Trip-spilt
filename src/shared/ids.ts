const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Avoids ambiguous 0/O/1/I

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

/**
 * Generates a compact Base-62 NanoID under 10 characters (default 9 chars)
 * for offline-first local entity tracking.
 */
export function generateLocalId(length = 9): string {
  const safeLen = Math.max(4, Math.min(length, 9));
  const bytes = randomBytes(safeLen);
  let out = '';
  for (let i = 0; i < safeLen; i++) {
    out += BASE62[bytes[i] % BASE62.length];
  }
  return out;
}

/**
 * Generates a human-friendly, shareable Viewer Code under 10 characters
 * (e.g., "GOA-4K8M" = 8 chars). Prefix comes from the trip name when present.
 */
export function generateViewerCode(tripName?: string): string {
  const lettersOnly = (tripName || 'TRP').replace(/[^a-zA-Z]/g, '').toUpperCase();
  const prefix = (lettersOnly.slice(0, 3) || 'TRP').padEnd(3, 'X');
  const bytes = randomBytes(4);
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

/**
 * Collision-safe local viewer code helper.
 * Accepts a predicate that checks whether a code already exists.
 */
export function generateUniqueViewerCode(
  tripName: string,
  exists: (code: string) => boolean,
  maxAttempts = 25
): string {
  for (let i = 0; i < maxAttempts; i++) {
    const candidate = generateViewerCode(tripName);
    if (!exists(candidate)) return candidate;
  }
  return generateLocalId(8).toUpperCase();
}

export function normalizeViewerCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}
