import type { Express, Request, Response } from 'express';

const SEARCH_CACHE_TTL_MS = 60 * 1000;
const MAX_SEARCH_CACHE = 80;
const SAFE_YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export interface YouTubeBrowseVideo {
  videoId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
}

const globalStore = globalThis as typeof globalThis & {
  __ytSearchCache?: Map<string, { expiresAt: number; items: YouTubeBrowseVideo[] }>;
};

const searchCache = (globalStore.__ytSearchCache ??= new Map());

function extractBalancedJson(source: string, marker: string): string | null {
  const markerIdx = source.indexOf(marker);
  if (markerIdx === -1) return null;
  const braceStart = source.indexOf('{', markerIdx + marker.length);
  if (braceStart === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(braceStart, i + 1);
      }
    }
  }
  return null;
}

function collectYouTubeVideoRenderers(
  node: unknown,
  results: YouTubeBrowseVideo[],
  seenIds: Set<string>,
  limit = 24
): void {
  if (!node || typeof node !== 'object' || results.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (results.length >= limit) break;
      collectYouTubeVideoRenderers(item, results, seenIds, limit);
    }
    return;
  }

  const obj = node as Record<string, unknown>;
  const vr = obj['videoRenderer'] as Record<string, unknown> | undefined;
  if (vr && typeof vr === 'object') {
    const videoId = typeof vr['videoId'] === 'string' ? vr['videoId'] : '';
    if (SAFE_YT_ID_RE.test(videoId) && !seenIds.has(videoId)) {
      const titleObj = vr['title'] as { runs?: Array<{ text?: string }>; simpleText?: string } | undefined;
      const title =
        titleObj?.simpleText ||
        (Array.isArray(titleObj?.runs) ? titleObj.runs.map((r) => r.text || '').join('') : '') ||
        `YouTube (${videoId})`;

      const ownerObj =
        (vr['ownerText'] as { runs?: Array<{ text?: string }> } | undefined) ||
        (vr['longBylineText'] as { runs?: Array<{ text?: string }> } | undefined);
      const author =
        (Array.isArray(ownerObj?.runs) ? ownerObj.runs.map((r) => r.text || '').join('') : '') ||
        'YouTube';

      const lengthObj = vr['lengthText'] as { simpleText?: string } | undefined;
      const viewObj = vr['shortViewCountText'] as { simpleText?: string } | undefined;
      const pubObj = vr['publishedTimeText'] as { simpleText?: string } | undefined;
      const thumbsObj = vr['thumbnail'] as { thumbnails?: Array<{ url?: string }> } | undefined;
      const thumbArr = Array.isArray(thumbsObj?.thumbnails) ? thumbsObj.thumbnails : [];
      const thumbnailUrl =
        thumbArr[thumbArr.length - 1]?.url ||
        thumbArr[0]?.url ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      seenIds.add(videoId);
      results.push({
        videoId,
        title: title.trim().slice(0, 140),
        author: author.trim().slice(0, 80),
        thumbnailUrl,
        durationText: lengthObj?.simpleText,
        viewCountText: viewObj?.simpleText,
        publishedText: pubObj?.simpleText,
      });
    }
    return;
  }

  for (const val of Object.values(obj)) {
    if (results.length >= limit) break;
    if (val && typeof val === 'object') {
      collectYouTubeVideoRenderers(val, results, seenIds, limit);
    }
  }
}

async function searchYouTubePublic(rawQuery: string): Promise<YouTubeBrowseVideo[]> {
  const cleanQuery = rawQuery.trim().slice(0, 120);
  const cacheKey = cleanQuery.toLowerCase() || '__default_popular__';
  const now = Date.now();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.items;
  }

  const effectiveQuery = cleanQuery || 'популярные видео музыка обзоры 2026';
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(effectiveQuery)}&sp=EgIQAQ%253D%253D&hl=ru&gl=RU`;

  const resp = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(7500),
  });

  if (!resp.ok) {
    throw new Error(`YouTube HTTP ${resp.status}`);
  }

  const html = await resp.text();
  const jsonStr =
    extractBalancedJson(html, 'var ytInitialData =') ||
    extractBalancedJson(html, 'window["ytInitialData"] =');
  if (!jsonStr) {
    throw new Error('Could not parse YouTube search results');
  }

  const data = JSON.parse(jsonStr) as unknown;
  const results: YouTubeBrowseVideo[] = [];
  collectYouTubeVideoRenderers(data, results, new Set<string>(), 24);

  for (const [k, v] of searchCache.entries()) {
    if (v.expiresAt <= now) searchCache.delete(k);
  }
  while (searchCache.size >= MAX_SEARCH_CACHE) {
    const oldest = searchCache.keys().next().value;
    if (!oldest) break;
    searchCache.delete(oldest);
  }
  searchCache.set(cacheKey, { expiresAt: now + SEARCH_CACHE_TTL_MS, items: results });

  return results;
}

export function registerYouTubeAuthAndBrowseRoutes(app: Express): void {
  app.get('/api/youtube/search', async (req: Request, res: Response) => {
    const q = typeof req.query['q'] === 'string' ? req.query['q'] : '';
    try {
      const items = await searchYouTubePublic(q);
      res.json({ items });
    } catch (err) {
      console.error('YouTube public search error:', err);
      res.status(500).json({ error: 'Не удалось выполнить поиск по YouTube' });
    }
  });
}
