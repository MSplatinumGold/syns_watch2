import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Youtube,
  Plus,
  KeyRound,
  Trash2,
  Send,
  Sticker,
  Reply,
  X,
  RefreshCw,
  Globe,
  Wifi,
  Sparkles,
  Loader2,
  Link2,
  Search,
  Shield,
  ShieldCheck,
  Pin,
  PinOff,
} from 'lucide-react';
import type { BetaVideoProvider, ChatReplyRef, YouTubeRoomState } from '../types/watchparty.ts';
import { parseInviteInput, resolveServerUrl } from '../utils/serverConfig.ts';
import { fetchYouTubeMeta, parseYouTubeVideoId } from '../utils/youtube.ts';
import { fetchRutubeMeta, parseRutubeVideoId } from '../utils/rutube.ts';
import {
  getEffectiveYouTubeBypassStrategy,
  getYouTubeBypassConfig,
  getYouTubeStrategyShortLabel,
  subscribeYouTubeBypassConfig,
  type YouTubeBypassConfig,
} from '../utils/youtubeBypass.ts';
import { YouTubePlayer } from './YouTubePlayer.tsx';
import { RutubePlayer } from './RutubePlayer.tsx';
import { YouTubeBypassModal } from './YouTubeBypassModal.tsx';
import {
  getPinnedStickerPackIds,
  refreshStickerPacksFromServer,
  sortStickerPacksWithPinned,
  togglePinStickerPack,
  usePinnedStickerPackIds,
  useStickerPacks,
  useStickerSyncState,
} from '../utils/stickers.ts';
import { StickerAsset } from './StickerAsset.tsx';
import { YouTubePickerModal } from './YouTubePickerModal.tsx';

interface BetaRoomProps {
  ytRoomState: YouTubeRoomState | null;
  currentUserId: string;
  selfLanGroupHash: string;
  isConnected: boolean;
  clockOffsetMs: number;
  isLanModeActive: boolean;
  isCreatingRoom?: boolean;
  sideTab: 'chat' | 'playlist' | 'users';
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onAddTrack: (
    videoId: string,
    title?: string,
    author?: string,
    playNow?: boolean,
    provider?: BetaVideoProvider,
    thumbnailUrl?: string
  ) => void;
  onChangeTrack: (trackIndex: number) => void;
  onDeleteTrack: (trackId: string) => void;
  onPlay: (currentTime: number) => void;
  onPause: (currentTime: number) => void;
  onSeek: (targetTime: number) => void;
  onAdStateChange?: (active: boolean, currentTime?: number) => void;
  onSendChat: (text: string, replyTo?: ChatReplyRef, stickerId?: string) => void;
  onDeleteChat: (messageId: string) => void;
}

export const BetaRoom: React.FC<BetaRoomProps> = ({
  ytRoomState,
  currentUserId,
  selfLanGroupHash,
  isConnected,
  clockOffsetMs,
  isLanModeActive,
  isCreatingRoom = false,
  sideTab,
  onCreateRoom,
  onJoinRoom,
  onAddTrack,
  onChangeTrack,
  onDeleteTrack,
  onPlay,
  onPause,
  onSeek,
  onAdStateChange,
  onSendChat,
  onDeleteChat,
}) => {
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');

  const [ytUrlInput, setYtUrlInput] = useState('');
  const [ytUrlError, setYtUrlError] = useState('');
  const [isAddingTrack, setIsAddingTrack] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [isBypassModalOpen, setIsBypassModalOpen] = useState(false);
  const [bypassConfig, setBypassConfig] = useState<YouTubeBypassConfig>(() =>
    getYouTubeBypassConfig()
  );

  const [chatInput, setChatInput] = useState('');
  const [replyingTo, setReplyingTo] = useState<ChatReplyRef | null>(null);
  const stickerPacks = useStickerPacks();
  const pinnedPackIds = usePinnedStickerPackIds();
  const orderedStickerPacks = useMemo(
    () => sortStickerPacksWithPinned(stickerPacks, pinnedPackIds),
    [stickerPacks, pinnedPackIds]
  );
  const stickerSync = useStickerSyncState();
  const [showStickers, setShowStickers] = useState(false);
  const [activeStickerPackId, setActiveStickerPackId] = useState(() => {
    const pinned = getPinnedStickerPackIds();
    return pinned[0] || stickerPacks[0]?.id || 'persik';
  });

  const chatEndRef = useRef<HTMLDivElement>(null);
  const stickerPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return subscribeYouTubeBypassConfig((cfg) => setBypassConfig(cfg));
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [ytRoomState?.messages.length]);

  useEffect(() => {
    if (!showStickers) return;
    const onDown = (e: MouseEvent) => {
      if (stickerPanelRef.current && !stickerPanelRef.current.contains(e.target as Node)) {
        setShowStickers(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showStickers]);

  const handleJoinCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInviteInput(codeInput);
    const digits = (parsed.roomId || codeInput).replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      setCodeError('Введите ровно 4 цифры кода');
      return;
    }
    setCodeError('');
    onJoinRoom(digits);
    setCodeInput('');
  };

  const handleAddYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected || isAddingTrack) return;
    setYtUrlError('');

    const rutubeId = parseRutubeVideoId(ytUrlInput);
    if (rutubeId) {
      setIsAddingTrack(true);
      try {
        const meta = await fetchRutubeMeta(rutubeId, resolveServerUrl);
        onAddTrack(rutubeId, meta.title, meta.author, undefined, 'rutube', meta.thumbnailUrl);
        setYtUrlInput('');
      } finally {
        setIsAddingTrack(false);
      }
      return;
    }

    const videoId = parseYouTubeVideoId(ytUrlInput);
    if (!videoId) {
      setYtUrlError(
        'Не распознана ссылка YouTube (youtube.com, youtu.be) или Rutube (rutube.ru/video/...).'
      );
      return;
    }

    setIsAddingTrack(true);
    try {
      const meta = await fetchYouTubeMeta(videoId);
      onAddTrack(videoId, meta.title, meta.author, undefined, 'youtube');
      setYtUrlInput('');
    } finally {
      setIsAddingTrack(false);
    }
  };

  const handleSendChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected) return;
    const clean = chatInput.trim();
    if (!clean) return;
    onSendChat(clean, replyingTo || undefined);
    setChatInput('');
    setReplyingTo(null);
  };

  const handleSendSticker = (stickerId: string) => {
    if (!isConnected) return;
    onSendChat('', replyingTo || undefined, stickerId);
    setReplyingTo(null);
    setShowStickers(false);
  };

  const formatTimeLabel = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const effectiveBypassStrategy = getEffectiveYouTubeBypassStrategy(bypassConfig);
  const bypassShortLabel = getYouTubeStrategyShortLabel(effectiveBypassStrategy);

  // Entry Screen (when no YouTube Beta room joined yet)
  if (!ytRoomState) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 pb-[calc(1rem+var(--safe-bottom))] overflow-y-auto">
        <div className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                <Sparkles className="w-3 h-3" />
                <span>Бета режим</span>
              </div>
              <h2 className="text-base font-bold text-white flex items-center gap-2 pt-1">
                <Youtube className="w-5 h-5 text-rose-500 shrink-0" />
                <span>YouTube и Rutube вместе</span>
              </h2>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Совместный просмотр видео с YouTube и Rutube (Beta) с синхронизацией и автоожиданием рекламы у участников.
              </p>
            </div>
          </div>

          {isLanModeActive && (
            <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-snug">
              Для YouTube нужен обычный интернет. Входящие в комнату по коду на текущем сервере должны иметь выход в сеть.
            </div>
          )}

          <button
            type="button"
            onClick={onCreateRoom}
            disabled={!isConnected || isCreatingRoom}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-45 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-rose-600/25"
          >
            {isCreatingRoom ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Создаём YouTube-комнату…</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4" />
                <span>Создать YouTube-комнату (4 цифры)</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-3 text-[11px] text-neutral-500">
            <span className="h-px flex-1 bg-neutral-800" />
            <span>или войдите по коду</span>
            <span className="h-px flex-1 bg-neutral-800" />
          </div>

          <form onSubmit={handleJoinCodeSubmit} className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <KeyRound className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={codeInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.includes('ytRoom=') || val.includes('://')) {
                      const parsed = parseInviteInput(val);
                      setCodeInput(parsed.roomId.replace(/\D/g, '').slice(0, 4));
                    } else {
                      setCodeInput(val.replace(/\D/g, '').slice(0, 4));
                    }
                    setCodeError('');
                  }}
                  placeholder="Код (4 цифры)"
                  className="w-full min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl pl-9 pr-3.5 py-2 text-base font-mono tracking-[0.25em] text-center text-white placeholder:tracking-normal placeholder:text-xs placeholder-neutral-500 outline-none transition"
                />
              </div>
              <button
                type="submit"
                disabled={!isConnected || codeInput.length !== 4}
                className="min-h-[44px] px-5 rounded-xl bg-neutral-800 hover:bg-neutral-700 disabled:opacity-45 border border-neutral-700 text-white text-sm font-semibold transition cursor-pointer shrink-0"
              >
                Войти
              </button>
            </div>
            {codeError && <p className="text-xs text-rose-400">{codeError}</p>}
          </form>

          <button
            type="button"
            onClick={() => setIsBypassModalOpen(true)}
            className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 transition cursor-pointer ${
              bypassConfig.enabled
                ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/18'
                : 'bg-neutral-950/80 border-neutral-800 text-neutral-300 hover:border-neutral-700 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {bypassConfig.enabled ? (
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Shield className="w-4 h-4 text-neutral-400 shrink-0" />
              )}
              <span className="truncate">Обход YouTube (тест и GitHub без админа)</span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-neutral-900 border border-neutral-800 text-[10px] font-semibold shrink-0">
              {bypassShortLabel}
            </span>
          </button>
        </div>

        <YouTubeBypassModal
          isOpen={isBypassModalOpen}
          onClose={() => setIsBypassModalOpen(false)}
          config={bypassConfig}
        />
      </div>
    );
  }

  const currentTrack = ytRoomState.playlist[ytRoomState.currentTrackIndex];
  const activePack =
    orderedStickerPacks.find((p) => p.id === activeStickerPackId) || orderedStickerPacks[0];
  const isActivePackPinned = Boolean(activePack && pinnedPackIds.includes(activePack.id));

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2 md:gap-3 p-2 md:p-3 overflow-hidden">
      {/* Left/Top: YouTube Stage + Compact Link Bar */}
      <div className="shrink-0 lg:shrink lg:flex-1 min-w-0 lg:min-h-0 flex flex-col gap-2">
        {/* YouTube / Rutube Player Viewport */}
        <div className="w-full aspect-video max-h-[42dvh] lg:max-h-none lg:aspect-auto lg:flex-1 lg:min-h-0">
          {currentTrack?.provider === 'rutube' ? (
            <RutubePlayer
              currentTrack={currentTrack}
              playbackState={ytRoomState.playbackState}
              clockOffsetMs={clockOffsetMs}
              currentUserId={currentUserId}
              adWaitUsers={ytRoomState.adWaitUsers}
              onPlay={onPlay}
              onPause={onPause}
              onSeek={onSeek}
              onAdStateChange={onAdStateChange}
              onTrackEnded={() => {
                if (ytRoomState.currentTrackIndex < ytRoomState.playlist.length - 1) {
                  onChangeTrack(ytRoomState.currentTrackIndex + 1);
                }
              }}
            />
          ) : (
            <YouTubePlayer
              currentTrack={currentTrack}
              playbackState={ytRoomState.playbackState}
              clockOffsetMs={clockOffsetMs}
              bypassStrategy={effectiveBypassStrategy}
              customRelayUrl={bypassConfig.customRelayUrl}
              onOpenBypassModal={() => setIsBypassModalOpen(true)}
              onPlay={onPlay}
              onPause={onPause}
              onSeek={onSeek}
              onOpenPicker={() => setIsPickerOpen(true)}
              onTrackEnded={() => {
                if (ytRoomState.currentTrackIndex < ytRoomState.playlist.length - 1) {
                  onChangeTrack(ytRoomState.currentTrackIndex + 1);
                }
              }}
            />
          )}
        </div>
      </div>

      {/* Right / Bottom Panel: Chat, Queue, Users (tabs moved to top Navbar header) */}
      <aside className="flex-1 min-h-0 lg:flex-none lg:h-full lg:w-[360px] xl:w-[410px] bg-neutral-900 border border-neutral-800 rounded-2xl flex flex-col overflow-hidden">

        {/* Chat Tab */}
        {sideTab === 'chat' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
              {ytRoomState.messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-neutral-500 px-3">
                  <p className="text-xs font-medium text-neutral-300">Чат комнаты</p>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Обсуждайте видео и отправляйте стикеры прямо во время просмотра.
                  </p>
                </div>
              ) : (
                ytRoomState.messages.map((msg) => {
                  const isMe = msg.userId === currentUserId;
                  return (
                    <div
                      key={msg.id}
                      className={`group flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 mb-0.5 px-1 text-[10px] text-neutral-400">
                        <span className="font-semibold text-neutral-200">{msg.nickname}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-neutral-500">
                          {formatTimeLabel(msg.timestamp)}
                        </span>
                      </div>

                      <div
                        className={`relative max-w-[88%] rounded-2xl px-3 py-1.5 text-xs sm:text-sm ${
                          msg.stickerUrl
                            ? 'bg-transparent px-1 py-0.5'
                            : isMe
                            ? 'chat-msg-bubble chat-msg-self bg-rose-600/90 text-white rounded-tr-sm'
                            : 'chat-msg-bubble chat-msg-other bg-neutral-800 text-neutral-100 border border-neutral-700/60 rounded-tl-sm'
                        }`}
                      >
                        {msg.replyTo && (
                          <div className="mb-1 pl-2 border-l-2 border-white/30 text-[11px] opacity-85 truncate">
                            <span className="font-semibold">{msg.replyTo.nickname}: </span>
                            <span>{msg.replyTo.text || '[стикер]'}</span>
                          </div>
                        )}
                        {msg.stickerUrl && (
                          <div className="w-24 h-24 flex items-center justify-center">
                            <StickerAsset
                              src={msg.stickerUrl}
                              alt={msg.stickerId || 'Стикер'}
                              className="w-full h-full object-contain"
                            />
                          </div>
                        )}
                        {msg.text && <p className="whitespace-pre-wrap break-words">{msg.text}</p>}

                        <div
                          className={`mt-1 flex items-center gap-2 text-[10px] opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${
                            isMe ? 'justify-end text-white/75' : 'text-neutral-400'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setReplyingTo({
                                id: msg.id,
                                userId: msg.userId,
                                nickname: msg.nickname,
                                text: msg.text,
                                isSticker: Boolean(msg.stickerId),
                              })
                            }
                            className="hover:text-white flex items-center gap-0.5 cursor-pointer"
                          >
                            <Reply className="w-3 h-3" />
                            <span>Ответить</span>
                          </button>
                          {isMe && (
                            <button
                              type="button"
                              onClick={() => onDeleteChat(msg.id)}
                              className="hover:text-rose-200 flex items-center gap-0.5 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Удалить</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="p-2 bg-neutral-950 border-t border-neutral-800 space-y-1.5 relative shrink-0">
              {showStickers && (
                <div
                  ref={stickerPanelRef}
                  className="absolute bottom-full left-2 right-2 mb-2 bg-neutral-900 border border-neutral-700/80 rounded-2xl shadow-2xl p-2.5 z-30"
                >
                  <div className="flex items-center gap-1 pb-2 mb-2 border-b border-neutral-800">
                    <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto">
                      {orderedStickerPacks.map((pack) => {
                        const isPinned = pinnedPackIds.includes(pack.id);
                        return (
                          <button
                            key={pack.id}
                            type="button"
                            onClick={() => setActiveStickerPackId(pack.id)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer shrink-0 flex items-center gap-1 ${
                              activePack?.id === pack.id
                                ? 'bg-neutral-800 text-white'
                                : 'text-neutral-400 hover:text-white'
                            }`}
                          >
                            {isPinned && <Pin className="w-2.5 h-2.5 text-amber-400 shrink-0" />}
                            <span>{pack.name}</span>
                          </button>
                        );
                      })}
                    </div>
                    {activePack && (
                      <button
                        type="button"
                        onClick={() => togglePinStickerPack(activePack.id)}
                        className={`p-1.5 rounded-lg transition cursor-pointer shrink-0 ${
                          isActivePackPinned
                            ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                            : 'hover:bg-neutral-800 text-neutral-400 hover:text-amber-300'
                        }`}
                        title={isActivePackPinned ? 'Открепить стикерпак' : 'Закрепить стикерпак'}
                      >
                        {isActivePackPinned ? (
                          <PinOff className="w-3.5 h-3.5" />
                        ) : (
                          <Pin className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void refreshStickerPacksFromServer()}
                      disabled={stickerSync.isSyncing}
                      className="p-1.5 rounded-lg hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer shrink-0 disabled:opacity-50"
                      title="Проверить новые стикеры"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${stickerSync.isSyncing ? 'animate-spin text-amber-400' : ''}`}
                      />
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 max-h-44 overflow-y-auto">
                    {activePack?.stickers.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleSendSticker(s.id)}
                        className="p-1.5 rounded-xl hover:bg-neutral-800 transition flex items-center justify-center cursor-pointer"
                      >
                        <StickerAsset src={s.url} version={s.version} alt={s.id} className="w-11 h-11" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {replyingTo && (
                <div className="px-2.5 py-1 rounded-lg bg-neutral-900 border border-neutral-800 flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate text-neutral-300">
                    <strong className="text-rose-400">Ответ {replyingTo.nickname}:</strong>{' '}
                    {replyingTo.text || '[стикер]'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    className="text-neutral-400 hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              <form
                onSubmit={handleSendChatSubmit}
                className="flex items-center gap-0.5 rounded-2xl bg-neutral-900 border border-neutral-800 focus-within:border-neutral-600 px-1.5 py-0.5 transition"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  maxLength={500}
                  placeholder="Написать сообщение..."
                  disabled={!isConnected}
                  className="flex-1 min-w-0 min-h-[38px] bg-transparent px-2.5 py-1.5 text-xs sm:text-sm text-white placeholder-neutral-500 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowStickers((p) => !p)}
                  disabled={!isConnected}
                  className={`p-2 rounded-xl flex items-center justify-center cursor-pointer shrink-0 transition disabled:opacity-35 ${
                    showStickers
                      ? 'text-amber-400 hover:bg-neutral-800/70'
                      : 'text-neutral-400 hover:text-white hover:bg-neutral-800/70'
                  }`}
                  title="Стикеры"
                >
                  <Sticker className="w-5 h-5" />
                </button>
                <button
                  type="submit"
                  disabled={!isConnected || !chatInput.trim()}
                  className="p-2 rounded-xl text-rose-400 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-30 flex items-center justify-center cursor-pointer shrink-0 transition"
                  title="Отправить"
                >
                  <Send className="w-5 h-5" />
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Playlist / Queue Tab (contains search, bypass shield, and URL input bar) */}
        {sideTab === 'playlist' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <form
              onSubmit={handleAddYouTubeSubmit}
              className="p-2.5 bg-neutral-950/75 border-b border-neutral-800 flex flex-col gap-1.5 shrink-0"
            >
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsPickerOpen(true)}
                  disabled={!isConnected}
                  title="Выбрать видео YouTube или Rutube"
                  aria-label="Выбрать видео"
                  className="min-h-[38px] w-9 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-40 text-white flex items-center justify-center transition cursor-pointer shrink-0 shadow-md shadow-rose-600/20"
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsBypassModalOpen(true)}
                  title={`Обход блокировки YouTube: ${bypassShortLabel}`}
                  aria-label="Обход блокировки YouTube"
                  className={`min-h-[38px] w-9 rounded-xl border flex items-center justify-center transition cursor-pointer shrink-0 ${
                    bypassConfig.enabled
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white hover:border-neutral-700'
                  }`}
                >
                  {bypassConfig.enabled ? (
                    <ShieldCheck className="w-4 h-4" />
                  ) : (
                    <Shield className="w-4 h-4" />
                  )}
                </button>
                <div className="relative flex-1 min-w-0">
                  <Link2 className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={ytUrlInput}
                    onChange={(e) => {
                      setYtUrlInput(e.target.value);
                      setYtUrlError('');
                    }}
                    placeholder="Ссылка YouTube или Rutube..."
                    disabled={!isConnected || isAddingTrack}
                    className="w-full min-h-[38px] bg-neutral-900 border border-neutral-800 focus:border-rose-500 rounded-xl pl-8 pr-2.5 py-1.5 text-xs text-white placeholder-neutral-500 outline-none transition"
                  />
                </div>
                {ytUrlInput.trim().length > 0 && (
                  <button
                    type="submit"
                    disabled={!isConnected || isAddingTrack}
                    className="min-h-[38px] px-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1 transition cursor-pointer shrink-0"
                    title="Добавить"
                  >
                    {isAddingTrack ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
              {ytUrlError && <p className="text-[11px] text-rose-400 px-0.5">{ytUrlError}</p>}
            </form>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {ytRoomState.playlist.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-neutral-500 px-3">
                  <p className="text-xs font-medium text-neutral-300">Очередь пуста</p>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Вставьте ссылку или нажмите поиск выше — видео сразу запустится для всех.
                  </p>
                </div>
              ) : (
              ytRoomState.playlist.map((track, idx) => {
                const isActive = idx === ytRoomState.currentTrackIndex;
                const isRutube = track.provider === 'rutube';
                const thumbSrc = isRutube
                  ? track.thumbnailUrl
                  : `https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`;
                return (
                  <div
                    key={track.id}
                    className={`p-2 rounded-xl border flex items-center gap-2.5 transition ${
                      isActive
                        ? 'bg-rose-500/15 border-rose-500/50'
                        : 'bg-neutral-950/70 border-neutral-800 hover:border-neutral-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onChangeTrack(idx)}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      <div className="relative w-16 h-9 rounded-lg overflow-hidden bg-neutral-900 shrink-0 flex items-center justify-center">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={track.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] font-bold tracking-wider text-sky-300">
                            RT
                          </span>
                        )}
                        {isRutube && (
                          <span className="absolute bottom-0.5 right-0.5 px-1 py-px rounded bg-neutral-950/85 text-[8px] font-bold uppercase text-sky-300 leading-none">
                            RT
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {track.title}
                        </div>
                        <div className="text-[10px] text-neutral-400 truncate mt-0.5">
                          {isRutube ? 'Rutube · ' : ''}
                          {track.author ? `${track.author} · ` : ''}добавил {track.addedBy}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteTrack(track.id)}
                      className="p-1.5 rounded-lg hover:bg-neutral-800 text-neutral-500 hover:text-rose-400 cursor-pointer shrink-0"
                      title="Удалить из очереди"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
            </div>
          </div>
        )}

        {/* Users Tab */}
        {sideTab === 'users' && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {ytRoomState.users.map((u) => {
              const isMe = u.id === currentUserId;
              const isSameLan = Boolean(selfLanGroupHash && u.lanGroupHash === selfLanGroupHash);
              return (
                <div
                  key={u.id}
                  className="px-3 py-2 rounded-xl bg-neutral-950/75 border border-neutral-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {u.nickname}
                      {isMe ? ' (вы)' : ''}
                    </div>
                    <div className="text-[11px] text-neutral-400">
                      {isSameLan ? 'Одна Wi-Fi сеть' : 'Через интернет'}
                    </div>
                  </div>
                  {isSameLan ? (
                    <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Globe className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </aside>

      <YouTubePickerModal
        isOpen={isPickerOpen}
        onClose={() => setIsPickerOpen(false)}
        onSelectVideo={(video, playNow) =>
          onAddTrack(
            video.videoId,
            video.title,
            video.author,
            playNow,
            video.provider || 'youtube',
            video.thumbnailUrl
          )
        }
      />

      <YouTubeBypassModal
        isOpen={isBypassModalOpen}
        onClose={() => setIsBypassModalOpen(false)}
        config={bypassConfig}
        currentVideoId={currentTrack?.provider === 'rutube' ? undefined : currentTrack?.videoId}
      />
    </div>
  );
};
