import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Cpu,
  Film,
  Globe,
  HardDrive,
  Loader2,
  MessageSquare,
  Radio,
  RefreshCw,
  Server,
  Share2,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import type { ServerTrafficStats, TrafficCategoryStats } from '../types/watchparty.ts';
import { formatBytes } from '../utils/format.ts';
import { resolveServerUrl } from '../utils/serverConfig.ts';

interface ServerTrafficModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeServerUrl?: string;
}

function formatUptime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}д ${h}ч ${m}м`;
  if (h > 0) return `${h}ч ${m}м ${sec}с`;
  if (m > 0) return `${m}м ${sec}с`;
  return `${sec}с`;
}

export const ServerTrafficModal: React.FC<ServerTrafficModalProps> = ({
  isOpen,
  onClose,
  activeServerUrl,
}) => {
  const [stats, setStats] = useState<ServerTrafficStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const fetchStats = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(resolveServerUrl(`/api/server/traffic?t=${Date.now()}`), {
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as ServerTrafficStats;
      setStats(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось получить статистику сервера');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    fetchStats(false);
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      fetchStats(true);
    }, 2500);
    return () => clearInterval(timer);
  }, [isOpen, autoRefresh, fetchStats]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const combinedTotalBytes = stats ? Math.max(1, stats.totalInBytes + stats.totalOutBytes) : 1;

  const categoryRows: Array<{
    key: keyof ServerTrafficStats['categories'];
    label: string;
    subtitle: string;
    unitLabel: string;
    colorClass: string;
    icon: React.ReactNode;
    data: TrafficCategoryStats | undefined;
  }> = [
    {
      key: 'videoStream',
      label: 'Видеопоток (плеер)',
      subtitle: 'Отдача видеофайлов зрителям',
      unitLabel: 'запросов',
      colorClass: 'bg-rose-500',
      icon: <Film className="w-3.5 h-3.5 text-rose-400 shrink-0" />,
      data: stats?.categories.videoStream,
    },
    {
      key: 'videoUpload',
      label: 'Загрузка видео',
      subtitle: 'Входящие чанки от участников',
      unitLabel: 'чанков',
      colorClass: 'bg-amber-500',
      icon: <UploadCloud className="w-3.5 h-3.5 text-amber-400 shrink-0" />,
      data: stats?.categories.videoUpload,
    },
    {
      key: 'chatMedia',
      label: 'Чат и медиа',
      subtitle: 'Картинки, кружки, аудио в чатах',
      unitLabel: 'запросов',
      colorClass: 'bg-sky-500',
      icon: <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />,
      data: stats?.categories.chatMedia,
    },
    {
      key: 'p2pRelay',
      label: 'Обмен медиа (сервер)',
      subtitle: 'Ретрансляция файлов без P2P',
      unitLabel: 'запросов',
      colorClass: 'bg-emerald-500',
      icon: <Share2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />,
      data: stats?.categories.p2pRelay,
    },
    {
      key: 'socketIo',
      label: 'Socket.IO (реалтайм)',
      subtitle: 'Синхронизация, чат, рисование, WebRTC-сигналы',
      unitLabel: 'пакетов',
      colorClass: 'bg-violet-500',
      icon: <Radio className="w-3.5 h-3.5 text-violet-400 shrink-0" />,
      data: stats?.categories.socketIo,
    },
    {
      key: 'apiAndStatic',
      label: 'API и статика сайта',
      subtitle: 'Веб-приложение, стикеры, REST-запросы',
      unitLabel: 'запросов',
      colorClass: 'bg-neutral-400',
      icon: <Globe className="w-3.5 h-3.5 text-neutral-300 shrink-0" />,
      data: stats?.categories.apiAndStatic,
    },
  ];

  const ramPercent = stats
    ? Math.min(100, Math.round((stats.resources.memoryRssMb / 512) * 100))
    : 0;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center pt-[calc(0.75rem+var(--safe-top))] pb-[calc(0.75rem+var(--safe-bottom))] pl-[calc(0.75rem+var(--safe-left))] pr-[calc(0.75rem+var(--safe-right))] sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] bg-neutral-900 border border-neutral-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 bg-neutral-950/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                Статистика трафика хост-сервера
              </h2>
              <div className="text-[11px] text-neutral-400 font-mono truncate flex items-center gap-2">
                <span>
                  {activeServerUrl
                    ? activeServerUrl.replace(/^https?:\/\//, '')
                    : 'Текущий сервер'}
                </span>
                {stats && <span>· Аптайм: {formatUptime(stats.uptimeSeconds)}</span>}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <label
              className="px-2 py-1 rounded-lg bg-neutral-900 border border-neutral-800 text-[11px] text-neutral-300 flex items-center gap-1.5 cursor-pointer select-none"
              title="Автообновление каждые 2.5 секунды"
            >
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="w-3 h-3 rounded accent-emerald-500 cursor-pointer"
              />
              <span className="hidden sm:inline">Авто</span>
            </label>
            <button
              type="button"
              onClick={() => fetchStats(false)}
              className="p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white transition cursor-pointer"
              title="Обновить сейчас"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              Не удалось загрузить статистику: {error}
            </div>
          )}

          {!stats && !error ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-400">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
              <span>Собираем телеметрию сервера...</span>
            </div>
          ) : stats ? (
            <>
              {/* Top KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span>Входящий (IN)</span>
                    <ArrowDownLeft className="w-3.5 h-3.5 text-sky-400" />
                  </div>
                  <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white">
                    {formatBytes(stats.totalInBytes)}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-sky-300">
                    {formatBytes(stats.currentInBps)}/с · пик {formatBytes(stats.peakInBps)}/с
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span>Исходящий (OUT)</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-rose-400" />
                  </div>
                  <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white">
                    {formatBytes(stats.totalOutBytes)}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-rose-300">
                    {formatBytes(stats.currentOutBps)}/с · пик {formatBytes(stats.peakOutBps)}/с
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span>Всего трафика</span>
                    <Server className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                  <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-300">
                    {formatBytes(stats.totalInBytes + stats.totalOutBytes)}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-neutral-400">
                    Стримов: {stats.resources.activeStreams} · Загрузок: {stats.resources.activeUploads}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span>RAM процесса</span>
                    <Cpu className="w-3.5 h-3.5 text-amber-400" />
                  </div>
                  <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-white">
                    {stats.resources.memoryRssMb} / 512 МБ
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden mt-1">
                    <div
                      className={`h-full transition-all duration-300 ${
                        ramPercent > 80
                          ? 'bg-rose-500'
                          : ramPercent > 60
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${ramPercent}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Detailed Breakdown by Channel */}
              <div className="bg-neutral-950/75 border border-neutral-800 rounded-2xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-white">
                    Детализация трафика по каналам (с запуска сервера)
                  </h3>
                  <span className="text-[10px] font-mono text-neutral-500">
                    IN + OUT = 100%
                  </span>
                </div>

                <div className="space-y-2.5">
                  {categoryRows.map((row) => {
                    const cat = row.data || { inBytes: 0, outBytes: 0, requests: 0 };
                    const totalCat = cat.inBytes + cat.outBytes;
                    const sharePct = Math.min(100, Math.round((totalCat / combinedTotalBytes) * 1000) / 10);

                    return (
                      <div
                        key={row.key}
                        className="p-2.5 rounded-xl bg-neutral-900/70 border border-neutral-800/80 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <div className="mt-0.5">{row.icon}</div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {row.label}
                              </div>
                              <div className="text-[10px] text-neutral-500 truncate">
                                {row.subtitle}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div className="text-xs font-bold text-white">
                              {formatBytes(totalCat)}
                            </div>
                            <div className="text-[10px] text-neutral-400">
                              {sharePct}% · {cat.requests.toLocaleString('ru-RU')} {row.unitLabel}
                            </div>
                          </div>
                        </div>

                        <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                          <div
                            className={`h-full ${row.colorClass} transition-all duration-300`}
                            style={{ width: `${Math.max(totalCat > 0 ? 1.5 : 0, sharePct)}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-neutral-400">
                          <span>↓ Входящий: {formatBytes(cat.inBytes)}</span>
                          <span>↑ Исходящий: {formatBytes(cat.outBytes)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Active Rooms & Disk Storage Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-neutral-950/75 border border-neutral-800 rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Users className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Активность в комнатах</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                    <div className="p-2 rounded-lg bg-neutral-900/70 border border-neutral-800/80">
                      <div className="text-[10px] text-neutral-500 font-sans">Онлайн всего</div>
                      <div className="text-sm font-bold text-white">{stats.resources.onlineUsers}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-neutral-900/70 border border-neutral-800/80">
                      <div className="text-[10px] text-neutral-500 font-sans">Видеокомнат</div>
                      <div className="text-sm font-bold text-rose-300">{stats.resources.activeVideoRooms}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-neutral-900/70 border border-neutral-800/80">
                      <div className="text-[10px] text-neutral-500 font-sans">Комнат чата</div>
                      <div className="text-sm font-bold text-sky-300">{stats.resources.activeChatRooms}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-neutral-900/70 border border-neutral-800/80">
                      <div className="text-[10px] text-neutral-500 font-sans">Комнат обмена</div>
                      <div className="text-sm font-bold text-emerald-300">{stats.resources.activeP2PRooms}</div>
                    </div>
                  </div>
                </div>

                <div className="bg-neutral-950/75 border border-neutral-800 rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <HardDrive className="w-3.5 h-3.5 text-amber-400" />
                      <span>Занято на диске хоста</span>
                    </div>
                    <span className="text-xs font-mono font-bold text-amber-300">
                      {formatBytes(stats.resources.storage.totalBytes)}
                    </span>
                  </div>
                  <div className="space-y-1.5 text-[11px] font-mono tabular-nums">
                    <div className="flex items-center justify-between text-neutral-300">
                      <span className="font-sans text-neutral-400">Видеофайлы комнат</span>
                      <span>{formatBytes(stats.resources.storage.videoRoomsBytes)}</span>
                    </div>
                    <div className="flex items-center justify-between text-neutral-300">
                      <span className="font-sans text-neutral-400">Медиа видео-чатов</span>
                      <span>{formatBytes(stats.resources.storage.chatMediaBytes)}</span>
                    </div>
                    <div className="flex items-center justify-between text-neutral-300">
                      <span className="font-sans text-neutral-400">Медиа общих чатов</span>
                      <span>{formatBytes(stats.resources.storage.globalChatMediaBytes)}</span>
                    </div>
                    <div className="flex items-center justify-between text-neutral-300">
                      <span className="font-sans text-neutral-400">Буфер обмена (без P2P)</span>
                      <span>{formatBytes(stats.resources.storage.p2pRelayBytes)}</span>
                    </div>
                    <div className="pt-1 border-t border-neutral-800 flex items-center justify-between text-neutral-400">
                      <span className="font-sans">Heap V8</span>
                      <span>{stats.resources.heapUsedMb} МБ</span>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
