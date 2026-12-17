// Dynamic server & beacon URL management for web, mirror domains, and Capacitor Android APK.
// Ensures only safe http:/https: origins are accepted and reactive subscribers update on switch.

import type { NetworkConnectionMode } from '../types/watchparty.ts';

const KEY_MANUAL_SERVER_URL = 'watchparty_server_url';
const KEY_SERVER_MODE = 'watchparty_server_mode'; // 'auto' | 'manual'
const KEY_NETWORK_MODE = 'watchparty_network_mode'; // 'host' | 'lan'
const KEY_LAN_SERVER_URL = 'watchparty_lan_server_url';
const KEY_BEACON_URL = 'watchparty_beacon_url';
const KEY_BEACON_RESOLVED_URL = 'watchparty_beacon_resolved_url';
const KEY_BEACON_UPDATED_AT = 'watchparty_beacon_updated_at';
const KEY_SERVER_HISTORY = 'watchparty_server_history';

export const DEFAULT_HOST_SERVER_URL = 'https://syns-watch2-2y10.onrender.com';

const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
const ENV_DEFAULT_SERVER_URL = normalizeServerUrl(
  metaEnv?.VITE_DEFAULT_SERVER_URL || ''
);
const ENV_DEFAULT_BEACON_URL = normalizeHttpUrl(
  metaEnv?.VITE_BEACON_URL || ''
);

export type ServerResolutionSource = 'manual' | 'beacon' | 'default' | 'origin' | 'lan';

export interface ServerConfigSnapshot {
  activeServerUrl: string; // '' means current browser origin
  source: ServerResolutionSource;
  mode: 'auto' | 'manual';
  networkMode: NetworkConnectionMode;
  lanServerUrl: string;
  manualServerUrl: string;
  beaconUrl: string;
  beaconResolvedUrl: string;
  beaconUpdatedAt: number | null;
  history: string[];
  isNativeApp: boolean;
}

const listeners = new Set<(snapshot: ServerConfigSnapshot) => void>();

function safeStorageGet(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {}
}

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (typeof win.Capacitor?.isNativePlatform === 'function') {
    try {
      return Boolean(win.Capacitor.isNativePlatform());
    } catch {}
  }
  return window.location.protocol === 'capacitor:';
}

/**
 * Validates and normalizes an HTTP/HTTPS server origin (strips paths/queries/trailing slashes).
 * Rejects javascript:, data:, file:, or malformed URLs.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const isLocalHost = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(
      candidate
    );
    candidate = `${isLocalHost ? 'http' : 'https'}://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Validates and normalizes a full HTTP/HTTPS URL (preserves path/query for Beacon URLs).
 */
export function normalizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function getServerHistory(): string[] {
  try {
    const raw = localStorage.getItem(KEY_SERVER_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item === 'string' ? normalizeServerUrl(item) : ''))
      .filter(Boolean)
      .slice(0, 3);
  } catch {
    return [];
  }
}

function pushServerHistory(url: string): void {
  const clean = normalizeServerUrl(url);
  if (!clean) return;
  const next = [clean, ...getServerHistory().filter((u) => u !== clean)].slice(0, 3);
  try {
    localStorage.setItem(KEY_SERVER_HISTORY, JSON.stringify(next));
  } catch {}
}

export function getServerConfigSnapshot(): ServerConfigSnapshot {
  const manualServerUrl = normalizeServerUrl(safeStorageGet(KEY_MANUAL_SERVER_URL));
  const rawMode = safeStorageGet(KEY_SERVER_MODE);
  const mode: 'auto' | 'manual' =
    rawMode === 'manual' && manualServerUrl ? 'manual' : 'auto';
  const rawNetworkMode = safeStorageGet(KEY_NETWORK_MODE);
  const networkMode: NetworkConnectionMode = rawNetworkMode === 'lan' ? 'lan' : 'host';
  const lanServerUrl = normalizeServerUrl(safeStorageGet(KEY_LAN_SERVER_URL));
  const storedBeacon = normalizeHttpUrl(safeStorageGet(KEY_BEACON_URL));
  const beaconUrl = storedBeacon || ENV_DEFAULT_BEACON_URL;
  const beaconResolvedUrl = normalizeServerUrl(safeStorageGet(KEY_BEACON_RESOLVED_URL));
  const rawUpdatedAt = Number(safeStorageGet(KEY_BEACON_UPDATED_AT));
  const beaconUpdatedAt = Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0 ? rawUpdatedAt : null;

  let activeServerUrl = '';
  let source: ServerResolutionSource = 'origin';

  const isNativeApp = isNativeCapacitorApp();

  if (networkMode === 'lan' && lanServerUrl) {
    activeServerUrl = lanServerUrl;
    source = 'lan';
  } else if (mode === 'manual' && manualServerUrl) {
    activeServerUrl = manualServerUrl;
    source = 'manual';
  } else if (beaconResolvedUrl) {
    activeServerUrl = beaconResolvedUrl;
    source = 'beacon';
  } else if (ENV_DEFAULT_SERVER_URL) {
    activeServerUrl = ENV_DEFAULT_SERVER_URL;
    source = 'default';
  } else if (DEFAULT_HOST_SERVER_URL) {
    activeServerUrl = DEFAULT_HOST_SERVER_URL;
    source = 'default';
  } else if (manualServerUrl) {
    activeServerUrl = manualServerUrl;
    source = 'manual';
  }

  return {
    activeServerUrl,
    source,
    mode,
    networkMode,
    lanServerUrl,
    manualServerUrl,
    beaconUrl,
    beaconResolvedUrl,
    beaconUpdatedAt,
    history: getServerHistory(),
    isNativeApp,
  };
}

function notifyListeners(): void {
  const snap = getServerConfigSnapshot();
  listeners.forEach((cb) => cb(snap));
}

export function subscribeServerConfig(cb: (snapshot: ServerConfigSnapshot) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getActiveServerUrl(): string {
  return getServerConfigSnapshot().activeServerUrl;
}

export function getSocketServerUrl(): string | undefined {
  const active = getActiveServerUrl();
  return active || undefined;
}

/**
 * Resolves relative server routes (/api/...) against the active remote server URL.
 * Keeps local bundled assets (/stickers/...) and blob/data URLs local.
 */
export function resolveServerUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (
    pathOrUrl.startsWith('blob:') ||
    pathOrUrl.startsWith('data:') ||
    pathOrUrl.startsWith('http://') ||
    pathOrUrl.startsWith('https://')
  ) {
    return pathOrUrl;
  }
  if (pathOrUrl.startsWith('/stickers/')) {
    return pathOrUrl;
  }
  const active = getActiveServerUrl();
  if (!active) return pathOrUrl;
  const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${active}${cleanPath}`;
}

/**
 * Always resolves a relative server route against the active remote server URL
 * (used for server-hosted dynamic stickers in Capacitor APK).
 */
export function resolveRemoteServerUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (
    pathOrUrl.startsWith('blob:') ||
    pathOrUrl.startsWith('data:') ||
    pathOrUrl.startsWith('http://') ||
    pathOrUrl.startsWith('https://')
  ) {
    return pathOrUrl;
  }
  const active = getActiveServerUrl();
  if (!active) return pathOrUrl;
  const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${active}${cleanPath}`;
}

export function setManualServerUrl(rawUrl: string): { ok: boolean; url: string } {
  const clean = normalizeServerUrl(rawUrl);
  if (!clean) {
    return { ok: false, url: '' };
  }
  safeStorageSet(KEY_MANUAL_SERVER_URL, clean);
  safeStorageSet(KEY_SERVER_MODE, 'manual');
  pushServerHistory(clean);
  notifyListeners();
  return { ok: true, url: clean };
}

export function clearManualServerOverride(): void {
  safeStorageSet(KEY_MANUAL_SERVER_URL, '');
  safeStorageSet(KEY_SERVER_MODE, 'auto');
  notifyListeners();
}

export function setNetworkConnectionMode(networkMode: NetworkConnectionMode): void {
  safeStorageSet(KEY_NETWORK_MODE, networkMode);
  notifyListeners();
}

export function setLanServerUrl(rawUrl: string): { ok: boolean; url: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    safeStorageSet(KEY_LAN_SERVER_URL, '');
    notifyListeners();
    return { ok: true, url: '' };
  }
  const withDefaultPort =
    !/:\d+($|\/)/.test(trimmed) &&
    /^(https?:\/\/)?(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.|localhost|127\.0\.0\.1)/i.test(trimmed)
      ? `${trimmed.replace(/\/+$/, '')}:3000`
      : trimmed;
  const clean = normalizeServerUrl(withDefaultPort);
  if (!clean) {
    return { ok: false, url: '' };
  }
  safeStorageSet(KEY_LAN_SERVER_URL, clean);
  safeStorageSet(KEY_NETWORK_MODE, 'lan');
  notifyListeners();
  return { ok: true, url: clean };
}

/**
 * Attempts to detect local LAN IPv4 prefixes via WebRTC host ICE candidates (best-effort; browsers may mask with mDNS).
 */
export async function detectLocalLanSubnets(): Promise<string[]> {
  const prefixes = new Set<string>();
  if (typeof window !== 'undefined' && /^(\d{1,3}\.){3}\d{1,3}$/.test(window.location.hostname)) {
    const parts = window.location.hostname.split('.');
    prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
  }
  if (typeof RTCPeerConnection === 'function') {
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel('lan-probe');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 650);
        pc.onicecandidate = (ev) => {
          const cand = ev.candidate?.candidate;
          if (!cand) {
            clearTimeout(timer);
            resolve();
            return;
          }
          const match = cand.match(/\b((?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3})\.\d{1,3}\b/);
          if (match?.[1]) {
            prefixes.add(match[1]);
          }
        };
      });
      pc.close();
    } catch {}
  }
  // Common home/office Wi-Fi subnets fallback
  prefixes.add('192.168.1');
  prefixes.add('192.168.0');
  return Array.from(prefixes).slice(0, 3);
}

/**
 * Probes local Wi-Fi IP addresses on port 3000 for an active SyncWatch backend (/api/health).
 */
export async function scanLocalNetworkServers(
  onProgress?: (checked: number, total: number) => void
): Promise<Array<{ url: string; latencyMs: number }>> {
  const subnets = await detectLocalLanSubnets();
  const candidates: string[] = [];
  for (const prefix of subnets) {
    // Check typical static/router/PC host suffixes first, then remainder of first subnet
    const priorityOctets = [1, 2, 10, 20, 50, 100, 101, 102, 105, 110, 150, 200];
    const seen = new Set<number>();
    for (const o of priorityOctets) {
      seen.add(o);
      candidates.push(`http://${prefix}.${o}:3000`);
    }
    if (prefix === subnets[0]) {
      for (let o = 3; o <= 254; o++) {
        if (!seen.has(o)) {
          candidates.push(`http://${prefix}.${o}:3000`);
        }
      }
    }
  }

  const found: Array<{ url: string; latencyMs: number }> = [];
  const BATCH_SIZE = 32;
  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const batch = candidates.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (url) => {
        const res = await testServerConnection(url, 650);
        if (res.ok && res.latencyMs) {
          return { url, latencyMs: res.latencyMs };
        }
        return null;
      })
    );
    for (const r of results) {
      if (r) found.push(r);
    }
    onProgress?.(Math.min(i + batch.length, candidates.length), candidates.length);
    if (found.length > 0 && i >= 64) break;
  }
  return found.sort((a, b) => a.latencyMs - b.latencyMs);
}

export function setBeaconUrl(rawUrl: string): { ok: boolean; url: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    safeStorageSet(KEY_BEACON_URL, '');
    safeStorageSet(KEY_BEACON_RESOLVED_URL, '');
    safeStorageSet(KEY_BEACON_UPDATED_AT, '');
    notifyListeners();
    return { ok: true, url: '' };
  }
  const clean = normalizeHttpUrl(trimmed);
  if (!clean) {
    return { ok: false, url: '' };
  }
  safeStorageSet(KEY_BEACON_URL, clean);
  notifyListeners();
  return { ok: true, url: clean };
}

/**
 * Extracts a safe http/https server URL from either plain-text or JSON beacon payloads.
 * Supports:
 * - Plain text: "https://my-host.onrender.com" (comments starting with # are ignored)
 * - JSON: {"serverUrl":"https://..."} or {"url":"https://..."} or {"host":"https://..."}
 */
export function parseBeaconPayload(rawPayload: string): string {
  const text = rawPayload.trim();
  if (!text) return '';

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const candidate =
        (typeof parsed.serverUrl === 'string' && parsed.serverUrl) ||
        (typeof parsed.url === 'string' && parsed.url) ||
        (typeof parsed.host === 'string' && parsed.host) ||
        (typeof parsed.server === 'string' && parsed.server) ||
        '';
      return normalizeServerUrl(candidate);
    } catch {
      return '';
    }
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  for (const line of lines) {
    const firstToken = line.split(/\s+/)[0];
    const clean = normalizeServerUrl(firstToken);
    if (clean) return clean;
  }

  return '';
}

export async function fetchBeaconServerUrl(
  rawBeaconUrl?: string,
  options: { switchToAuto?: boolean; timeoutMs?: number } = {}
): Promise<{ ok: boolean; serverUrl?: string; error?: string }> {
  const snapshot = getServerConfigSnapshot();
  const targetBeacon = normalizeHttpUrl(rawBeaconUrl ?? snapshot.beaconUrl);
  if (!targetBeacon) {
    return { ok: false, error: 'Некорректная ссылка-маяк (нужен http:// или https://)' };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), options.timeoutMs ?? 6000);

  try {
    const cacheBustSep = targetBeacon.includes('?') ? '&' : '?';
    const res = await fetch(`${targetBeacon}${cacheBustSep}_t=${Date.now()}`, {
      cache: 'no-store',
      signal: ac.signal,
    });
    if (!res.ok) {
      return { ok: false, error: `Маяк ответил с ошибкой HTTP ${res.status}` };
    }
    const bodyText = await res.text();
    const resolved = parseBeaconPayload(bodyText);
    if (!resolved) {
      return { ok: false, error: 'В файле маяка не найден корректный URL сервера' };
    }

    safeStorageSet(KEY_BEACON_URL, targetBeacon);
    safeStorageSet(KEY_BEACON_RESOLVED_URL, resolved);
    safeStorageSet(KEY_BEACON_UPDATED_AT, String(Date.now()));
    pushServerHistory(resolved);

    if (options.switchToAuto) {
      safeStorageSet(KEY_SERVER_MODE, 'auto');
    }

    notifyListeners();
    return { ok: true, serverUrl: resolved };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort ? 'Таймаут загрузки ссылки-маяка' : 'Не удалось загрузить маяк (проверьте сеть/CORS)',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testServerConnection(
  rawServerUrl: string,
  timeoutMs = 7000
): Promise<{ ok: boolean; latencyMs?: number; normalizedUrl?: string; error?: string }> {
  const base = rawServerUrl.trim() === '' ? '' : normalizeServerUrl(rawServerUrl);
  if (rawServerUrl.trim() !== '' && !base) {
    return { ok: false, error: 'Некорректный адрес сервера' };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    const target = base ? `${base}/api/health?t=${Date.now()}` : `/api/health?t=${Date.now()}`;
    const res = await fetch(target, { cache: 'no-store', signal: ac.signal });
    if (!res.ok) {
      return { ok: false, normalizedUrl: base, error: `Сервер вернул HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) {
      return { ok: false, normalizedUrl: base, error: 'Некорректный ответ сервера' };
    }
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    return { ok: true, latencyMs, normalizedUrl: base };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      normalizedUrl: base,
      error: isAbort
        ? 'Сервер не ответил вовремя (возможно, Render ещё просыпается)'
        : 'Нет ответа от сервера',
    };
  } finally {
    clearTimeout(timer);
  }
}

export type InviteTargetKind = 'video' | 'chat' | 'beta';

/**
 * QR code button is strictly reserved for PC/desktop browsers (never APK or mobile touch devices).
 */
export function isDesktopQrSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (isNativeCapacitorApp()) return false;
  const finePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
      : true;
  return finePointer && window.innerWidth >= 768;
}

/**
 * Builds a shareable invite link carrying room code, target section, and current host server URL.
 */
export function buildInviteUrl(kind: InviteTargetKind, code: string): string {
  const cleanCode = code.trim().toLowerCase();
  const active = getActiveServerUrl();
  const baseWebUrl =
    active ||
    (typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : '');
  const serverParam =
    active ||
    (typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : '');

  if (!baseWebUrl) {
    if (kind === 'chat') return `?tab=chat&chatCode=${encodeURIComponent(cleanCode)}`;
    if (kind === 'beta') return `?tab=beta&ytRoom=${encodeURIComponent(cleanCode)}`;
    return `?room=${encodeURIComponent(cleanCode)}`;
  }

  const url = new URL(baseWebUrl);
  if (kind === 'chat') {
    url.searchParams.set('tab', 'chat');
    url.searchParams.set('chatCode', cleanCode);
  } else if (kind === 'beta') {
    url.searchParams.set('tab', 'beta');
    url.searchParams.set('ytRoom', cleanCode);
  } else {
    url.searchParams.set('room', cleanCode);
  }
  if (serverParam) {
    url.searchParams.set('server', serverParam);
  }
  return url.toString();
}

/**
 * Builds a shareable invite link carrying both room code and current host server URL.
 */
export function buildRoomInviteUrl(roomId: string): string {
  return buildInviteUrl('video', roomId);
}

/**
 * Parses either a plain room code ("4829") or a pasted invite URL containing ?room=..., ?chatCode=..., ?ytRoom=..., &server=...
 */
export function parseInviteInput(rawInput: string): {
  roomId: string;
  serverUrl?: string;
  kind?: InviteTargetKind;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) return { roomId: '' };

  if (
    trimmed.includes('://') ||
    trimmed.includes('room=') ||
    trimmed.includes('chatCode=') ||
    trimmed.includes('ytRoom=')
  ) {
    try {
      const normalized = trimmed.startsWith('?')
        ? `https://placeholder.local/${trimmed}`
        : !trimmed.includes('://')
        ? `https://${trimmed}`
        : trimmed;
      const parsed = new URL(normalized);
      const roomParam = parsed.searchParams.get('room');
      const chatParam = parsed.searchParams.get('chatCode');
      const ytParam = parsed.searchParams.get('ytRoom');
      const serverParam = parsed.searchParams.get('server');
      const resolvedServer =
        (serverParam ? normalizeServerUrl(serverParam) : '') ||
        (trimmed.includes('://') && !parsed.hostname.endsWith('.local') ? parsed.origin : '');

      if (ytParam) {
        return {
          roomId: ytParam.trim().toLowerCase(),
          serverUrl: resolvedServer || undefined,
          kind: 'beta',
        };
      }
      if (chatParam) {
        return {
          roomId: chatParam.trim().toLowerCase(),
          serverUrl: resolvedServer || undefined,
          kind: 'chat',
        };
      }
      if (roomParam) {
        return {
          roomId: roomParam.trim().toLowerCase(),
          serverUrl: resolvedServer || undefined,
          kind: 'video',
        };
      }
    } catch {}
  }

  return { roomId: trimmed.toLowerCase() };
}
