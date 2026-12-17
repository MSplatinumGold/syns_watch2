// YouTube URL parser, client-side oEmbed metadata lookup, and IFrame Player API loader.

const SAFE_YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export interface YouTubePlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getPlaybackRate: () => number;
  setPlaybackRate: (suggestedRate: number) => void;
  getAvailablePlaybackRates: () => number[];
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  isMuted: () => boolean;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

export interface YouTubeNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YouTubePlayerInstance }) => void;
        onStateChange?: (event: { target: YouTubePlayerInstance; data: number }) => void;
        onPlaybackRateChange?: (event: { target: YouTubePlayerInstance; data: number }) => void;
        onError?: (event: { target: YouTubePlayerInstance; data: number }) => void;
      };
    }
  ) => YouTubePlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

let ytApiPromise: Promise<YouTubeNamespace> | null = null;

/**
 * Extracts a strict 11-character YouTube video ID from standard links, shorts, live, embed, or bare IDs.
 */
export function parseYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (SAFE_YT_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return SAFE_YT_ID_RE.test(seg) ? seg : null;
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const vParam = parsed.searchParams.get('v');
      if (vParam && SAFE_YT_ID_RE.test(vParam)) {
        return vParam;
      }

      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v')
      ) {
        return SAFE_YT_ID_RE.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Fetches track title and channel author client-side via YouTube oEmbed (no server requests needed).
 */
export async function fetchYouTubeMeta(
  videoId: string
): Promise<{ title: string; author?: string }> {
  const fallback = { title: `YouTube (${videoId})` };
  if (!SAFE_YT_ID_RE.test(videoId)) return fallback;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 3500);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(oembedUrl, { signal: ac.signal });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { title?: unknown; author_name?: unknown };
    const title =
      typeof data.title === 'string' && data.title.trim()
        ? data.title.trim().slice(0, 140)
        : fallback.title;
    const author =
      typeof data.author_name === 'string' && data.author_name.trim()
        ? data.author_name.trim().slice(0, 80)
        : undefined;
    return { title, author };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Loads https://www.youtube.com/iframe_api once and resolves with window.YT.
 */
export function loadYouTubeIframeApi(): Promise<YouTubeNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window is not available'));
  }

  const win = window as unknown as {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  };

  if (win.YT?.Player) {
    return Promise.resolve(win.YT);
  }

  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YouTubeNamespace>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('Не удалось загрузить YouTube IFrame API (проверьте доступ к youtube.com)'));
    }, 15000);

    const prevCallback = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      clearTimeout(timeoutId);
      if (win.YT?.Player) {
        resolve(win.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('YouTube Player API не инициализирован'));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        clearTimeout(timeoutId);
        ytApiPromise = null;
        reject(new Error('Ошибка сети при загрузке скрипта YouTube'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}
