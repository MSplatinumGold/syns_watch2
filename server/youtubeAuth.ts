import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import type { Express, Request, Response } from 'express';

export const YT_STATE_COOKIE_NAME = 'yt_oauth_state_nonce';
export const YT_SESSION_COOKIE_NAME = 'yt_oauth_session';

const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly openid profile email';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_SESSIONS = 2000;
const SEARCH_CACHE_TTL_MS = 60 * 1000;
const MAX_SEARCH_CACHE = 80;
const SAFE_YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const SAFE_LIST_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;

const SESSIONS_FILE_PATH = path.join(process.cwd(), 'storage', 'yt_oauth_sessions.json');

export interface YouTubeAccountProfile {
  channelId?: string;
  channelTitle: string;
  email?: string;
  avatarUrl?: string;
}

export interface YouTubeBrowseVideo {
  videoId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
}

export interface YouTubeUserPlaylist {
  id: string;
  title: string;
  itemCount: number;
  thumbnailUrl?: string;
}

export interface YouTubeSubscriptionChannel {
  channelId: string;
  title: string;
  thumbnailUrl?: string;
}

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

interface StoredSessionEntry {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt: number;
  sessionExpiresAt: number;
  profile: YouTubeAccountProfile;
}

const globalStore = globalThis as typeof globalThis & {
  __ytOAuthPendingStates?: Map<string, PendingStateEntry>;
  __ytOAuthSessions?: Map<string, StoredSessionEntry>;
  __ytSearchCache?: Map<string, { expiresAt: number; items: YouTubeBrowseVideo[] }>;
};

const pendingStates = (globalStore.__ytOAuthPendingStates ??= new Map());
const sessions = (globalStore.__ytOAuthSessions ??= new Map());
const searchCache = (globalStore.__ytSearchCache ??= new Map());

let sessionsLoadedFromDisk = false;
let persistTimer: NodeJS.Timeout | null = null;

function loadSessionsFromDiskOnce(): void {
  if (sessionsLoadedFromDisk) return;
  sessionsLoadedFromDisk = true;
  try {
    if (!fs.existsSync(SESSIONS_FILE_PATH)) return;
    const raw = fs.readFileSync(SESSIONS_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, StoredSessionEntry>;
    const now = Date.now();
    for (const [sid, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.accessToken === 'string' &&
        typeof entry.sessionExpiresAt === 'number' &&
        entry.sessionExpiresAt > now &&
        entry.profile &&
        typeof entry.profile.channelTitle === 'string'
      ) {
        sessions.set(sid, entry);
      }
    }
  } catch {
    // Ignore corrupt cache
  }
}

function schedulePersistSessions(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    try {
      const dir = path.dirname(SESSIONS_FILE_PATH);
      if (!fs.existsSync(dir)) {
        await fsPromises.mkdir(dir, { recursive: true });
      }
      const now = Date.now();
      const obj: Record<string, StoredSessionEntry> = {};
      for (const [sid, entry] of sessions.entries()) {
        if (entry.sessionExpiresAt > now) {
          obj[sid] = entry;
        } else {
          sessions.delete(sid);
        }
      }
      await fsPromises.writeFile(SESSIONS_FILE_PATH, JSON.stringify(obj), {
        encoding: 'utf-8',
        mode: 0o600,
      });
    } catch {
      // Ignore write error
    }
  }, 500);
}

function getAppUrl(req?: Request): string {
  const envUrl = (
    process.env['APP_URL'] ||
    process.env['RENDER_EXTERNAL_URL'] ||
    ''
  ).trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  if (req) {
    const host = req.get('x-forwarded-host') || req.get('host');
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'http')
      .split(',')[0]
      .trim();
    if (host) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return 'http://localhost:3000';
}

function getExpectedOrigin(req?: Request): string {
  return new URL(getAppUrl(req)).origin;
}

function isAllowedRequestOrigin(originHeader: string | undefined, req?: Request): boolean {
  if (!originHeader) return false;
  if (originHeader === getExpectedOrigin(req)) return true;
  // Allow Capacitor Android WebView origins for logout requests
  return originHeader === 'https://localhost' || originHeader === 'capacitor://localhost';
}

function getRedirectUri(req?: Request): string {
  return `${getAppUrl(req)}/auth/callback`;
}

function getGoogleCredentials(): { clientId: string; clientSecret: string } {
  const clientId = (
    process.env['YOUTUBE_CLIENT_ID'] ||
    process.env['GOOGLE_CLIENT_ID'] ||
    ''
  ).trim();
  const clientSecret = (
    process.env['YOUTUBE_CLIENT_SECRET'] ||
    process.env['GOOGLE_CLIENT_SECRET'] ||
    ''
  ).trim();
  return { clientId, clientSecret };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

function saveSession(sessionId: string, entry: StoredSessionEntry): void {
  loadSessionsFromDiskOnce();
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.sessionExpiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  sessions.set(sessionId, entry);
  schedulePersistSessions();
}

function getSession(sessionId: string | undefined): StoredSessionEntry | null {
  loadSessionsFromDiskOnce();
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.sessionExpiresAt <= Date.now()) {
    sessions.delete(sessionId);
    schedulePersistSessions();
    return null;
  }
  return entry;
}

function deleteSession(sessionId: string | undefined): void {
  loadSessionsFromDiskOnce();
  if (!sessionId) return;
  if (sessions.delete(sessionId)) {
    schedulePersistSessions();
  }
}

async function getValidAccessToken(sessionId: string | undefined): Promise<{
  accessToken: string;
  session: StoredSessionEntry;
} | null> {
  const session = getSession(sessionId);
  if (!session || !sessionId) return null;

  if (session.tokenExpiresAt > Date.now() + 60_000) {
    return { accessToken: session.accessToken, session };
  }

  if (!session.refreshToken) {
    return null;
  }

  const { clientId, clientSecret } = getGoogleCredentials();
  if (!clientId || !clientSecret) {
    return null;
  }

  try {
    const resp = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: session.refreshToken,
      }),
      signal: AbortSignal.timeout(8000),
    });

    const data = (await resp.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!resp.ok || !data.access_token) {
      if (data.error === 'invalid_grant') {
        deleteSession(sessionId);
      }
      return null;
    }

    session.accessToken = data.access_token;
    session.tokenExpiresAt = Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000;
    saveSession(sessionId, session);
    return { accessToken: session.accessToken, session };
  } catch {
    return null;
  }
}

function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Ошибка авторизации Google' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Вход выполнен. Окно закроется автоматически.'
    : 'Не удалось войти. Вы можете закрыть это окно и попробовать снова.';

  return `<!doctype html>
<html lang="ru">
  <head><meta charset="utf-8" /><title>YouTube авторизация</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0a0a0a;color:#f5f5f5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/?tab=beta';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

function parseIsoDuration(iso?: string): string | undefined {
  if (!iso || typeof iso !== 'string') return undefined;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return undefined;
  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function pickBestThumbnail(thumbnails: Record<string, { url?: string }> | undefined, videoId?: string): string {
  const candidate =
    thumbnails?.medium?.url ||
    thumbnails?.high?.url ||
    thumbnails?.default?.url ||
    thumbnails?.standard?.url ||
    '';
  if (candidate) return candidate;
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
}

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
  const BASE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const STATE_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  app.get('/api/auth/status', async (req: Request, res: Response) => {
    const { clientId, clientSecret } = getGoogleCredentials();
    const configured = Boolean(clientId && clientSecret);
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    const valid = await getValidAccessToken(sid);
    res.json({
      configured,
      connected: Boolean(valid),
      profile: valid ? valid.session.profile : null,
      callbackUrl: getRedirectUri(req),
    });
  });

  app.get('/api/auth/url', (req: Request, res: Response) => {
    const { clientId, clientSecret } = getGoogleCredentials();
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error:
          'Вход в YouTube пока не настроен: добавьте YOUTUBE_CLIENT_ID и YOUTUBE_CLIENT_SECRET в настройки секретов.',
      });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(YT_STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: STATE_TTL_MS,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri(req),
      response_type: 'code',
      scope: YOUTUBE_SCOPE,
      access_type: 'offline',
      prompt: 'consent select_account',
      include_granted_scopes: 'true',
      state,
    });
    res.json({ url: `${GOOGLE_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[YT_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(YT_STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (error || !code || !consumeOAuthState(state, stateNonce)) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, error || 'Недействительная сессия входа (state)'));
      return;
    }

    const { clientId, clientSecret } = getGoogleCredentials();
    if (!clientId || !clientSecret) {
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Не заданы ключи OAuth на сервере'));
      return;
    }

    try {
      const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: getRedirectUri(req),
        }),
        signal: AbortSignal.timeout(10000),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error || 'Token exchange failed');
      }

      const accessToken = tokenData.access_token;
      const profile: YouTubeAccountProfile = {
        channelTitle: 'Мой YouTube',
      };

      const [channelRes, userInfoRes] = await Promise.allSettled([
        fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(6000),
        }),
        fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(6000),
        }),
      ]);

      if (userInfoRes.status === 'fulfilled' && userInfoRes.value.ok) {
        const uInfo = (await userInfoRes.value.json()) as {
          name?: string;
          email?: string;
          picture?: string;
        };
        if (uInfo.name) profile.channelTitle = uInfo.name;
        if (uInfo.email) profile.email = uInfo.email;
        if (uInfo.picture) profile.avatarUrl = uInfo.picture;
      }

      if (channelRes.status === 'fulfilled' && channelRes.value.ok) {
        const chData = (await channelRes.value.json()) as {
          items?: Array<{
            id?: string;
            snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> };
          }>;
        };
        const ch = chData.items?.[0];
        if (ch) {
          profile.channelId = ch.id;
          if (ch.snippet?.title) profile.channelTitle = ch.snippet.title;
          const chAvatar = pickBestThumbnail(ch.snippet?.thumbnails);
          if (chAvatar) profile.avatarUrl = chAvatar;
        }
      }

      const now = Date.now();
      const sessionId = crypto.randomBytes(32).toString('hex');
      saveSession(sessionId, {
        accessToken,
        refreshToken: tokenData.refresh_token,
        tokenExpiresAt: now + Math.max(60, Number(tokenData.expires_in || 3600)) * 1000,
        sessionExpiresAt: now + SESSION_TTL_MS,
        profile,
      });

      res.cookie(YT_SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: SESSION_TTL_MS,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('YouTube OAuth callback error:', err);
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Ошибка обмена OAuth-кода на токен'));
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    deleteSession(sid);
    res.clearCookie(YT_SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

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

  app.get('/api/youtube/my/likes', async (req: Request, res: Response) => {
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    const valid = await getValidAccessToken(sid);
    if (!valid) {
      res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
      return;
    }

    try {
      const resp = await fetch(
        'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=25',
        {
          headers: { Authorization: `Bearer ${valid.accessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (resp.status === 401) {
        res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
        return;
      }
      const data = (await resp.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            thumbnails?: Record<string, { url?: string }>;
          };
          contentDetails?: { duration?: string };
        }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        res.status(resp.status).json({ error: data.error?.message || 'Ошибка YouTube API' });
        return;
      }

      const items: YouTubeBrowseVideo[] = (data.items || [])
        .filter((it) => typeof it.id === 'string' && SAFE_YT_ID_RE.test(it.id))
        .map((it) => ({
          videoId: it.id!,
          title: it.snippet?.title || `YouTube (${it.id})`,
          author: it.snippet?.channelTitle || 'YouTube',
          thumbnailUrl: pickBestThumbnail(it.snippet?.thumbnails, it.id),
          durationText: parseIsoDuration(it.contentDetails?.duration),
        }));
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Не удалось загрузить понравившиеся видео' });
    }
  });

  app.get('/api/youtube/my/playlists', async (req: Request, res: Response) => {
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    const valid = await getValidAccessToken(sid);
    if (!valid) {
      res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
      return;
    }

    try {
      const resp = await fetch(
        'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25',
        {
          headers: { Authorization: `Bearer ${valid.accessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (resp.status === 401) {
        res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
        return;
      }
      const data = (await resp.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            thumbnails?: Record<string, { url?: string }>;
          };
          contentDetails?: { itemCount?: number };
        }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        res.status(resp.status).json({ error: data.error?.message || 'Ошибка YouTube API' });
        return;
      }

      const items: YouTubeUserPlaylist[] = (data.items || [])
        .filter((it) => typeof it.id === 'string' && SAFE_LIST_ID_RE.test(it.id))
        .map((it) => ({
          id: it.id!,
          title: it.snippet?.title || 'Плейлист',
          itemCount: Number(it.contentDetails?.itemCount || 0),
          thumbnailUrl: pickBestThumbnail(it.snippet?.thumbnails),
        }));
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Не удалось загрузить плейлисты' });
    }
  });

  app.get('/api/youtube/my/playlist-items', async (req: Request, res: Response) => {
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    const valid = await getValidAccessToken(sid);
    if (!valid) {
      res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
      return;
    }

    const playlistId = typeof req.query['playlistId'] === 'string' ? req.query['playlistId'].trim() : '';
    if (!SAFE_LIST_ID_RE.test(playlistId)) {
      res.status(400).json({ error: 'Некорректный ID плейлиста' });
      return;
    }

    try {
      const resp = await fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=30&playlistId=${encodeURIComponent(playlistId)}`,
        {
          headers: { Authorization: `Bearer ${valid.accessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (resp.status === 401) {
        res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
        return;
      }
      const data = (await resp.json()) as {
        items?: Array<{
          snippet?: {
            title?: string;
            videoOwnerChannelTitle?: string;
            channelTitle?: string;
            resourceId?: { videoId?: string };
            thumbnails?: Record<string, { url?: string }>;
          };
          contentDetails?: { videoId?: string };
        }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        res.status(resp.status).json({ error: data.error?.message || 'Ошибка YouTube API' });
        return;
      }

      const items: YouTubeBrowseVideo[] = [];
      for (const it of data.items || []) {
        const videoId = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId || '';
        const title = it.snippet?.title || '';
        if (!SAFE_YT_ID_RE.test(videoId) || title === 'Deleted video' || title === 'Private video') {
          continue;
        }
        items.push({
          videoId,
          title: title || `YouTube (${videoId})`,
          author: it.snippet?.videoOwnerChannelTitle || it.snippet?.channelTitle || 'YouTube',
          thumbnailUrl: pickBestThumbnail(it.snippet?.thumbnails, videoId),
        });
      }
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Не удалось загрузить видео плейлиста' });
    }
  });

  app.get('/api/youtube/my/subscriptions', async (req: Request, res: Response) => {
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    const valid = await getValidAccessToken(sid);
    if (!valid) {
      res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
      return;
    }

    try {
      const resp = await fetch(
        'https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=30&order=alphabetical',
        {
          headers: { Authorization: `Bearer ${valid.accessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (resp.status === 401) {
        res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
        return;
      }
      const data = (await resp.json()) as {
        items?: Array<{
          snippet?: {
            title?: string;
            resourceId?: { channelId?: string };
            thumbnails?: Record<string, { url?: string }>;
          };
        }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        res.status(resp.status).json({ error: data.error?.message || 'Ошибка YouTube API' });
        return;
      }

      const items: YouTubeSubscriptionChannel[] = (data.items || [])
        .map((it) => ({
          channelId: it.snippet?.resourceId?.channelId || '',
          title: it.snippet?.title || 'Канал',
          thumbnailUrl: pickBestThumbnail(it.snippet?.thumbnails),
        }))
        .filter((c) => SAFE_LIST_ID_RE.test(c.channelId));
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Не удалось загрузить подписки' });
    }
  });

  app.get('/api/youtube/my/channel-videos', async (req: Request, res: Response) => {
    const sid = req.cookies?.[YT_SESSION_COOKIE_NAME] as string | undefined;
    const valid = await getValidAccessToken(sid);
    if (!valid) {
      res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
      return;
    }

    const channelId = typeof req.query['channelId'] === 'string' ? req.query['channelId'].trim() : '';
    if (!SAFE_LIST_ID_RE.test(channelId)) {
      res.status(400).json({ error: 'Некорректный ID канала' });
      return;
    }

    try {
      const chResp = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=contentDetails&id=${encodeURIComponent(channelId)}`,
        {
          headers: { Authorization: `Bearer ${valid.accessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (chResp.status === 401) {
        res.status(401).json({ error: 'YOUTUBE_REAUTH_REQUIRED' });
        return;
      }
      const chData = (await chResp.json()) as {
        items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }>;
      };
      const uploadsPlaylistId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads || '';
      if (!SAFE_LIST_ID_RE.test(uploadsPlaylistId)) {
        res.json({ items: [] });
        return;
      }

      const listResp = await fetch(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=24&playlistId=${encodeURIComponent(uploadsPlaylistId)}`,
        {
          headers: { Authorization: `Bearer ${valid.accessToken}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      const listData = (await listResp.json()) as {
        items?: Array<{
          snippet?: {
            title?: string;
            channelTitle?: string;
            resourceId?: { videoId?: string };
            thumbnails?: Record<string, { url?: string }>;
          };
          contentDetails?: { videoId?: string };
        }>;
      };

      const items: YouTubeBrowseVideo[] = [];
      for (const it of listData.items || []) {
        const videoId = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId || '';
        const title = it.snippet?.title || '';
        if (!SAFE_YT_ID_RE.test(videoId) || title === 'Deleted video' || title === 'Private video') {
          continue;
        }
        items.push({
          videoId,
          title: title || `YouTube (${videoId})`,
          author: it.snippet?.channelTitle || 'YouTube',
          thumbnailUrl: pickBestThumbnail(it.snippet?.thumbnails, videoId),
        });
      }
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Не удалось загрузить видео канала' });
    }
  });
}
