import { resolveServerUrl } from './serverConfig.ts';

const MAX_CACHED_REMOTE_IMAGES = 60;

// In-memory map of local or fetched media URL -> Blob URL (valid for current tab session)
const mediaBlobUrlMap = new Map<string, string>();
// Track only remote-fetched keys separately for FIFO eviction (never evict user's own local files prematurely)
const remoteCacheKeysOrder: string[] = [];
const inFlightImageFetches = new Map<string, Promise<string | null>>();

// Local video files selected by any participant: trackId -> Blob URL
const localTrackUrlMap = new Map<string, string>();

/**
 * Registers or replaces a locally selected video File for zero-traffic playback.
 */
export function registerLocalTrackFile(trackId: string, file: File, replace = false): string {
  const existing = localTrackUrlMap.get(trackId);
  if (existing && !replace) return existing;
  if (existing && replace) {
    try {
      URL.revokeObjectURL(existing);
    } catch {}
  }
  const blobUrl = URL.createObjectURL(file);
  localTrackUrlMap.set(trackId, blobUrl);
  return blobUrl;
}

export function getLocalTrackUrl(trackId?: string): string | undefined {
  if (!trackId) return undefined;
  return localTrackUrlMap.get(trackId);
}

export function revokeLocalTrackUrl(trackId: string): void {
  const url = localTrackUrlMap.get(trackId);
  if (url) {
    URL.revokeObjectURL(url);
    localTrackUrlMap.delete(trackId);
  }
}

export interface LocalLibraryFile {
  file: File;
  name: string;
  size: number;
  relativePath?: string;
  fingerprint?: string;
}

/**
 * Computes a fast partial fingerprint using file size + 32 KB samples from start, middle, and end.
 * Reads at most 96 KB regardless of file size (takes < 3ms even for 4 GB videos).
 */
export async function computeFastFileFingerprint(file: File): Promise<string> {
  const SAMPLE_BYTES = 32 * 1024;
  const size = file.size;

  const offsets: Array<[number, number]> = [];
  if (size <= SAMPLE_BYTES * 3) {
    offsets.push([0, size]);
  } else {
    const mid = Math.max(0, Math.floor(size / 2 - SAMPLE_BYTES / 2));
    offsets.push([0, SAMPLE_BYTES]);
    offsets.push([mid, mid + SAMPLE_BYTES]);
    offsets.push([Math.max(0, size - SAMPLE_BYTES), size]);
  }

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;

  try {
    for (const [start, end] of offsets) {
      const buf = await file.slice(start, end).arrayBuffer();
      const view = new Uint8Array(buf);
      for (let i = 0; i < view.length; i++) {
        const b = view[i];
        h1 ^= b;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= b ^ (i & 0xff);
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
      }
    }
  } catch {
    return `${size}`;
  }

  return `${size}_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function normalizeVideoFileName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[\s._\-()[\]]+/g, ' ')
    .trim();
}

export function isVideoLikeFile(file: File): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return ['mp4', 'mkv', 'webm', 'ogg', 'ogv', 'mov', 'avi', 'm4v', 'wmv', 'ts'].includes(ext);
}

/**
 * Matches a PlaylistItem against a user's local file library (folder or multi-select).
 * Prioritizes exact size/fingerprint match so renamed copies (e.g. from Telegram) still auto-match.
 */
export function findBestLocalMatch(
  track: { originalName: string; size: number; fingerprint?: string },
  library: LocalLibraryFile[]
): { entry: LocalLibraryFile; exactMatch: boolean } | null {
  if (library.length === 0) return null;

  const targetNorm = normalizeVideoFileName(track.originalName);

  // 1. Exact fingerprint match
  if (track.fingerprint) {
    const byFp = library.find((e) => e.fingerprint && e.fingerprint === track.fingerprint);
    if (byFp) return { entry: byFp, exactMatch: true };
  }

  // 2. Exact byte size + normalized filename
  const bySizeAndName = library.find(
    (e) => e.size === track.size && normalizeVideoFileName(e.name) === targetNorm
  );
  if (bySizeAndName) return { entry: bySizeAndName, exactMatch: true };

  // 3. Exact byte size (handles renamed files like Telegram video_xxx.mp4)
  const sameSize = library.filter((e) => e.size === track.size);
  if (sameSize.length === 1) {
    return { entry: sameSize[0], exactMatch: true };
  }
  if (sameSize.length > 1) {
    const partialName = sameSize.find((e) => {
      const n = normalizeVideoFileName(e.name);
      return n.includes(targetNorm) || targetNorm.includes(n);
    });
    return { entry: partialName || sameSize[0], exactMatch: true };
  }

  // 4. Fallback: exact normalized name when size differs (user gets a mismatch warning)
  if (targetNorm.length >= 3) {
    const byName = library.find((e) => normalizeVideoFileName(e.name) === targetNorm);
    if (byName) return { entry: byName, exactMatch: false };
  }

  return null;
}

/**
 * Registers a local chat media File/Blob sent by the current user so they don't re-download it.
 */
export function registerLocalChatMedia(remoteUrl: string, file: Blob): string {
  const existing = mediaBlobUrlMap.get(remoteUrl);
  if (existing) return existing;
  const blobUrl = URL.createObjectURL(file);
  mediaBlobUrlMap.set(remoteUrl, blobUrl);
  return blobUrl;
}

export function getCachedChatMediaUrl(remoteUrl?: string): string | undefined {
  if (!remoteUrl) return undefined;
  return mediaBlobUrlMap.get(remoteUrl);
}

/**
 * Fetches and caches a remote chat image as a Blob URL for the rest of the session.
 */
export function fetchAndCacheChatImage(remoteUrl: string): Promise<string | null> {
  const existing = mediaBlobUrlMap.get(remoteUrl);
  if (existing) return Promise.resolve(existing);

  const inFlight = inFlightImageFetches.get(remoteUrl);
  if (inFlight) return inFlight;

  const promise = fetch(resolveServerUrl(remoteUrl), { cache: 'force-cache' })
    .then(async (res) => {
      if (!res.ok) return null;
      const blob = await res.blob();
      // Re-check in case another call resolved first
      const already = mediaBlobUrlMap.get(remoteUrl);
      if (already) return already;

      const blobUrl = URL.createObjectURL(blob);
      mediaBlobUrlMap.set(remoteUrl, blobUrl);
      remoteCacheKeysOrder.push(remoteUrl);

      // Evict oldest remote cached images if over cap
      while (remoteCacheKeysOrder.length > MAX_CACHED_REMOTE_IMAGES) {
        const oldestKey = remoteCacheKeysOrder.shift();
        if (oldestKey) {
          const oldUrl = mediaBlobUrlMap.get(oldestKey);
          if (oldUrl) {
            URL.revokeObjectURL(oldUrl);
            mediaBlobUrlMap.delete(oldestKey);
          }
        }
      }

      return blobUrl;
    })
    .catch(() => null)
    .finally(() => {
      inFlightImageFetches.delete(remoteUrl);
    });

  inFlightImageFetches.set(remoteUrl, promise);
  return promise;
}

/**
 * Clears all session Blob URLs (called when leaving or closing a room).
 */
export function clearAllSessionMediaCaches(): void {
  mediaBlobUrlMap.forEach((blobUrl) => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {}
  });
  mediaBlobUrlMap.clear();
  remoteCacheKeysOrder.length = 0;
  inFlightImageFetches.clear();

  localTrackUrlMap.forEach((blobUrl) => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {}
  });
  localTrackUrlMap.clear();
}

/**
 * Compresses static chat images on the client (max 1600px, WebP/JPEG ~0.82)
 * before uploading. Skips GIFs, SVGs, and already compact images (<= 220 KB).
 */
export async function compressImageForChat(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  if (file.size <= 220 * 1024) return file;

  const MAX_SIDE = 1600;
  let bitmap: ImageBitmap | null = null;
  let fallbackUrl: string | null = null;

  try {
    let srcWidth = 0;
    let srcHeight = 0;
    let drawSource: CanvasImageSource;

    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      drawSource = bitmap;
    } else {
      fallbackUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = fallbackUrl!;
      });
      srcWidth = img.naturalWidth;
      srcHeight = img.naturalHeight;
      drawSource = img;
    }

    if (srcWidth <= 0 || srcHeight <= 0) return file;

    const scale = Math.min(1, MAX_SIDE / Math.max(srcWidth, srcHeight));
    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(drawSource, 0, 0, targetWidth, targetHeight);

    const encodeBlob = (mime: string, quality: number) =>
      new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), mime, quality);
      });

    let compressed = await encodeBlob('image/webp', 0.82);
    let outMime = 'image/webp';
    let outExt = '.webp';

    if (!compressed || compressed.type !== 'image/webp') {
      compressed = await encodeBlob('image/jpeg', 0.84);
      outMime = 'image/jpeg';
      outExt = '.jpg';
    }

    if (!compressed || compressed.size >= file.size * 0.92) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
    return new File([compressed], `${baseName}${outExt}`, {
      type: outMime,
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {}
    }
    if (fallbackUrl) {
      URL.revokeObjectURL(fallbackUrl);
    }
  }
}
