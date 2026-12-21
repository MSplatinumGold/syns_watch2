import { normalizeServerUrl, resolveServerUrl } from './serverConfig.ts';

export type YouTubeBypassStrategyId = 'direct' | 'ios_hls' | 'android_vr' | 'android';
export type ServerYouTubeBypassStrategyId = Exclude<YouTubeBypassStrategyId, 'direct'>;

export interface YouTubeBypassConfig {
  enabled: boolean;
  strategy: ServerYouTubeBypassStrategyId;
  customRelayUrl: string; // Optional user-supplied relay origin; '' means active app server (Render/origin)
}

export interface YouTubeStrategyBenchmarkResult {
  strategy: YouTubeBypassStrategyId;
  label: string;
  description: string;
  ok: boolean;
  latencyMs: number | null;
  qualityLabel: string;
  statusText: string;
  isServerProxy: boolean;
}

export interface AdminFreeBypassTool {
  id: string;
  name: string;
  platforms: string;
  description: string;
  githubUrl: string;
  repoSlug: string;
}

export const ADMIN_FREE_BYPASS_TOOLS: AdminFreeBypassTool[] = [
  {
    id: 'byedpi',
    name: 'ByeDPI (ciadpi)',
    platforms: 'Windows / Linux / macOS',
    description:
      'Локальный SOCKS5-прокси без драйвера WinDivert и без прав администратора. Режет пакеты для обхода блокировки в браузере.',
    githubUrl: 'https://github.com/hufrea/byedpi/releases',
    repoSlug: 'hufrea/byedpi',
  },
  {
    id: 'spoofdpi',
    name: 'SpoofDPI',
    platforms: 'Windows / macOS / Linux',
    description:
      'Лёгкий консольный обход DPI в 1 клик без установки и без прав администратора.',
    githubUrl: 'https://github.com/xvzc/spoofdpi/releases',
    repoSlug: 'xvzc/spoofdpi',
  },
  {
    id: 'byebyedpi',
    name: 'ByeByeDPI',
    platforms: 'Android APK',
    description:
      'Мобильное приложение без root-прав (режим локального VPN) с встроенным подбором стратегий обхода.',
    githubUrl: 'https://github.com/romanvht/ByeByeDPI/releases',
    repoSlug: 'romanvht/ByeByeDPI',
  },
];

const KEY_BYPASS_ENABLED = 'syncwatch_yt_bypass_enabled';
const KEY_BYPASS_STRATEGY = 'syncwatch_yt_bypass_strategy';
const KEY_CUSTOM_RELAY = 'syncwatch_yt_custom_relay_url';

const listeners = new Set<(cfg: YouTubeBypassConfig) => void>();

export function getYouTubeBypassConfig(): YouTubeBypassConfig {
  try {
    const enabled = localStorage.getItem(KEY_BYPASS_ENABLED) === 'true';
    const rawStrat = localStorage.getItem(KEY_BYPASS_STRATEGY);
    const strategy: ServerYouTubeBypassStrategyId =
      rawStrat === 'android_vr' || rawStrat === 'android' || rawStrat === 'ios_hls'
        ? rawStrat
        : 'ios_hls';
    const customRelayUrl = normalizeServerUrl(localStorage.getItem(KEY_CUSTOM_RELAY) || '');
    return { enabled, strategy, customRelayUrl };
  } catch {
    return { enabled: false, strategy: 'ios_hls', customRelayUrl: '' };
  }
}

function notifyBypassListeners(): void {
  const snap = getYouTubeBypassConfig();
  listeners.forEach((cb) => cb(snap));
}

export function subscribeYouTubeBypassConfig(
  cb: (cfg: YouTubeBypassConfig) => void
): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function setYouTubeBypassEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(KEY_BYPASS_ENABLED, enabled ? 'true' : 'false');
  } catch {}
  notifyBypassListeners();
}

export function setYouTubeBypassStrategy(strategy: ServerYouTubeBypassStrategyId): void {
  try {
    localStorage.setItem(KEY_BYPASS_STRATEGY, strategy);
  } catch {}
  notifyBypassListeners();
}

export function setYouTubeCustomRelayUrl(rawUrl: string): { ok: boolean; url: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    try {
      localStorage.removeItem(KEY_CUSTOM_RELAY);
    } catch {}
    notifyBypassListeners();
    return { ok: true, url: '' };
  }
  const clean = normalizeServerUrl(trimmed);
  if (!clean) {
    return { ok: false, url: '' };
  }
  try {
    localStorage.setItem(KEY_CUSTOM_RELAY, clean);
  } catch {}
  notifyBypassListeners();
  return { ok: true, url: clean };
}

export function getEffectiveYouTubeBypassStrategy(
  cfg: YouTubeBypassConfig
): YouTubeBypassStrategyId {
  return cfg.enabled ? cfg.strategy : 'direct';
}

export function getYouTubeStrategyShortLabel(strategy: YouTubeBypassStrategyId): string {
  switch (strategy) {
    case 'ios_hls':
      return 'Обход HD (HLS)';
    case 'android_vr':
      return 'Обход VR (MP4)';
    case 'android':
      return 'Обход Mobile';
    default:
      return 'Напрямую';
  }
}

export function resolveYouTubeRelayEndpoint(
  path: string,
  customRelayUrl?: string
): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const cleanCustom = customRelayUrl ? normalizeServerUrl(customRelayUrl) : '';
  if (cleanCustom) {
    return `${cleanCustom}${cleanPath}`;
  }
  return resolveServerUrl(cleanPath);
}

export function buildYouTubeProxyMediaUrl(
  videoId: string,
  strategy: ServerYouTubeBypassStrategyId,
  customRelayUrl?: string
): string {
  if (strategy === 'ios_hls') {
    return resolveYouTubeRelayEndpoint(
      `/api/youtube/hls/master?videoId=${encodeURIComponent(videoId)}`,
      customRelayUrl
    );
  }
  return resolveYouTubeRelayEndpoint(
    `/api/youtube/stream?videoId=${encodeURIComponent(videoId)}&profile=${encodeURIComponent(
      strategy
    )}`,
    customRelayUrl
  );
}

/**
 * Probes direct browser connectivity to YouTube (oEmbed + ytimg thumbnail) without server proxy.
 */
async function probeDirectYouTubeClient(
  videoId: string
): Promise<YouTubeStrategyBenchmarkResult> {
  const startedAt = performance.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4500);

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;

    const thumbPromise = new Promise<void>((resolve, reject) => {
      const img = new Image();
      const imgTimer = setTimeout(() => reject(new Error('Таймаут ytimg')), 4200);
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        clearTimeout(imgTimer);
        resolve();
      };
      img.onerror = () => {
        clearTimeout(imgTimer);
        reject(new Error('ytimg недоступен'));
      };
      img.src = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg?_t=${Date.now()}`;
    });

    const apiPromise = fetch(oembedUrl, { signal: ac.signal, cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    });

    await Promise.all([apiPromise, thumbPromise]);
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));

    return {
      strategy: 'direct',
      label: 'Напрямую (YouTube IFrame)',
      description: 'Без нагрузки на сервер. Работает с VPN, ByeDPI или без блокировки.',
      ok: true,
      latencyMs,
      qualityLabel: 'до 4K',
      statusText: 'Доступен напрямую',
      isServerProxy: false,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      strategy: 'direct',
      label: 'Напрямую (YouTube IFrame)',
      description: 'Без нагрузки на сервер. Работает с VPN, ByeDPI или без блокировки.',
      ok: false,
      latencyMs: null,
      qualityLabel: 'IFrame',
      statusText: isAbort ? 'Таймаут (блокировка провайдера)' : 'Недоступен напрямую',
      isServerProxy: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Benchmarks all 4 YouTube playback channels concurrently:
 * 1) Direct client IFrame
 * 2) Server HD (iOS HLS up to 1080p)
 * 3) Server VR (Android VR MP4)
 * 4) Server Mobile (Android MP4)
 */
export async function runYouTubeBypassBenchmark(
  videoId = 'dQw4w9WgXcQ',
  customRelayUrl = ''
): Promise<YouTubeStrategyBenchmarkResult[]> {
  const safeId = /^[a-zA-Z0-9_-]{11}$/.test(videoId) ? videoId : 'dQw4w9WgXcQ';

  const serverProbePromise = (async (): Promise<YouTubeStrategyBenchmarkResult[]> => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 11000);
    try {
      const endpoint = resolveYouTubeRelayEndpoint(
        `/api/youtube/bypass/test?videoId=${encodeURIComponent(safeId)}`,
        customRelayUrl
      );
      const res = await fetch(endpoint, { cache: 'no-store', signal: ac.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        results?: Array<{
          strategy: ServerYouTubeBypassStrategyId;
          label: string;
          ok: boolean;
          latencyMs: number | null;
          qualityLabel: string;
          statusText: string;
        }>;
      };
      const descriptions: Record<ServerYouTubeBypassStrategyId, string> = {
        ios_hls: 'Адаптивный поток через сервер с автовыбором качества до 1080p.',
        android_vr: 'Прямой MP4-поток через сервер (быстрый старт и перемотка).',
        android: 'Резервный MP4-канал через сервер с другим набором CDN.',
      };
      return (data.results || []).map((item) => ({
        strategy: item.strategy,
        label: item.label,
        description: descriptions[item.strategy] || 'Поток через сервер-обход.',
        ok: Boolean(item.ok),
        latencyMs: typeof item.latencyMs === 'number' ? item.latencyMs : null,
        qualityLabel: item.qualityLabel || 'MP4',
        statusText: item.statusText || (item.ok ? 'Работает' : 'Недоступен'),
        isServerProxy: true,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Сервер не ответил';
      return [
        {
          strategy: 'ios_hls',
          label: 'Сервер HD (iOS HLS · до 1080p)',
          description: 'Адаптивный поток через сервер.',
          ok: false,
          latencyMs: null,
          qualityLabel: 'HLS',
          statusText: msg.slice(0, 50),
          isServerProxy: true,
        },
        {
          strategy: 'android_vr',
          label: 'Сервер VR (Android VR · MP4)',
          description: 'Прямой MP4-поток через сервер.',
          ok: false,
          latencyMs: null,
          qualityLabel: 'MP4',
          statusText: msg.slice(0, 50),
          isServerProxy: true,
        },
        {
          strategy: 'android',
          label: 'Сервер Mobile (Android · MP4)',
          description: 'Резервный MP4-канал через сервер.',
          ok: false,
          latencyMs: null,
          qualityLabel: 'MP4',
          statusText: msg.slice(0, 50),
          isServerProxy: true,
        },
      ];
    } finally {
      clearTimeout(timer);
    }
  })();

  const [directResult, serverResults] = await Promise.all([
    probeDirectYouTubeClient(safeId),
    serverProbePromise,
  ]);

  return [directResult, ...serverResults];
}
