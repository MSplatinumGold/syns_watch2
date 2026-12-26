import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../types/watchparty.ts';
import {
  CURRENT_APP_VERSION,
  CURRENT_APP_VERSION_CODE,
  compareVersions,
  isSafeUpdateUrl,
  isValidSha256,
  type AppVersionManifest,
} from '../utils/version.ts';
import { isNativeCapacitorApp, resolveServerUrl } from '../utils/serverConfig.ts';

interface CapgoUpdaterPlugin {
  notifyAppReady?: () => Promise<unknown>;
  download?: (opts: { url: string; version: string; checksum?: string }) => Promise<{ id: string; version: string }>;
  set?: (opts: { id: string; version?: string }) => Promise<unknown>;
  next?: (opts: { id: string; version?: string }) => Promise<unknown>;
}

function getCapgoPlugin(): CapgoUpdaterPlugin | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    Capacitor?: { Plugins?: { CapacitorUpdater?: CapgoUpdaterPlugin } };
  };
  return win.Capacitor?.Plugins?.CapacitorUpdater ?? null;
}

const DISMISSED_KEY = 'watchparty_dismissed_update_version';
const CHECK_THROTTLE_MS = 5 * 60 * 1000;

export interface AppUpdaterState {
  currentVersion: string;
  latest: AppVersionManifest | null;
  hasUpdate: boolean;
  isRequired: boolean;
  needsApkUpdate: boolean;
  hasOtaBundle: boolean;
  isChecking: boolean;
  isDownloading: boolean;
  dismissed: boolean;
  error: string | null;
  lastCheckedAt: number | null;
  checkNow: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

export function useAppUpdater(
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null
): AppUpdaterState {
  const [latest, setLatest] = useState<AppVersionManifest | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string>(() => {
    try {
      return sessionStorage.getItem(DISMISSED_KEY) || '';
    } catch {
      return '';
    }
  });
  const lastCheckTsRef = useRef<number>(0);
  const isNative = isNativeCapacitorApp();

  // Notify Capgo updater that current web bundle booted cleanly (enables automatic rollback on broken OTA)
  useEffect(() => {
    if (!isNative) return;
    const plugin = getCapgoPlugin();
    if (plugin && typeof plugin.notifyAppReady === 'function') {
      plugin.notifyAppReady().catch(() => {});
    }
  }, [isNative]);

  const applyManifest = useCallback((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.version !== 'string' || !obj.version.trim()) return;

    const clean: AppVersionManifest = {
      version: obj.version.trim().slice(0, 32),
      versionCode: Number.isFinite(Number(obj.versionCode)) ? Number(obj.versionCode) : 0,
      minSupportedVersion:
        typeof obj.minSupportedVersion === 'string' ? obj.minSupportedVersion.trim() : '1.0.0',
      channel: typeof obj.channel === 'string' ? obj.channel.trim() : 'Release',
      notes: typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 400) : '',
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt.trim() : '',
      webBundleUrl: isSafeUpdateUrl(obj.webBundleUrl) ? obj.webBundleUrl.trim() : undefined,
      webBundleSha256: isValidSha256(obj.webBundleSha256)
        ? obj.webBundleSha256.trim().toLowerCase()
        : undefined,
      apkVersionCode: Number.isFinite(Number(obj.apkVersionCode))
        ? Number(obj.apkVersionCode)
        : undefined,
      apkUrl: isSafeUpdateUrl(obj.apkUrl) ? obj.apkUrl.trim() : undefined,
      apkSha256: isValidSha256(obj.apkSha256) ? obj.apkSha256.trim().toLowerCase() : undefined,
      source:
        obj.source === 'github' || obj.source === 'manifest' || obj.source === 'local'
          ? obj.source
          : 'local',
    };
    setLatest(clean);
    setError(null);
    setLastCheckedAt(Date.now());
  }, []);

  const checkNow = useCallback(
    async (force = true) => {
      const now = Date.now();
      if (!force && now - lastCheckTsRef.current < CHECK_THROTTLE_MS) return;
      lastCheckTsRef.current = now;
      setIsChecking(true);
      setError(null);

      try {
        const candidates = Array.from(
          new Set([resolveServerUrl('/api/version'), '/api/version'])
        );
        let loaded = false;
        for (const url of candidates) {
          try {
            const res = await fetch(url, { cache: 'no-store' });
            if (!res.ok) continue;
            const ct = res.headers.get('content-type') || '';
            if (!ct.includes('application/json')) continue;
            const data = await res.json();
            applyManifest(data);
            loaded = true;
            break;
          } catch {
            // Try fallback origin
          }
        }
        if (!loaded) {
          setError('Не удалось проверить обновления.');
        }
      } finally {
        setIsChecking(false);
      }
    },
    [applyManifest]
  );

  // Initial check after brief delay so startup stays snappy
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkNow(false);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [checkNow]);

  // Re-check when returning to the tab (throttled to every 5 min)
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) {
        void checkNow(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [checkNow]);

  // Receive pushed version manifest immediately upon Socket.IO connect
  useEffect(() => {
    if (!socket) return;
    const onVersion = (manifest: AppVersionManifest) => {
      applyManifest(manifest);
    };
    socket.on('app:version', onVersion);
    return () => {
      socket.off('app:version', onVersion);
    };
  }, [socket, applyManifest]);

  const hasUpdate = Boolean(
    latest &&
      (compareVersions(latest.version, CURRENT_APP_VERSION) > 0 ||
        (isNative &&
          typeof latest.apkVersionCode === 'number' &&
          latest.apkVersionCode > CURRENT_APP_VERSION_CODE))
  );

  const isRequired = Boolean(
    latest && compareVersions(CURRENT_APP_VERSION, latest.minSupportedVersion) < 0
  );

  const needsApkUpdate = Boolean(
    isNative &&
      latest?.apkUrl &&
      typeof latest.apkVersionCode === 'number' &&
      latest.apkVersionCode > CURRENT_APP_VERSION_CODE
  );

  const hasOtaBundle = Boolean(isNative && latest?.webBundleUrl && !needsApkUpdate);

  const dismissed = Boolean(
    latest && !isRequired && dismissedVersion === latest.version
  );

  const dismissBanner = useCallback(() => {
    if (!latest) return;
    setDismissedVersion(latest.version);
    try {
      sessionStorage.setItem(DISMISSED_KEY, latest.version);
    } catch {}
  }, [latest]);

  const applyUpdate = useCallback(async () => {
    if (!latest) return;

    // Native Android OTA flow when @capgo/capacitor-updater is installed in the APK
    if (isNative && hasOtaBundle && latest.webBundleUrl) {
      const plugin = getCapgoPlugin();
      if (plugin && typeof plugin.download === 'function') {
        setIsDownloading(true);
        setError(null);
        try {
          const downloaded = await plugin.download({
            url: latest.webBundleUrl,
            version: latest.version,
            ...(latest.webBundleSha256 ? { checksum: latest.webBundleSha256 } : {}),
          });
          if (typeof plugin.set === 'function') {
            await plugin.set({ id: downloaded.id, version: downloaded.version });
          } else if (typeof plugin.next === 'function') {
            await plugin.next({ id: downloaded.id, version: downloaded.version });
          }
          return;
        } catch {
          setError('Ошибка загрузки OTA-пакета. Попробуйте снова или обновите APK.');
          return;
        } finally {
          setIsDownloading(false);
        }
      }
    }

    // Default Web refresh (keeps sessionStorage intact)
    window.location.reload();
  }, [isNative, hasOtaBundle, latest]);

  return {
    currentVersion: CURRENT_APP_VERSION,
    latest,
    hasUpdate,
    isRequired,
    needsApkUpdate,
    hasOtaBundle,
    isChecking,
    isDownloading,
    dismissed,
    error,
    lastCheckedAt,
    checkNow: () => checkNow(true),
    applyUpdate,
    dismissBanner,
  };
}
