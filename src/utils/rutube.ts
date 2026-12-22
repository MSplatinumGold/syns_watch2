// Rutube URL parser, metadata lookup (via client or server fallback), and embed URL builder.

export const SAFE_RUTUBE_ID_RE = /^[a-fA-F0-9]{32}$/;

/**
 * Extracts a strict 32-char hex Rutube video ID from standard, private, embed, shorts links, or bare ID.
 */
export function parseRutubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (SAFE_RUTUBE_ID_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'rutube.ru' && host !== 'm.rutube.ru') {
      return null;
    }

    const parts = parsed.pathname.split('/').filter(Boolean);
    // /video/{id}/
    // /video/private/{id}/
    // /play/embed/{id}/
    // /shorts/{id}/
    if (parts[0] === 'video' && parts[1] === 'private' && parts[2] && SAFE_RUTUBE_ID_RE.test(parts[2])) {
      return parts[2].toLowerCase();
    }
    if ((parts[0] === 'video' || parts[0] === 'shorts') && parts[1] && SAFE_RUTUBE_ID_RE.test(parts[1])) {
      return parts[1].toLowerCase();
    }
    if (parts[0] === 'play' && parts[1] === 'embed' && parts[2] && SAFE_RUTUBE_ID_RE.test(parts[2])) {
      return parts[2].toLowerCase();
    }
  } catch {
    return null;
  }

  return null;
}

export function getRutubeEmbedUrl(videoId: string): string {
  return `https://rutube.ru/play/embed/${encodeURIComponent(videoId)}?skinColor=e11d48`;
}

export function getRutubeWatchUrl(videoId: string): string {
  return `https://rutube.ru/video/${encodeURIComponent(videoId)}/`;
}

export interface RutubeVideoMeta {
  title: string;
  author?: string;
  thumbnailUrl?: string;
}

/**
 * Attempts to read Rutube video metadata via server proxy endpoint first (avoids CORS),
 * falling back to direct public API request and finally a safe placeholder.
 */
export async function fetchRutubeMeta(
  videoId: string,
  resolveServerUrlFn?: (path: string) => string
): Promise<RutubeVideoMeta> {
  const cleanId = videoId.trim().toLowerCase();
  const fallback: RutubeVideoMeta = { title: `Rutube (${cleanId.slice(0, 8)})` };
  if (!SAFE_RUTUBE_ID_RE.test(cleanId)) return fallback;

  const tryParse = (data: unknown): RutubeVideoMeta | null => {
    if (!data || typeof data !== 'object') return null;
    const obj = data as Record<string, unknown>;
    const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
    const title = rawTitle ? rawTitle.slice(0, 140) : fallback.title;
    let author: string | undefined;
    if (typeof obj.author === 'string' && obj.author.trim()) {
      author = obj.author.trim().slice(0, 80);
    } else if (obj.author && typeof obj.author === 'object') {
      const aName = (obj.author as Record<string, unknown>).name;
      if (typeof aName === 'string' && aName.trim()) {
        author = aName.trim().slice(0, 80);
      }
    }
    const rawThumb =
      typeof obj.thumbnailUrl === 'string'
        ? obj.thumbnailUrl
        : typeof obj.thumbnail_url === 'string'
        ? obj.thumbnail_url
        : undefined;
    const thumbnailUrl =
      rawThumb && /^https:\/\//i.test(rawThumb) ? rawThumb.slice(0, 300) : undefined;
    return { title, author, thumbnailUrl };
  };

  // 1) Try server proxy route (zero CORS issues)
  try {
    const endpoint = resolveServerUrlFn
      ? resolveServerUrlFn(`/api/rutube/meta/${cleanId}`)
      : `/api/rutube/meta/${cleanId}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3500);
    try {
      const res = await fetch(endpoint, { signal: ac.signal });
      if (res.ok) {
        const parsed = tryParse(await res.json());
        if (parsed && parsed.title !== fallback.title) return parsed;
        if (parsed) return parsed;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // fall through to direct fetch
  }

  // 2) Try direct Rutube public options API
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3500);
    try {
      const res = await fetch(`https://rutube.ru/api/play/options/${cleanId}/?format=json`, {
        signal: ac.signal,
      });
      if (res.ok) {
        const parsed = tryParse(await res.json());
        if (parsed) return parsed;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // ignore
  }

  return fallback;
}

export interface RutubeSearchItem {
  videoId: string;
  provider: 'rutube';
  title: string;
  author: string;
  thumbnailUrl: string;
  durationText?: string;
  viewCountText?: string;
}

function formatDurationSeconds(raw: unknown): string | undefined {
  const sec = typeof raw === 'number' ? Math.floor(raw) : Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) return undefined;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatCompactViews(raw: unknown): string | undefined {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')} млн`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} тыс.`;
  return `${Math.floor(n)}`;
}

async function fetchJsonIfValid(url: string, timeoutMs = 5000): Promise<Record<string, unknown> | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeDirectRutubeResults(rawResults: unknown[]): RutubeSearchItem[] {
  const items: RutubeSearchItem[] = [];
  const seen = new Set<string>();
  for (const entry of rawResults) {
    if (items.length >= 24) break;
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
    if (!SAFE_RUTUBE_ID_RE.test(rawId) || seen.has(rawId)) continue;
    seen.add(rawId);

    const rawTitle = typeof obj.title === 'string' ? obj.title.replace(/[\r\n]+/g, ' ').trim() : '';
    const title = rawTitle ? rawTitle.slice(0, 140) : `Rutube (${rawId.slice(0, 8)})`;

    let author = 'Rutube';
    if (obj.author && typeof obj.author === 'object') {
      const aName = (obj.author as Record<string, unknown>).name;
      if (typeof aName === 'string' && aName.trim()) {
        author = aName.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
      }
    }

    const rawThumb =
      typeof obj.thumbnail_url === 'string'
        ? obj.thumbnail_url.trim()
        : typeof obj.picture_url === 'string'
        ? obj.picture_url.trim()
        : '';
    const thumbnailUrl = rawThumb && /^https:\/\//i.test(rawThumb) ? rawThumb.slice(0, 300) : '';

    items.push({
      videoId: rawId,
      provider: 'rutube',
      title,
      author,
      thumbnailUrl,
      durationText: formatDurationSeconds(obj.duration),
      viewCountText: formatCompactViews(obj.view_count ?? obj.hits),
    });
  }
  return items;
}

/**
 * Searches Rutube videos via configured host server first, then same-origin API,
 * and finally direct Rutube public API (avoids crashing with HTML <!doctype> when remote server is outdated).
 */
export async function searchRutubeVideos(
  query: string,
  resolveServerUrlFn?: (path: string) => string
): Promise<RutubeSearchItem[]> {
  const path = `/api/rutube/search?q=${encodeURIComponent(query)}`;
  const primaryUrl = resolveServerUrlFn ? resolveServerUrlFn(path) : path;
  const candidateUrls: string[] = [primaryUrl];
  if (primaryUrl !== path) {
    candidateUrls.push(path);
  }

  for (const url of candidateUrls) {
    const data = await fetchJsonIfValid(url, 5000);
    if (data && Array.isArray(data.items)) {
      return (data.items as RutubeSearchItem[]).map((v) => ({
        ...v,
        provider: 'rutube' as const,
      }));
    }
  }

  // Fallback directly to Rutube public search API
  const effectiveQuery = query.trim().slice(0, 120) || 'популярное';
  const directData = await fetchJsonIfValid(
    `https://rutube.ru/api/search/video/?query=${encodeURIComponent(effectiveQuery)}&format=json&page=1`,
    5000
  );
  if (directData && Array.isArray(directData.results)) {
    return normalizeDirectRutubeResults(directData.results);
  }

  throw new Error(
    'Поиск Rutube недоступен. Обновите сервер или вставьте прямую ссылку rutube.ru/video/...'
  );
}

