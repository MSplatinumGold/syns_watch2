import { resolveRemoteServerUrl } from './serverConfig.ts';

const DB_NAME = 'watchparty_stickers_db';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

interface StoredStickerRecord {
  key: string;
  version: string;
  mimeType: string;
  blob: Blob;
  savedAt: number;
}

const memoryObjectUrls = new Map<string, { url: string; version: string }>();
const inFlightResolutions = new Map<string, Promise<string>>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openStickerDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function readStickerFromDb(key: string): Promise<StoredStickerRecord | null> {
  const db = await openStickerDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as StoredStickerRecord | undefined) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeStickerToDb(record: StoredStickerRecord): Promise<void> {
  const db = await openStickerDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function normalizeStickerKey(url: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) {
    try {
      const parsed = new URL(url);
      if (parsed.pathname.startsWith('/stickers/')) {
        return parsed.pathname;
      }
    } catch {}
  }
  return url;
}

function getOrCreateMemoryUrl(key: string, version: string, blob: Blob): string {
  const existing = memoryObjectUrls.get(key);
  if (existing && existing.version === version) {
    return existing.url;
  }
  if (existing && existing.url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(existing.url);
    } catch {}
  }
  const objectUrl = URL.createObjectURL(blob);
  memoryObjectUrls.set(key, { url: objectUrl, version });
  return objectUrl;
}

async function fetchValidStickerBlob(targetUrl: string): Promise<Blob | null> {
  try {
    const res = await fetch(targetUrl, { cache: 'force-cache' });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Guard against Capacitor/Vite SPA fallback returning index.html with 200 OK
    if (contentType.includes('text/html') || contentType.includes('application/javascript')) {
      return null;
    }
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    return blob;
  } catch {
    return null;
  }
}

export function getCachedStickerSync(url: string, version?: string): string | null {
  if (!url) return null;
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  const key = normalizeStickerKey(url);
  const mem = memoryObjectUrls.get(key);
  if (mem && (!version || mem.version === version)) {
    return mem.url;
  }
  return null;
}

/**
 * Resolves a sticker URL using persistent phone-local IndexedDB cache first.
 * Downloads from the active server at most ONCE per sticker version, then serves forever locally.
 */
export async function resolveStickerMediaUrl(
  url: string,
  options: { version?: string; isBuiltin?: boolean } = {}
): Promise<string> {
  if (!url) return url;
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;

  const key = normalizeStickerKey(url);
  const expectedVersion = options.version || '';

  const mem = memoryObjectUrls.get(key);
  if (mem && (!expectedVersion || mem.version === expectedVersion)) {
    return mem.url;
  }

  const inflightKey = `${key}::${expectedVersion}`;
  const existingPromise = inFlightResolutions.get(inflightKey);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<string> => {
    const stored = await readStickerFromDb(key);
    if (stored && stored.blob && stored.blob.size > 0) {
      if (!expectedVersion || stored.version === expectedVersion) {
        return getOrCreateMemoryUrl(key, stored.version, stored.blob);
      }
    }

    let blob: Blob | null = null;
    // Built-in APK/bundle assets are tried locally first (0 server traffic)
    if (options.isBuiltin && key.startsWith('/stickers/')) {
      blob = await fetchValidStickerBlob(key);
    }

    // New server stickers (or local miss) are downloaded once from the active remote server
    if (!blob) {
      const remoteUrl = resolveRemoteServerUrl(key);
      blob = await fetchValidStickerBlob(remoteUrl);
    }

    if (blob) {
      const savedVersion = expectedVersion || '1';
      await writeStickerToDb({
        key,
        version: savedVersion,
        mimeType: blob.type || (key.endsWith('.tgs') ? 'application/gzip' : 'image/webp'),
        blob,
        savedAt: Date.now(),
      });
      return getOrCreateMemoryUrl(key, savedVersion, blob);
    }

    // Last-resort direct URL (use stored stale blob if offline rather than broken image)
    if (stored && stored.blob && stored.blob.size > 0) {
      return getOrCreateMemoryUrl(key, stored.version, stored.blob);
    }
    return options.isBuiltin ? key : resolveRemoteServerUrl(key);
  })();

  inFlightResolutions.set(inflightKey, task);
  try {
    return await task;
  } finally {
    inFlightResolutions.delete(inflightKey);
  }
}

export async function isStickerCachedLocally(url: string, version?: string): Promise<boolean> {
  const key = normalizeStickerKey(url);
  if (memoryObjectUrls.has(key)) {
    const mem = memoryObjectUrls.get(key)!;
    if (!version || mem.version === version) return true;
  }
  const stored = await readStickerFromDb(key);
  if (!stored || !stored.blob || stored.blob.size === 0) return false;
  if (version && stored.version !== version) return false;
  return true;
}

/**
 * Prefetches ONLY non-builtin (server-added) or updated stickers that are not yet saved in IndexedDB.
 * Uses a low concurrency (2) so mobile & 0.1 vCPU hosts stay responsive.
 */
export async function prefetchMissingServerStickers(
  items: Array<{ id: string; url: string; version?: string; builtin?: boolean }>,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const candidates: Array<{ id: string; url: string; version?: string; builtin?: boolean }> = [];
  for (const item of items) {
    if (item.builtin) continue;
    const already = await isStickerCachedLocally(item.url, item.version);
    if (!already) {
      candidates.push(item);
    }
  }

  if (candidates.length === 0) return 0;

  let cursor = 0;
  let completed = 0;
  onProgress?.(0, candidates.length);

  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const item = candidates[idx];
      await resolveStickerMediaUrl(item.url, {
        version: item.version,
        isBuiltin: Boolean(item.builtin),
      }).catch(() => {});
      completed++;
      onProgress?.(completed, candidates.length);
    }
  };

  await Promise.all([worker(), worker()]);
  return candidates.length;
}
