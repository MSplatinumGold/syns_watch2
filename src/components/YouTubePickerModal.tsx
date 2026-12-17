import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Youtube,
  Search,
  X,
  Play,
  Plus,
  Check,
  ThumbsUp,
  ListVideo,
  Users,
  Clock,
  LogOut,
  ArrowLeft,
  Loader2,
  AlertCircle,
  Film,
  RefreshCw,
} from 'lucide-react';
import { resolveServerUrl } from '../utils/serverConfig.ts';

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

interface YouTubeUserPlaylist {
  id: string;
  title: string;
  itemCount: number;
  thumbnailUrl?: string;
}

interface YouTubeSubscriptionChannel {
  channelId: string;
  title: string;
  thumbnailUrl?: string;
}

type PickerTab = 'search' | 'likes' | 'playlists' | 'subscriptions' | 'recent';

const STORAGE_ACCOUNT_KEY = 'syncwatch_yt_account_profile';
const STORAGE_RECENT_KEY = 'syncwatch_yt_recent_videos';
const MAX_RECENT_VIDEOS = 24;

function loadSavedProfile(): YouTubeAccountProfile | null {
  try {
    const raw = localStorage.getItem(STORAGE_ACCOUNT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as YouTubeAccountProfile;
    return parsed && typeof parsed.channelTitle === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function saveProfileLocally(profile: YouTubeAccountProfile | null): void {
  try {
    if (profile) {
      localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(STORAGE_ACCOUNT_KEY);
    }
  } catch {}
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
  const prev = loadRecentVideos();
  const next = [video, ...prev.filter((v) => v.videoId !== video.videoId)].slice(
    0,
    MAX_RECENT_VIDEOS
  );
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
  const [searchResults, setSearchResults] = useState<YouTubeBrowseVideo[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Account & OAuth state
  const [isCheckingAuth, setIsCheckingAuth] = useState(false);
  const [oauthConfigured, setOauthConfigured] = useState(true);
  const [isConnectedAccount, setIsConnectedAccount] = useState(false);
  const [accountProfile, setAccountProfile] = useState<YouTubeAccountProfile | null>(() =>
    loadSavedProfile()
  );
  const [callbackUrlHint, setCallbackUrlHint] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  // Personal tabs state
  const [likedVideos, setLikedVideos] = useState<YouTubeBrowseVideo[]>([]);
  const [playlists, setPlaylists] = useState<YouTubeUserPlaylist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<YouTubeUserPlaylist | null>(null);
  const [playlistVideos, setPlaylistVideos] = useState<YouTubeBrowseVideo[]>([]);
  const [subscriptions, setSubscriptions] = useState<YouTubeSubscriptionChannel[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<YouTubeSubscriptionChannel | null>(null);
  const [channelVideos, setChannelVideos] = useState<YouTubeBrowseVideo[]>([]);
  const [isLoadingAccountFeed, setIsLoadingAccountFeed] = useState(false);
  const [accountFeedError, setAccountFeedError] = useState('');

  const [recentVideos, setRecentVideos] = useState<YouTubeBrowseVideo[]>(() => loadRecentVideos());
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const stopPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    setIsCheckingAuth(true);
    try {
      const res = await fetch(resolveServerUrl('/api/auth/status'), {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        configured: boolean;
        connected: boolean;
        profile: YouTubeAccountProfile | null;
        callbackUrl?: string;
      };
      setOauthConfigured(Boolean(data.configured));
      setIsConnectedAccount(Boolean(data.connected));
      if (data.callbackUrl) setCallbackUrlHint(data.callbackUrl);
      if (data.connected && data.profile) {
        setAccountProfile(data.profile);
        saveProfileLocally(data.profile);
      }
    } catch {
      // Ignore transient network check errors
    } finally {
      setIsCheckingAuth(false);
    }
  }, []);

  const runSearch = useCallback(async (query: string) => {
    setIsSearching(true);
    setSearchError('');
    try {
      const res = await fetch(
        resolveServerUrl(`/api/youtube/search?q=${encodeURIComponent(query)}`),
        { cache: 'no-store' }
      );
      const data = (await res.json()) as { items?: YouTubeBrowseVideo[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось загрузить видео');
      }
      setSearchResults(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Ошибка поиска YouTube');
    } finally {
      setIsSearching(false);
    }
  }, []);

  // Load initial data when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setRecentVideos(loadRecentVideos());
    void refreshAuthStatus();
    if (searchResults.length === 0) {
      void runSearch('');
    }
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [isOpen, refreshAuthStatus, runSearch, searchResults.length]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // OAuth popup postMessage listener (exact origin + popup handle validation)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setIsSigningIn(false);
        setAuthError('');
        void refreshAuthStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setIsSigningIn(false);
        setAuthError(
          typeof event.data.error === 'string' && event.data.error
            ? event.data.error
            : 'Не удалось войти в аккаунт YouTube'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
    };
  }, [refreshAuthStatus, stopPopupPolling]);

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setIsSigningIn(true);
    try {
      const res = await fetch(resolveServerUrl('/api/auth/url'), {
        credentials: 'include',
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Не удалось получить ссылку авторизации Google');
      }

      const popup = window.open(data.url, 'yt_oauth_popup', 'width=560,height=680');
      if (!popup) {
        setIsSigningIn(false);
        setAuthError('Браузер заблокировал всплывающее окно входа. Разрешите pop-up окна для сайта.');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setIsSigningIn(false);
        await refreshAuthStatus();
      }, 450);
    } catch (err) {
      setIsSigningIn(false);
      setAuthError(err instanceof Error ? err.message : 'Ошибка запуска входа Google');
    }
  };

  const handleLogout = async () => {
    try {
      await fetch(resolveServerUrl('/api/auth/logout'), {
        method: 'POST',
        credentials: 'include',
      });
    } catch {}
    setIsConnectedAccount(false);
    setAccountProfile(null);
    saveProfileLocally(null);
    setLikedVideos([]);
    setPlaylists([]);
    setSelectedPlaylist(null);
    setPlaylistVideos([]);
    setSubscriptions([]);
    setSelectedChannel(null);
    setChannelVideos([]);
  };

  const fetchAccountEndpoint = useCallback(async <T,>(path: string): Promise<T | null> => {
    setIsLoadingAccountFeed(true);
    setAccountFeedError('');
    try {
      const res = await fetch(resolveServerUrl(path), {
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.status === 401) {
        setIsConnectedAccount(false);
        setAccountFeedError('Сессия входа истекла — нажмите «Войти» ещё раз.');
        return null;
      }
      const data = (await res.json()) as T & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Ошибка загрузки данных YouTube');
      }
      return data;
    } catch (err) {
      setAccountFeedError(err instanceof Error ? err.message : 'Ошибка загрузки');
      return null;
    } finally {
      setIsLoadingAccountFeed(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !isConnectedAccount) return;

    if (activeTab === 'likes' && likedVideos.length === 0) {
      void fetchAccountEndpoint<{ items: YouTubeBrowseVideo[] }>('/api/youtube/my/likes').then(
        (res) => {
          if (res?.items) setLikedVideos(res.items);
        }
      );
    } else if (activeTab === 'playlists' && playlists.length === 0 && !selectedPlaylist) {
      void fetchAccountEndpoint<{ items: YouTubeUserPlaylist[] }>('/api/youtube/my/playlists').then(
        (res) => {
          if (res?.items) setPlaylists(res.items);
        }
      );
    } else if (activeTab === 'subscriptions' && subscriptions.length === 0 && !selectedChannel) {
      void fetchAccountEndpoint<{ items: YouTubeSubscriptionChannel[] }>(
        '/api/youtube/my/subscriptions'
      ).then((res) => {
        if (res?.items) setSubscriptions(res.items);
      });
    }
  }, [
    isOpen,
    isConnectedAccount,
    activeTab,
    likedVideos.length,
    playlists.length,
    selectedPlaylist,
    subscriptions.length,
    selectedChannel,
    fetchAccountEndpoint,
  ]);

  const handleOpenPlaylist = async (pl: YouTubeUserPlaylist) => {
    setSelectedPlaylist(pl);
    setPlaylistVideos([]);
    const res = await fetchAccountEndpoint<{ items: YouTubeBrowseVideo[] }>(
      `/api/youtube/my/playlist-items?playlistId=${encodeURIComponent(pl.id)}`
    );
    if (res?.items) setPlaylistVideos(res.items);
  };

  const handleOpenChannel = async (ch: YouTubeSubscriptionChannel) => {
    setSelectedChannel(ch);
    setChannelVideos([]);
    const res = await fetchAccountEndpoint<{ items: YouTubeBrowseVideo[] }>(
      `/api/youtube/my/channel-videos?channelId=${encodeURIComponent(ch.channelId)}`
    );
    if (res?.items) setChannelVideos(res.items);
  };

  const handlePickVideo = (video: YouTubeBrowseVideo, playNow: boolean) => {
    const updatedRecent = recordRecentVideo(video);
    setRecentVideos(updatedRecent);
    onSelectVideo(video, playNow);
    if (playNow) {
      onClose();
    } else {
      setQueuedIds((prev) => ({ ...prev, [video.videoId]: true }));
      setTimeout(() => {
        setQueuedIds((prev) => {
          const next = { ...prev };
          delete next[video.videoId];
          return next;
        });
      }, 1600);
    }
  };

  if (!isOpen) return null;

  const renderVideoGrid = (videos: YouTubeBrowseVideo[], emptyText: string) => {
    if (videos.length === 0) {
      return (
        <div className="py-12 px-4 text-center text-sm text-neutral-400">
          {emptyText}
        </div>
      );
    }

    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {videos.map((video) => {
          const isQueued = Boolean(queuedIds[video.videoId]);
          const imgBroken = Boolean(brokenImages[video.videoId]);

          return (
            <div
              key={video.videoId}
              className="group bg-neutral-900/90 border border-neutral-800 hover:border-neutral-700 rounded-2xl overflow-hidden flex flex-col transition-colors"
            >
              <button
                type="button"
                onClick={() => handlePickVideo(video, true)}
                className="relative aspect-video w-full bg-neutral-950 overflow-hidden cursor-pointer text-left"
                title="Выбрать и сразу запустить в комнате"
              >
                {!imgBroken ? (
                  <img
                    src={video.thumbnailUrl}
                    alt={video.title}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [video.videoId]: true }))
                    }
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-neutral-900 to-neutral-950 text-neutral-500 p-3">
                    <Film className="w-7 h-7 text-rose-400/70" />
                    <span className="text-[11px] text-center line-clamp-2">{video.title}</span>
                  </div>
                )}

                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                  <span className="opacity-0 group-hover:opacity-100 transition-opacity px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg">
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>Смотреть</span>
                  </span>
                </div>

                {video.durationText && (
                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-mono tabular-nums">
                    {video.durationText}
                  </span>
                )}
              </button>

              <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => handlePickVideo(video, true)}
                    className="text-left text-[13px] font-semibold text-neutral-100 hover:text-white line-clamp-2 leading-snug cursor-pointer"
                  >
                    {video.title}
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-400 truncate">
                    <span className="truncate">{video.author}</span>
                    {video.viewCountText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums shrink-0">{video.viewCountText}</span>
                      </>
                    )}
                    {video.publishedText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{video.publishedText}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => handlePickVideo(video, true)}
                    className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-white shrink-0" />
                    <span>Выбрать</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePickVideo(video, false)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 text-xs font-medium flex items-center justify-center gap-1 transition cursor-pointer whitespace-nowrap shrink-0"
                    title="Добавить в очередь комнаты, не перебивая текущее видео"
                  >
                    {isQueued ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-emerald-300">Добавлено</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>В очередь</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderPersonalAuthGate = () => {
    if (!oauthConfigured) {
      return (
        <div className="max-w-lg mx-auto my-8 p-5 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-3 text-left">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-xs text-neutral-300 leading-relaxed">
              <p className="text-sm font-semibold text-white">
                Чтобы открывать свои плейлисты, лайки и подписки YouTube
              </p>
              <p className="text-neutral-400">
                Поиск по всему YouTube и «Недавние» работают уже сейчас. Чтобы подключить вход в Google/YouTube аккаунт:
              </p>
              <ol className="list-decimal pl-4 space-y-1 text-neutral-300">
                <li>
                  В Google Cloud Console включите <strong>YouTube Data API v3</strong> и создайте Web OAuth 2.0 Client ID.
                </li>
                {callbackUrlHint && (
                  <li>
                    Добавьте Redirect URI:{' '}
                    <code className="px-1.5 py-0.5 rounded bg-neutral-950 text-amber-300 break-all">
                      {callbackUrlHint}
                    </code>
                  </li>
                )}
                <li>
                  Пропишите <code className="text-neutral-200">YOUTUBE_CLIENT_ID</code> и{' '}
                  <code className="text-neutral-200">YOUTUBE_CLIENT_SECRET</code> в секретах проекта.
                </li>
              </ol>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-md mx-auto my-10 p-6 rounded-2xl bg-neutral-900 border border-neutral-800 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
          <Youtube className="w-6 h-6 text-rose-500" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-base font-semibold text-white">
            {accountProfile
              ? `Продолжить как ${accountProfile.channelTitle}`
              : 'Войдите в свой аккаунт YouTube'}
          </h3>
          <p className="text-xs text-neutral-400 leading-relaxed">
            После входа откроются ваши плейлисты, понравившиеся видео и подписки. Сессия запомнится локально на этом устройстве.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={isSigningIn}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-neutral-100 disabled:opacity-60 text-neutral-900 text-sm font-semibold flex items-center justify-center gap-2.5 transition cursor-pointer shadow-lg"
        >
          {isSigningIn ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-neutral-700" />
              <span>Ожидаем вход Google…</span>
            </>
          ) : (
            <>
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>Войти с Google</span>
            </>
          )}
        </button>

        {accountProfile && (
          <button
            type="button"
            onClick={() => {
              setAccountProfile(null);
              saveProfileLocally(null);
            }}
            className="text-xs text-neutral-500 hover:text-neutral-300 underline cursor-pointer"
          >
            Забыть аккаунт на этом устройстве
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-5xl h-[92dvh] sm:h-[86dvh] bg-neutral-950 border-t sm:border border-neutral-800 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-neutral-900 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <Youtube className="w-5 h-5 text-rose-500" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                Выбрать видео с YouTube
              </h2>
              <p className="text-[11px] text-neutral-400 truncate">
                Поиск роликов, ваши плейлисты, лайки и подписки
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isCheckingAuth ? (
              <div className="px-3 py-1.5 rounded-xl bg-neutral-800 text-xs text-neutral-400 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span className="hidden sm:inline">Проверка…</span>
              </div>
            ) : isConnectedAccount && accountProfile ? (
              <div className="flex items-center gap-2 bg-neutral-950 border border-neutral-800 rounded-xl pl-2 pr-1.5 py-1">
                {accountProfile.avatarUrl ? (
                  <img
                    src={accountProfile.avatarUrl}
                    alt={accountProfile.channelTitle}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-lg bg-rose-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {accountProfile.channelTitle.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="hidden sm:block text-left min-w-0 max-w-[150px]">
                  <div className="text-xs font-semibold text-white truncate">
                    {accountProfile.channelTitle}
                  </div>
                  {accountProfile.email && (
                    <div className="text-[10px] text-neutral-400 truncate">
                      {accountProfile.email}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white text-xs font-medium flex items-center gap-1 transition cursor-pointer"
                  title="Выйти из аккаунта YouTube"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Выйти</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isSigningIn}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white hover:bg-neutral-100 disabled:opacity-60 text-neutral-900 text-xs font-semibold flex items-center gap-2 transition cursor-pointer whitespace-nowrap"
              >
                {isSigningIn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 48 48">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                )}
                <span>
                  {accountProfile ? `Войти (${accountProfile.channelTitle})` : 'Войти в YouTube'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white flex items-center justify-center transition cursor-pointer"
              title="Закрыть окно"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search & Section Tabs Bar */}
        <div className="px-4 sm:px-5 py-3 bg-neutral-900/50 border-b border-neutral-800 space-y-2.5 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setActiveTab('search');
              void runSearch(searchQuery);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск на YouTube (название ролика, канал, музыка)..."
                className="w-full min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl pl-10 pr-9 py-2 text-sm text-white placeholder-neutral-500 outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveTab('search');
                    void runSearch('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-500 hover:text-white cursor-pointer"
                  title="Очистить поиск"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={isSearching}
              className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap"
            >
              {isSearching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>Найти</span>
            </button>
          </form>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('search')}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'search'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              <Search className="w-3.5 h-3.5 text-rose-400" />
              <span>Поиск YouTube</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('likes')}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'likes'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5 text-amber-400" />
              <span>Понравившиеся</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('playlists')}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'playlists'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              <ListVideo className="w-3.5 h-3.5 text-sky-400" />
              <span>Мои плейлисты</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('subscriptions')}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'subscriptions'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              <span>Подписки</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('recent')}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'recent'
                  ? 'bg-neutral-800 text-white border border-neutral-700'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-neutral-400" />
              <span>Недавние ({recentVideos.length})</span>
            </button>
          </div>

          {authError && (
            <div className="px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-center justify-between gap-2">
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => setAuthError('')}
                className="p-1 text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
          {activeTab === 'search' && (
            <>
              {isSearching ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden animate-pulse"
                    >
                      <div className="aspect-video bg-neutral-800" />
                      <div className="p-3 space-y-2">
                        <div className="h-3.5 bg-neutral-800 rounded w-4/5" />
                        <div className="h-3 bg-neutral-800 rounded w-1/2" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : searchError ? (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm text-rose-400">{searchError}</p>
                  <button
                    type="button"
                    onClick={() => void runSearch(searchQuery)}
                    className="px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Повторить поиск</span>
                  </button>
                </div>
              ) : (
                renderVideoGrid(
                  searchResults,
                  'По этому запросу видео не найдено. Попробуйте другой запрос.'
                )
              )}
            </>
          )}

          {activeTab === 'recent' &&
            renderVideoGrid(
              recentVideos,
              'Здесь появятся видео, которые вы выбирали на этом устройстве.'
            )}

          {(activeTab === 'likes' || activeTab === 'playlists' || activeTab === 'subscriptions') &&
            (!isConnectedAccount ? (
              renderPersonalAuthGate()
            ) : accountFeedError ? (
              <div className="py-10 text-center space-y-3">
                <p className="text-sm text-rose-400">{accountFeedError}</p>
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Войти снова
                </button>
              </div>
            ) : isLoadingAccountFeed ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-neutral-400 text-sm">
                <Loader2 className="w-6 h-6 animate-spin text-rose-500" />
                <span>Загружаем данные вашего YouTube…</span>
              </div>
            ) : activeTab === 'likes' ? (
              renderVideoGrid(likedVideos, 'В списке понравившихся видео пока пусто.')
            ) : activeTab === 'playlists' ? (
              selectedPlaylist ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlaylist(null);
                        setPlaylistVideos([]);
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Все плейлисты</span>
                    </button>
                    <h3 className="text-sm font-bold text-white truncate">
                      {selectedPlaylist.title}
                    </h3>
                  </div>
                  {renderVideoGrid(playlistVideos, 'В этом плейлисте пока нет доступных видео.')}
                </div>
              ) : playlists.length === 0 ? (
                <div className="py-12 text-center text-sm text-neutral-400">
                  У вас пока нет сохранённых плейлистов на YouTube.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => void handleOpenPlaylist(pl)}
                      className="text-left bg-neutral-900 border border-neutral-800 hover:border-neutral-700 rounded-2xl overflow-hidden flex flex-col transition cursor-pointer group"
                    >
                      <div className="relative aspect-video bg-neutral-950 overflow-hidden">
                        {pl.thumbnailUrl ? (
                          <img
                            src={pl.thumbnailUrl}
                            alt={pl.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-600">
                            <ListVideo className="w-8 h-8" />
                          </div>
                        )}
                        <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded bg-black/85 text-white text-[11px] font-mono tabular-nums">
                          {pl.itemCount} видео
                        </span>
                      </div>
                      <div className="p-3">
                        <div className="text-sm font-semibold text-white line-clamp-2">
                          {pl.title}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )
            ) : selectedChannel ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedChannel(null);
                      setChannelVideos([]);
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Все подписки</span>
                  </button>
                  <h3 className="text-sm font-bold text-white truncate">
                    {selectedChannel.title}
                  </h3>
                </div>
                {renderVideoGrid(channelVideos, 'На этом канале пока нет доступных видео.')}
              </div>
            ) : subscriptions.length === 0 ? (
              <div className="py-12 text-center text-sm text-neutral-400">
                У вас пока нет подписок на каналы.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {subscriptions.map((ch) => (
                  <button
                    key={ch.channelId}
                    type="button"
                    onClick={() => void handleOpenChannel(ch)}
                    className="min-h-[68px] p-3 rounded-2xl bg-neutral-900 border border-neutral-800 hover:border-neutral-700 flex items-center gap-3 text-left transition cursor-pointer"
                  >
                    {ch.thumbnailUrl ? (
                      <img
                        src={ch.thumbnailUrl}
                        alt={ch.title}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-full object-cover shrink-0 bg-neutral-800"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-neutral-800 text-neutral-300 font-bold flex items-center justify-center shrink-0">
                        {ch.title.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-white truncate">{ch.title}</div>
                      <div className="text-[11px] text-neutral-400">Открыть видео канала</div>
                    </div>
                  </button>
                ))}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
};
