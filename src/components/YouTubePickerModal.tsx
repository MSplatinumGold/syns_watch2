import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Youtube,
  Search,
  X,
  Play,
  Plus,
  Check,
  Clock,
  Loader2,
  AlertCircle,
  Film,
  RefreshCw,
} from 'lucide-react';
import type { BetaVideoProvider } from '../types/watchparty.ts';
import { resolveServerUrl } from '../utils/serverConfig.ts';
import { fetchRutubeMeta, parseRutubeVideoId, searchRutubeVideos } from '../utils/rutube.ts';
import { fetchYouTubeMeta, parseYouTubeVideoId } from '../utils/youtube.ts';

export interface YouTubeBrowseVideo {
  videoId: string;
  provider?: BetaVideoProvider;
  title: string;
  author: string;
  thumbnailUrl: string;
  durationText?: string;
  viewCountText?: string;
  publishedText?: string;
}

type PickerTab = 'search' | 'rutube' | 'recent';

const STORAGE_RECENT_KEY = 'syncwatch_yt_recent_videos';
const MAX_RECENT_VIDEOS = 24;

function getVideoKey(video: Pick<YouTubeBrowseVideo, 'provider' | 'videoId'>): string {
  return `${video.provider || 'youtube'}:${video.videoId}`;
}

function loadRecentVideos(): YouTubeBrowseVideo[] {
  try {
    const raw = localStorage.getItem(STORAGE_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is YouTubeBrowseVideo =>
        Boolean(v && typeof v.videoId === 'string' && typeof v.title === 'string')
    );
  } catch {
    return [];
  }
}

function recordRecentVideo(video: YouTubeBrowseVideo): YouTubeBrowseVideo[] {
  const key = getVideoKey(video);
  const prev = loadRecentVideos();
  const next = [video, ...prev.filter((v) => getVideoKey(v) !== key)].slice(0, MAX_RECENT_VIDEOS);
  try {
    localStorage.setItem(STORAGE_RECENT_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

interface YouTubePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectVideo: (video: YouTubeBrowseVideo, playNow: boolean) => void;
}

export const YouTubePickerModal: React.FC<YouTubePickerModalProps> = ({
  isOpen,
  onClose,
  onSelectVideo,
}) => {
  const [activeTab, setActiveTab] = useState<PickerTab>('search');
  const [searchQuery, setSearchQuery] = useState('');

  const [ytResults, setYtResults] = useState<YouTubeBrowseVideo[]>([]);
  const [isSearchingYt, setIsSearchingYt] = useState(false);
  const [ytError, setYtError] = useState('');

  const [rtResults, setRtResults] = useState<YouTubeBrowseVideo[]>([]);
  const [isSearchingRt, setIsSearchingRt] = useState(false);
  const [rtError, setRtError] = useState('');

  const [recentVideos, setRecentVideos] = useState<YouTubeBrowseVideo[]>(() => loadRecentVideos());
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const searchInputRef = useRef<HTMLInputElement>(null);

  const runYouTubeSearch = useCallback(async (query: string) => {
    setIsSearchingYt(true);
    setYtError('');
    try {
      const directId = parseYouTubeVideoId(query);
      if (directId && query.trim().length > 0) {
        const meta = await fetchYouTubeMeta(directId);
        setYtResults([
          {
            videoId: directId,
            provider: 'youtube',
            title: meta.title,
            author: meta.author || 'YouTube',
            thumbnailUrl: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
          },
        ]);
        return;
      }

      const path = `/api/youtube/search?q=${encodeURIComponent(query)}`;
      const primaryUrl = resolveServerUrl(path);
      const urls = primaryUrl !== path ? [primaryUrl, path] : [primaryUrl];
      let payload: { items?: YouTubeBrowseVideo[]; error?: string } | null = null;
      let lastErr = '';

      for (const url of urls) {
        try {
          const res = await fetch(url, { cache: 'no-store' });
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (!ct.includes('application/json')) continue;
          const data = (await res.json()) as { items?: YouTubeBrowseVideo[]; error?: string };
          if (res.ok && Array.isArray(data.items)) {
            payload = data;
            break;
          }
          if (data?.error) lastErr = data.error;
        } catch (e) {
          lastErr = e instanceof Error ? e.message : '';
        }
      }

      if (!payload) {
        throw new Error(lastErr || 'Не удалось загрузить видео YouTube');
      }
      const normalized = (Array.isArray(payload.items) ? payload.items : []).map((v) => ({
        ...v,
        provider: 'youtube' as const,
      }));
      setYtResults(normalized);
    } catch (err) {
      setYtError(err instanceof Error ? err.message : 'Ошибка поиска YouTube');
    } finally {
      setIsSearchingYt(false);
    }
  }, []);

  const runRutubeSearch = useCallback(async (query: string) => {
    setIsSearchingRt(true);
    setRtError('');
    try {
      const directId = parseRutubeVideoId(query);
      if (directId && query.trim().length > 0) {
        const meta = await fetchRutubeMeta(directId, resolveServerUrl);
        setRtResults([
          {
            videoId: directId,
            provider: 'rutube',
            title: meta.title,
            author: meta.author || 'Rutube',
            thumbnailUrl: meta.thumbnailUrl || '',
          },
        ]);
        return;
      }

      const items = await searchRutubeVideos(query, resolveServerUrl);
      setRtResults(items);
    } catch (err) {
      setRtError(err instanceof Error ? err.message : 'Ошибка поиска Rutube');
    } finally {
      setIsSearchingRt(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setRecentVideos(loadRecentVideos());
    if (activeTab === 'search' && ytResults.length === 0) {
      void runYouTubeSearch('');
    }
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [isOpen, activeTab, runYouTubeSearch, ytResults.length]);

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === 'rutube' && rtResults.length === 0 && !isSearchingRt && !rtError) {
      void runRutubeSearch('');
    }
  }, [isOpen, activeTab, rtResults.length, isSearchingRt, rtError, runRutubeSearch]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (parseRutubeVideoId(searchQuery)) {
      setActiveTab('rutube');
      void runRutubeSearch(searchQuery);
      return;
    }
    if (parseYouTubeVideoId(searchQuery)) {
      setActiveTab('search');
      void runYouTubeSearch(searchQuery);
      return;
    }
    if (activeTab === 'rutube') {
      void runRutubeSearch(searchQuery);
    } else {
      setActiveTab('search');
      void runYouTubeSearch(searchQuery);
    }
  };

  const handlePickVideo = (video: YouTubeBrowseVideo, playNow: boolean) => {
    const updated = recordRecentVideo(video);
    setRecentVideos(updated);
    onSelectVideo(video, playNow);
    if (playNow) {
      onClose();
    } else {
      const key = getVideoKey(video);
      setQueuedIds((prev) => ({ ...prev, [key]: true }));
      setTimeout(() => {
        setQueuedIds((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }, 1500);
    }
  };

  if (!isOpen) return null;

  const isCurrentBusy = activeTab === 'rutube' ? isSearchingRt : isSearchingYt;

  const renderVideoGrid = (videos: YouTubeBrowseVideo[], emptyTitle: string, emptyHint: string) => {
    if (videos.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
          <Film className="w-8 h-8 text-neutral-600 mb-2" />
          <p className="text-sm font-medium text-neutral-300">{emptyTitle}</p>
          <p className="text-xs text-neutral-500 mt-1 max-w-sm">{emptyHint}</p>
        </div>
      );
    }

    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {videos.map((video) => {
          const key = getVideoKey(video);
          const isRutube = video.provider === 'rutube';
          const isQueued = Boolean(queuedIds[key]);
          const imgFailed = Boolean(brokenImages[key]) || !video.thumbnailUrl;
          return (
            <div
              key={key}
              className={`group bg-neutral-950/90 border border-neutral-800 ${
                isRutube ? 'hover:border-sky-500/50' : 'hover:border-rose-500/50'
              } rounded-2xl overflow-hidden flex flex-col transition`}
            >
              <button
                type="button"
                onClick={() => handlePickVideo(video, true)}
                className="relative aspect-video w-full bg-neutral-900 overflow-hidden cursor-pointer text-left"
              >
                {!imgFailed ? (
                  <img
                    src={video.thumbnailUrl}
                    alt={video.title}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [key]: true }))
                    }
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-neutral-900">
                    {isRutube ? (
                      <span className="text-lg font-extrabold tracking-widest text-sky-400/70">
                        RT
                      </span>
                    ) : (
                      <Youtube className="w-8 h-8 text-neutral-700" />
                    )}
                  </div>
                )}

                {isRutube && (
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-neutral-950/85 border border-sky-500/40 text-[9px] font-bold uppercase tracking-wider text-sky-300">
                    RT
                  </span>
                )}

                {video.durationText && (
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-mono font-semibold text-white">
                    {video.durationText}
                  </span>
                )}

                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition flex items-center justify-center">
                  <span
                    className={`opacity-0 group-hover:opacity-100 transition px-3 py-1.5 rounded-full ${
                      isRutube ? 'bg-sky-600' : 'bg-rose-600'
                    } text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg`}
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>Смотреть</span>
                  </span>
                </div>
              </button>

              <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handlePickVideo(video, true)}
                  className="text-left cursor-pointer space-y-1"
                >
                  <h4
                    className={`text-xs font-semibold text-white line-clamp-2 leading-snug transition ${
                      isRutube ? 'group-hover:text-sky-300' : 'group-hover:text-rose-300'
                    }`}
                  >
                    {video.title}
                  </h4>
                  <p className="text-[11px] text-neutral-400 truncate">
                    {video.author}
                    {video.viewCountText ? ` · ${video.viewCountText}` : ''}
                  </p>
                </button>

                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handlePickVideo(video, true)}
                    className={`flex-1 min-h-[34px] px-2.5 rounded-xl ${
                      isRutube
                        ? 'bg-sky-600 hover:bg-sky-500'
                        : 'bg-rose-600 hover:bg-rose-500'
                    } text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer`}
                  >
                    <Play className="w-3 h-3 fill-white" />
                    <span>Смотреть</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePickVideo(video, false)}
                    className={`min-h-[34px] px-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1 transition cursor-pointer shrink-0 ${
                      isQueued
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-neutral-300 hover:text-white'
                    }`}
                    title="Добавить в очередь без переключения"
                  >
                    {isQueued ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-4xl h-[92dvh] sm:h-[85vh] bg-neutral-900 border border-neutral-800 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <Youtube className="w-4 h-4 text-rose-500" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">Выбор видео</h3>
              <p className="text-[11px] text-neutral-400 truncate">
                YouTube и Rutube — нажмите на ролик, чтобы включить для всей комнаты
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-xl bg-neutral-950 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center cursor-pointer transition shrink-0"
            title="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input + Tabs */}
        <div className="p-3 bg-neutral-950/70 border-b border-neutral-800 space-y-2.5 shrink-0">
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeTab === 'rutube'
                    ? 'Поиск на Rutube или вставьте ссылку...'
                    : 'Поиск на YouTube или вставьте ссылку...'
                }
                className={`w-full min-h-[42px] bg-neutral-900 border border-neutral-700 ${
                  activeTab === 'rutube' ? 'focus:border-sky-500' : 'focus:border-rose-500'
                } rounded-xl pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder-neutral-500 outline-none transition`}
              />
            </div>
            <button
              type="submit"
              disabled={isCurrentBusy}
              className={`min-h-[42px] px-4 rounded-xl ${
                activeTab === 'rutube'
                  ? 'bg-sky-600 hover:bg-sky-500'
                  : 'bg-rose-600 hover:bg-rose-500'
              } disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition`}
            >
              {isCurrentBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>Найти</span>
            </button>
          </form>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('search')}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 transition ${
                activeTab === 'search'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white border border-transparent'
              }`}
            >
              <Search className="w-3.5 h-3.5 text-rose-400" />
              <span>YouTube</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('rutube')}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 transition ${
                activeTab === 'rutube'
                  ? 'bg-neutral-800 text-white border border-sky-500/40'
                  : 'text-neutral-400 hover:text-white border border-transparent'
              }`}
            >
              <span className="px-1 py-px rounded bg-sky-500/20 border border-sky-500/35 text-[9px] font-bold text-sky-300 leading-none">
                RT
              </span>
              <span>Rutube</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('recent')}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 transition ${
                activeTab === 'recent'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white border border-transparent'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>Недавние</span>
              {recentVideos.length > 0 && (
                <span className="px-1.5 rounded-full bg-neutral-700 text-[10px] text-neutral-200 tabular-nums">
                  {recentVideos.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 pb-[calc(1rem+var(--safe-bottom))]">
          {activeTab === 'search' && (
            <>
              {isSearchingYt ? (
                <div className="flex flex-col items-center justify-center py-16 gap-2 text-xs text-neutral-400">
                  <Loader2 className="w-6 h-6 text-rose-500 animate-spin" />
                  <span>Ищем видео на YouTube...</span>
                </div>
              ) : ytError ? (
                <div className="flex flex-col items-center justify-center py-14 text-center gap-2.5">
                  <AlertCircle className="w-7 h-7 text-amber-400" />
                  <p className="text-xs text-rose-300 max-w-sm">{ytError}</p>
                  <button
                    type="button"
                    onClick={() => void runYouTubeSearch(searchQuery)}
                    className="min-h-[36px] px-3.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Повторить</span>
                  </button>
                </div>
              ) : (
                renderVideoGrid(
                  ytResults,
                  'Ничего не найдено',
                  'Попробуйте другой запрос или вставьте прямую ссылку YouTube в поле поиска.'
                )
              )}
            </>
          )}

          {activeTab === 'rutube' && (
            <>
              {isSearchingRt ? (
                <div className="flex flex-col items-center justify-center py-16 gap-2 text-xs text-neutral-400">
                  <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
                  <span>Ищем видео на Rutube...</span>
                </div>
              ) : rtError ? (
                <div className="flex flex-col items-center justify-center py-14 text-center gap-2.5">
                  <AlertCircle className="w-7 h-7 text-amber-400" />
                  <p className="text-xs text-rose-300 max-w-sm">{rtError}</p>
                  <button
                    type="button"
                    onClick={() => void runRutubeSearch(searchQuery)}
                    className="min-h-[36px] px-3.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Повторить</span>
                  </button>
                </div>
              ) : (
                renderVideoGrid(
                  rtResults,
                  'Ничего не найдено на Rutube',
                  'Попробуйте другой запрос или вставьте прямую ссылку Rutube (rutube.ru/video/...).'
                )
              )}
            </>
          )}

          {activeTab === 'recent' &&
            renderVideoGrid(
              recentVideos,
              'История выбора пуста',
              'Видео YouTube и Rutube, которые вы выбираете в этом окне, сохраняются на устройстве для быстрого запуска.'
            )}
        </div>
      </div>
    </div>
  );
};
