import crypto from 'crypto';
import { Readable } from 'stream';
import type { Express, Request, Response } from 'express';

export type ServerYouTubeProxyStrategy = 'ios_hls' | 'android_vr' | 'android';

export interface YouTubeBypassTestItem {
  strategy: ServerYouTubeProxyStrategy;
  label: string;
  ok: boolean;
  latencyMs: number | null;
  qualityLabel: string;
  statusText: string;
}

const SAFE_YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const DEFAULT_TEST_VIDEO_ID = 'dQw4w9WgXcQ';
const STREAM_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_STREAM_CACHE = 60;

// Ephemeral per-process HMAC secret to prevent open-proxy / SSRF abuse on HLS sub-playlist and segment endpoints.
const PROXY_HMAC_SECRET = crypto.randomBytes(32);

interface InnerTubeClientProfile {
  id: ServerYouTubeProxyStrategy;
  label: string;
  userAgent: string;
  clientContext: Record<string, unknown>;
}

const INNERTUBE_PROFILES: Record<ServerYouTubeProxyStrategy, InnerTubeClientProfile> = {
  ios_hls: {
    id: 'ios_hls',
    label: 'Сервер HD (iOS HLS · до 1080p)',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)',
    clientContext: {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '18.3.2.22D82',
      hl: 'ru',
      gl: 'RU',
    },
  },
  android_vr: {
    id: 'android_vr',
    label: 'Сервер VR (Android VR · MP4)',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    clientContext: {
      clientName: 'ANDROID_VR',
      clientVersion: '1.61.48',
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      osName: 'Android',
      osVersion: '12L',
      androidSdkVersion: 32,
      hl: 'ru',
      gl: 'RU',
    },
  },
  android: {
    id: 'android',
    label: 'Сервер Mobile (Android · MP4)',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    clientContext: {
      clientName: 'ANDROID',
      clientVersion: '20.10.38',
      osName: 'Android',
      osVersion: '14',
      androidSdkVersion: 34,
      hl: 'ru',
      gl: 'RU',
    },
  },
};

interface CachedResolvedStream {
  expiresAt: number;
  mp4Url?: string;
  hlsManifestUrl?: string;
  qualityLabel: string;
  mimeType: string;
}

const globalProxyStore = globalThis as typeof globalThis & {
  __ytStreamCache?: Map<string, CachedResolvedStream>;
};

const streamCache = (globalProxyStore.__ytStreamCache ??= new Map());

function signProxyUrl(targetUrl: string): string {
  return crypto
    .createHmac('sha256', PROXY_HMAC_SECRET)
    .update(targetUrl)
    .digest('base64url')
    .slice(0, 24);
}

function isAllowedGoogleVideoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'googlevideo.com' || host.endsWith('.googlevideo.com');
  } catch {
    return false;
  }
}

function verifySignedGoogleVideoUrl(rawUrl: string, sig: string): boolean {
  if (!rawUrl || !sig || !isAllowedGoogleVideoUrl(rawUrl)) return false;
  const expected = signProxyUrl(rawUrl);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function buildSignedEndpoint(endpoint: 'playlist' | 'seg', targetUrl: string): string {
  const sig = signProxyUrl(targetUrl);
  return `/api/youtube/hls/${endpoint}?u=${encodeURIComponent(targetUrl)}&s=${encodeURIComponent(sig)}`;
}

function pruneStreamCache(now: number): void {
  for (const [key, entry] of streamCache.entries()) {
    if (entry.expiresAt <= now) {
      streamCache.delete(key);
    }
  }
  while (streamCache.size >= MAX_STREAM_CACHE) {
    const oldest = streamCache.keys().next().value;
    if (!oldest) break;
    streamCache.delete(oldest);
  }
}

interface InnerTubeFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  qualityLabel?: string;
  width?: number;
  height?: number;
  bitrate?: number;
}

interface InnerTubePlayerResponse {
  playabilityStatus?: {
    status?: string;
    reason?: string;
  };
  streamingData?: {
    hlsManifestUrl?: string;
    formats?: InnerTubeFormat[];
    adaptiveFormats?: InnerTubeFormat[];
  };
}

async function resolveYouTubeStream(
  videoId: string,
  profileId: ServerYouTubeProxyStrategy,
  forceRefresh = false
): Promise<CachedResolvedStream> {
  if (!SAFE_YT_ID_RE.test(videoId)) {
    throw new Error('Некорректный ID видео YouTube');
  }

  const cacheKey = `${profileId}:${videoId}`;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = streamCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached;
    }
  }

  const profile = INNERTUBE_PROFILES[profileId];
  const resp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': profile.userAgent,
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
    },
    body: JSON.stringify({
      videoId,
      context: { client: profile.clientContext },
    }),
    signal: AbortSignal.timeout(7000),
  });

  if (!resp.ok) {
    throw new Error(`YouTube API HTTP ${resp.status}`);
  }

  const json = (await resp.json()) as InnerTubePlayerResponse;
  const playStatus = json.playabilityStatus?.status;
  if (playStatus && playStatus !== 'OK') {
    throw new Error(json.playabilityStatus?.reason || `Статус видео: ${playStatus}`);
  }

  const streaming = json.streamingData;
  if (!streaming) {
    throw new Error('YouTube не вернул поток для этого профиля');
  }

  let resolved: CachedResolvedStream;

  if (profileId === 'ios_hls') {
    const hlsUrl = streaming.hlsManifestUrl;
    if (!hlsUrl || !isAllowedGoogleVideoUrl(hlsUrl)) {
      throw new Error('HLS-манифест недоступен для этого видео');
    }
    resolved = {
      expiresAt: now + STREAM_CACHE_TTL_MS,
      hlsManifestUrl: hlsUrl,
      qualityLabel: 'до 1080p HLS',
      mimeType: 'application/vnd.apple.mpegurl',
    };
  } else {
    const formats = Array.isArray(streaming.formats) ? streaming.formats : [];
    const playableMp4 = formats
      .filter((f) => typeof f.url === 'string' && isAllowedGoogleVideoUrl(f.url))
      .sort((a, b) => {
        const aMp4 = (a.mimeType || '').includes('video/mp4') ? 1 : 0;
        const bMp4 = (b.mimeType || '').includes('video/mp4') ? 1 : 0;
        if (aMp4 !== bMp4) return bMp4 - aMp4;
        return (b.height || 0) - (a.height || 0);
      });

    const chosen = playableMp4[0];
    if (!chosen?.url) {
      throw new Error('Готовый MP4-поток со звуком не найден');
    }

    resolved = {
      expiresAt: now + STREAM_CACHE_TTL_MS,
      mp4Url: chosen.url,
      qualityLabel: chosen.qualityLabel ? `${chosen.qualityLabel} MP4` : '360p MP4',
      mimeType: (chosen.mimeType || 'video/mp4').split(';')[0].trim(),
    };
  }

  pruneStreamCache(now);
  streamCache.set(cacheKey, resolved);
  return resolved;
}

function rewriteHlsMasterManifest(manifestText: string, baseUrl: string): string {
  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, rawUri: string) => {
          try {
            const abs = new URL(rawUri, baseUrl).toString();
            if (isAllowedGoogleVideoUrl(abs)) {
              return `URI="${buildSignedEndpoint('playlist', abs)}"`;
            }
          } catch {}
          return `URI="${rawUri}"`;
        });
      }

      try {
        const abs = new URL(trimmed, baseUrl).toString();
        if (isAllowedGoogleVideoUrl(abs)) {
          return buildSignedEndpoint('playlist', abs);
        }
      } catch {}
      return line;
    })
    .join('\n');
}

function rewriteHlsMediaPlaylist(playlistText: string, baseUrl: string): string {
  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, rawUri: string) => {
          try {
            const abs = new URL(rawUri, baseUrl).toString();
            if (isAllowedGoogleVideoUrl(abs)) {
              return `URI="${buildSignedEndpoint('seg', abs)}"`;
            }
          } catch {}
          return `URI="${rawUri}"`;
        });
      }

      try {
        const abs = new URL(trimmed, baseUrl).toString();
        if (isAllowedGoogleVideoUrl(abs)) {
          return buildSignedEndpoint('seg', abs);
        }
      } catch {}
      return line;
    })
    .join('\n');
}

async function testSingleStrategy(
  strategy: ServerYouTubeProxyStrategy,
  videoId: string
): Promise<YouTubeBypassTestItem> {
  const profile = INNERTUBE_PROFILES[strategy];
  const startedAt = Date.now();
  try {
    const resolved = await resolveYouTubeStream(videoId, strategy, true);

    if (strategy === 'ios_hls' && resolved.hlsManifestUrl) {
      const masterResp = await fetch(resolved.hlsManifestUrl, {
        headers: { 'User-Agent': profile.userAgent },
        signal: AbortSignal.timeout(5000),
      });
      if (!masterResp.ok) {
        throw new Error(`HLS HTTP ${masterResp.status}`);
      }
      const masterText = await masterResp.text();
      const resolutions = Array.from(masterText.matchAll(/RESOLUTION=\d+x(\d+)/g)).map((m) =>
        Number(m[1])
      );
      const maxRes = resolutions.length > 0 ? Math.max(...resolutions) : 720;
      return {
        strategy,
        label: profile.label,
        ok: true,
        latencyMs: Math.max(1, Date.now() - startedAt),
        qualityLabel: `${maxRes}p HLS`,
        statusText: 'Работает (HD поток)',
      };
    }

    if (resolved.mp4Url) {
      const rangeResp = await fetch(resolved.mp4Url, {
        headers: {
          'User-Agent': profile.userAgent,
          Range: 'bytes=0-32767',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (rangeResp.status !== 200 && rangeResp.status !== 206) {
        throw new Error(`Поток HTTP ${rangeResp.status}`);
      }
      // Consume tiny 32KB probe so socket closes cleanly
      await rangeResp.arrayBuffer();
      return {
        strategy,
        label: profile.label,
        ok: true,
        latencyMs: Math.max(1, Date.now() - startedAt),
        qualityLabel: resolved.qualityLabel,
        statusText: 'Работает (MP4 + перемотка)',
      };
    }

    throw new Error('Поток не найден');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка проверки';
    return {
      strategy,
      label: profile.label,
      ok: false,
      latencyMs: null,
      qualityLabel: strategy === 'ios_hls' ? 'HLS' : 'MP4',
      statusText: msg.slice(0, 64),
    };
  }
}

async function pipeUpstreamResponse(
  upstream: globalThis.Response,
  req: Request,
  res: Response,
  abortController: AbortController,
  fallbackContentType: string
): Promise<void> {
  res.status(upstream.status);
  const contentType = upstream.headers.get('content-type') || fallbackContentType;
  const contentLength = upstream.headers.get('content-length');
  const contentRange = upstream.headers.get('content-range');
  const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', acceptRanges);
  res.setHeader('Cache-Control', 'no-store');
  if (contentLength) res.setHeader('Content-Length', contentLength);
  if (contentRange) res.setHeader('Content-Range', contentRange);

  if (req.method === 'HEAD' || !upstream.body) {
    abortController.abort();
    res.end();
    return;
  }

  const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    abortController.abort();
    nodeStream.destroy();
  };

  req.on('close', cleanup);
  nodeStream.on('error', () => {
    cleanup();
    if (!res.headersSent) {
      res.status(502).end();
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  nodeStream.pipe(res);
}

export function registerYouTubeProxyRoutes(app: Express): void {
  // Benchmark all server bypass strategies against a target or sample video
  app.get('/api/youtube/bypass/test', async (req: Request, res: Response) => {
    const rawId = typeof req.query['videoId'] === 'string' ? req.query['videoId'].trim() : '';
    const videoId = SAFE_YT_ID_RE.test(rawId) ? rawId : DEFAULT_TEST_VIDEO_ID;

    try {
      const strategies: ServerYouTubeProxyStrategy[] = ['ios_hls', 'android_vr', 'android'];
      const results = await Promise.all(strategies.map((s) => testSingleStrategy(s, videoId)));
      res.json({ videoId, results });
    } catch (err) {
      console.error('YouTube bypass test error:', err);
      res.status(500).json({ error: 'Не удалось выполнить тест стратегий' });
    }
  });

  // 1) HLS Master Playlist (iOS adaptive up to 1080p)
  app.get('/api/youtube/hls/master', async (req: Request, res: Response) => {
    const videoId = typeof req.query['videoId'] === 'string' ? req.query['videoId'].trim() : '';
    if (!SAFE_YT_ID_RE.test(videoId)) {
      res.status(400).send('Invalid videoId');
      return;
    }

    const ua = INNERTUBE_PROFILES.ios_hls.userAgent;
    try {
      let resolved = await resolveYouTubeStream(videoId, 'ios_hls');
      let upstream = await fetch(resolved.hlsManifestUrl!, {
        headers: { 'User-Agent': ua },
        signal: AbortSignal.timeout(8000),
      });

      if (upstream.status === 403 || upstream.status === 410) {
        resolved = await resolveYouTubeStream(videoId, 'ios_hls', true);
        upstream = await fetch(resolved.hlsManifestUrl!, {
          headers: { 'User-Agent': ua },
          signal: AbortSignal.timeout(8000),
        });
      }

      if (!upstream.ok) {
        res.status(upstream.status).send(`Upstream HLS HTTP ${upstream.status}`);
        return;
      }

      const rawManifest = await upstream.text();
      const rewritten = rewriteHlsMasterManifest(rawManifest, resolved.hlsManifestUrl!);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HLS master error';
      res.status(502).send(msg);
    }
  });

  // 2) HLS Media / Audio Sub-Playlist (rewrites segment URLs to signed /seg)
  app.get('/api/youtube/hls/playlist', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query['u'] === 'string' ? req.query['u'] : '';
    const sig = typeof req.query['s'] === 'string' ? req.query['s'] : '';

    if (!verifySignedGoogleVideoUrl(targetUrl, sig)) {
      res.status(403).send('Forbidden proxy URL');
      return;
    }

    try {
      const upstream = await fetch(targetUrl, {
        headers: { 'User-Agent': INNERTUBE_PROFILES.ios_hls.userAgent },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        res.status(upstream.status).send(`Upstream playlist HTTP ${upstream.status}`);
        return;
      }
      const rawPlaylist = await upstream.text();
      const rewritten = rewriteHlsMediaPlaylist(rawPlaylist, targetUrl);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HLS playlist error';
      res.status(502).send(msg);
    }
  });

  // 3) HLS Media / Audio / Init Segment Streamer
  app.get('/api/youtube/hls/seg', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query['u'] === 'string' ? req.query['u'] : '';
    const sig = typeof req.query['s'] === 'string' ? req.query['s'] : '';

    if (!verifySignedGoogleVideoUrl(targetUrl, sig)) {
      res.status(403).send('Forbidden segment URL');
      return;
    }

    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const headers: Record<string, string> = {
      'User-Agent': INNERTUBE_PROFILES.ios_hls.userAgent,
    };
    if (typeof req.headers.range === 'string') {
      headers['Range'] = req.headers.range;
    }

    try {
      const upstream = await fetch(targetUrl, {
        headers,
        signal: abortController.signal,
      });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      await pipeUpstreamResponse(upstream, req, res, abortController, 'video/mp2t');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      if (!res.headersSent) res.status(502).end();
    }
  });

  // 4) Direct MP4 Proxy Streamer (android_vr / android) with HTTP Range seeking support
  app.get('/api/youtube/stream', async (req: Request, res: Response) => {
    const videoId = typeof req.query['videoId'] === 'string' ? req.query['videoId'].trim() : '';
    const rawProfile = typeof req.query['profile'] === 'string' ? req.query['profile'] : 'android_vr';
    const profileId: ServerYouTubeProxyStrategy =
      rawProfile === 'android' ? 'android' : 'android_vr';

    if (!SAFE_YT_ID_RE.test(videoId)) {
      res.status(400).send('Invalid videoId');
      return;
    }

    const profile = INNERTUBE_PROFILES[profileId];
    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const upstreamHeaders: Record<string, string> = {
      'User-Agent': profile.userAgent,
    };
    if (typeof req.headers.range === 'string') {
      upstreamHeaders['Range'] = req.headers.range;
    }

    try {
      let resolved = await resolveYouTubeStream(videoId, profileId);
      let upstream = await fetch(resolved.mp4Url!, {
        headers: upstreamHeaders,
        signal: abortController.signal,
      });

      if (upstream.status === 403 || upstream.status === 410) {
        resolved = await resolveYouTubeStream(videoId, profileId, true);
        upstream = await fetch(resolved.mp4Url!, {
          headers: upstreamHeaders,
          signal: abortController.signal,
        });
      }

      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).send(`Upstream stream HTTP ${upstream.status}`);
        return;
      }

      await pipeUpstreamResponse(upstream, req, res, abortController, resolved.mimeType);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Stream proxy error';
      if (!res.headersSent) {
        res.status(502).send(msg);
      }
    }
  });
}
