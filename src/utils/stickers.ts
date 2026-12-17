import { useEffect, useState } from 'react';
import { resolveRemoteServerUrl } from './serverConfig.ts';
import { prefetchMissingServerStickers } from './stickerCache.ts';
import {
  STICKER_PACKS,
  BUILTIN_STICKER_IDS,
  resolveStickerUrl,
  type StickerItem,
  type StickerPack,
} from './stickerPackData.ts';

export {
  STICKER_PACKS,
  BUILTIN_STICKER_IDS,
  resolveStickerUrl,
  type StickerItem,
  type StickerPack,
};

export interface StickerSyncState {
  isSyncing: boolean;
  downloadedCount: number;
  totalToDownload: number;
  lastSyncedAt: number | null;
}

const STICKER_CATALOG_STORAGE_KEY = 'watchparty_sticker_catalog_v1';

function sanitizeCachedPacks(raw: unknown): StickerPack[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const packs: StickerPack[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const p = entry as Record<string, unknown>;
    if (typeof p.id !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.stickers)) {
      continue;
    }
    const stickers: StickerItem[] = [];
    for (const s of p.stickers) {
      if (!s || typeof s !== 'object') continue;
      const item = s as Record<string, unknown>;
      if (typeof item.id !== 'string' || typeof item.url !== 'string') continue;
      const isBuiltin = BUILTIN_STICKER_IDS.has(item.id);
      stickers.push({
        id: item.id,
        url: item.url,
        animated: Boolean(item.animated) || item.url.toLowerCase().endsWith('.tgs'),
        version: typeof item.version === 'string' ? item.version : undefined,
        builtin: isBuiltin,
      });
    }
    if (stickers.length > 0) {
      packs.push({
        id: p.id,
        name: p.name,
        count: stickers.length,
        stickers,
      });
    }
  }
  return packs.length > 0 ? packs : null;
}

function loadInitialPacks(): StickerPack[] {
  if (typeof window === 'undefined') return STICKER_PACKS;
  try {
    const raw = localStorage.getItem(STICKER_CATALOG_STORAGE_KEY);
    if (!raw) return STICKER_PACKS;
    const parsed = sanitizeCachedPacks(JSON.parse(raw));
    return parsed || STICKER_PACKS;
  } catch {
    return STICKER_PACKS;
  }
}

let cachedPacks: StickerPack[] | null = null;
const packListeners = new Set<(packs: StickerPack[]) => void>();
const syncListeners = new Set<(state: StickerSyncState) => void>();

let syncState: StickerSyncState = {
  isSyncing: false,
  downloadedCount: 0,
  totalToDownload: 0,
  lastSyncedAt: null,
};

const urlMetaLookup = new Map<string, StickerItem>();
function rebuildUrlMetaLookup(packs: StickerPack[]) {
  urlMetaLookup.clear();
  for (const pack of packs) {
    for (const st of pack.stickers) {
      urlMetaLookup.set(st.url, st);
    }
  }
}

export function getStickerPacksSnapshot(): StickerPack[] {
  if (!cachedPacks) {
    cachedPacks = loadInitialPacks();
    rebuildUrlMetaLookup(cachedPacks);
  }
  return cachedPacks;
}

export function getStickerMetaByUrl(url: string): StickerItem | undefined {
  getStickerPacksSnapshot();
  return urlMetaLookup.get(url);
}

export function isBuiltinStickerUrl(url: string): boolean {
  const meta = getStickerMetaByUrl(url);
  if (meta) return Boolean(meta.builtin);
  // Check if URL matches one of the compiled built-in sticker URLs
  for (const pack of STICKER_PACKS) {
    if (pack.stickers.some((s) => s.url === url)) return true;
  }
  return false;
}

function setSyncState(next: StickerSyncState) {
  syncState = next;
  syncListeners.forEach((cb) => cb(syncState));
}

function applyPacksUpdate(nextPacks: StickerPack[]) {
  const prevSerialized = JSON.stringify(getStickerPacksSnapshot());
  const nextSerialized = JSON.stringify(nextPacks);
  if (prevSerialized === nextSerialized) return;

  cachedPacks = nextPacks;
  rebuildUrlMetaLookup(nextPacks);

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STICKER_CATALOG_STORAGE_KEY, nextSerialized);
    } catch {}
  }

  packListeners.forEach((cb) => cb(nextPacks));
}

let activeRefreshPromise: Promise<number> | null = null;

/**
 * Fetches latest sticker pack catalog from server and downloads ONLY missing/new stickers
 * once into persistent phone storage (IndexedDB). Built-in APK stickers require 0 network traffic.
 */
export async function refreshStickerPacksFromServer(): Promise<number> {
  if (typeof window === 'undefined') return 0;
  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    setSyncState({
      isSyncing: true,
      downloadedCount: 0,
      totalToDownload: 0,
      lastSyncedAt: syncState.lastSyncedAt,
    });

    try {
      const endpoint = resolveRemoteServerUrl('/api/stickers');
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      let res: Response;
      try {
        res = await fetch(`${endpoint}${endpoint.includes('?') ? '&' : '?'}t=${Date.now()}`, {
          cache: 'no-store',
          signal: ac.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        setSyncState({
          isSyncing: false,
          downloadedCount: 0,
          totalToDownload: 0,
          lastSyncedAt: syncState.lastSyncedAt,
        });
        return 0;
      }

      const data = (await res.json().catch(() => null)) as { packs?: unknown } | null;
      const sanitized = sanitizeCachedPacks(data?.packs);
      if (!sanitized) {
        setSyncState({
          isSyncing: false,
          downloadedCount: 0,
          totalToDownload: 0,
          lastSyncedAt: Date.now(),
        });
        return 0;
      }

      applyPacksUpdate(sanitized);

      const allItems = sanitized.flatMap((p) => p.stickers);
      const newlyCached = await prefetchMissingServerStickers(allItems, (done, total) => {
        setSyncState({
          isSyncing: true,
          downloadedCount: done,
          totalToDownload: total,
          lastSyncedAt: syncState.lastSyncedAt,
        });
      });

      setSyncState({
        isSyncing: false,
        downloadedCount: newlyCached,
        totalToDownload: newlyCached,
        lastSyncedAt: Date.now(),
      });
      return newlyCached;
    } catch {
      setSyncState({
        isSyncing: false,
        downloadedCount: 0,
        totalToDownload: 0,
        lastSyncedAt: syncState.lastSyncedAt,
      });
      return 0;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export function useStickerPacks(): StickerPack[] {
  const [packs, setPacks] = useState<StickerPack[]>(() => getStickerPacksSnapshot());

  useEffect(() => {
    setPacks(getStickerPacksSnapshot());
    const listener = (next: StickerPack[]) => setPacks(next);
    packListeners.add(listener);
    return () => {
      packListeners.delete(listener);
    };
  }, []);

  return packs;
}

export function useStickerSyncState(): StickerSyncState {
  const [state, setState] = useState<StickerSyncState>(() => syncState);

  useEffect(() => {
    setState(syncState);
    const listener = (next: StickerSyncState) => setState(next);
    syncListeners.add(listener);
    return () => {
      syncListeners.delete(listener);
    };
  }, []);

  return state;
}
