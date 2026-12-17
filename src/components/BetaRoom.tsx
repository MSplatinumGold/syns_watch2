import React, { useEffect, useRef, useState } from 'react';
import {
  Youtube,
  Plus,
  KeyRound,
  Copy,
  Check,
  QrCode,
  LogOut,
  Trash2,
  MessageSquare,
  ListVideo,
  Users,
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
} from 'lucide-react';
import type { ChatReplyRef, YouTubeRoomState } from '../types/watchparty.ts';
import { copyToClipboard } from '../utils/format.ts';
import {
  isDesktopQrSupported,
  parseInviteInput,
} from '../utils/serverConfig.ts';
import { fetchYouTubeMeta, parseYouTubeVideoId } from '../utils/youtube.ts';
import { YouTubePlayer } from './YouTubePlayer.tsx';
import {
  refreshStickerPacksFromServer,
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
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onAddTrack: (videoId: string, title?: string, author?: string, playNow?: boolean) => void;
  onChangeTrack: (trackIndex: number) => void;
  onDeleteTrack: (trackId: string) => void;
  onPlay: (currentTime: number) => void;
  onPause: (currentTime: number) => void;
  onSeek: (targetTime: number) => void;
  onSendChat: (text: string, replyTo?: ChatReplyRef, stickerId?: string) => void;
  onDeleteChat: (messageId: string) => void;
  onOpenQrInvite?: (code: string) => void;
}

export const BetaRoom: React.FC<BetaRoomProps> = ({
  ytRoomState,
  currentUserId,
  selfLanGroupHash,
  isConnected,
  clockOffsetMs,
  isLanModeActive,
  isCreatingRoom = false,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onAddTrack,
  onChangeTrack,
  onDeleteTrack,
  onPlay,
  onPause,
  onSeek,
  onSendChat,
  onDeleteChat,
  onOpenQrInvite,
}) => {
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const [ytUrlInput, setYtUrlInput] = useState('');
  const [ytUrlError, setYtUrlError] = useState('');
  const [isAddingTrack, setIsAddingTrack] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  const [sideTab, setSideTab] = useState<'chat' | 'playlist' | 'users'>('chat');
  const [chatInput, setChatInput] = useState('');
  const [replyingTo, setReplyingTo] = useState<ChatReplyRef | null>(null);
  const stickerPacks = useStickerPacks();
  const stickerSync = useStickerSyncState();
  const [showStickers, setShowStickers] = useState(false);
  const [activeStickerPackId, setActiveStickerPackId] = useState(
    () => stickerPacks[0]?.id || 'persik'
  );

  const chatEndRef = useRef<HTMLDivElement>(null);
  const stickerPanelRef = useRef<HTMLDivElement>(null);
  const canShowDesktopQr = isDesktopQrSupported();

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

  const handleCopyCode = async () => {
    if (!ytRoomState?.code) return;
    const ok = await copyToClipboard(ytRoomState.code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleAddYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected || isAddingTrack) return;
    setYtUrlError('');

    const videoId = parseYouTubeVideoId(ytUrlInput);
    if (!videoId) {
      setYtUrlError('Не распознана ссылка YouTube (youtube.com, youtu.be или ID из 11 символов).');
      return;
    }

    setIsAddingTrack(true);
    try {
      const meta = await fetchYouTubeMeta(videoId);
      onAddTrack(videoId, meta.title, meta.author);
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
                <span>YouTube вместе</span>
              </h2>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Совместный просмотр любых видео с YouTube через интернет со строгой синхронизацией и автодогоном 1.25x.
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
        </div>
      </div>
    );
  }

  const currentTrack = ytRoomState.playlist[ytRoomState.currentTrackIndex];
  const activePack = stickerPacks.find((p) => p.id === activeStickerPackId) || stickerPacks[0];

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2.5 md:gap-3 p-2 md:p-3 overflow-hidden">
      {/* Left/Top: Header + YouTube Stage + Link Bar */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2.5">
        {/* Room Bar */}
        <div className="px-3.5 py-2 bg-neutral-900 border border-neutral-800 rounded-2xl flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold uppercase tracking-wider text-amber-300 shrink-0">
              BETA
            </span>
            <h2 className="text-sm font-semibold text-white truncate">YouTube вместе</h2>

            <div className="inline-flex items-center gap-1 bg-neutral-950 border border-neutral-700 rounded-full pl-2.5 pr-1 py-0.5 text-xs font-mono">
              <span className="text-neutral-400 text-[11px]">Код:</span>
              <strong className="text-rose-300 tracking-widest tabular-nums">{ytRoomState.code}</strong>
              <button
                type="button"
                onClick={handleCopyCode}
                className="p-1 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer"
                title="Скопировать код"
              >
                {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              </button>
              {canShowDesktopQr && onOpenQrInvite && (
                <button
                  type="button"
                  onClick={() => onOpenQrInvite(ytRoomState.code)}
                  className="p-1 rounded-full hover:bg-neutral-800 text-neutral-300 hover:text-white cursor-pointer"
                  title="Показать QR-код для входа с телефона"
                >
                  <QrCode className="w-3.5 h-3.5 text-rose-400" />
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onLeaveRoom}
            className="min-h-[34px] px-2.5 py-1 rounded-xl bg-neutral-950 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-300 hover:text-white flex items-center gap-1.5 cursor-pointer shrink-0 transition"
          >
            <LogOut className="w-3.5 h-3.5 text-rose-400" />
            <span className="hidden sm:inline">Сменить код</span>
          </button>
        </div>

        {/* YouTube Player Viewport */}
        <div className="flex-1 min-h-[210px] lg:min-h-0">
          <YouTubePlayer
            currentTrack={currentTrack}
            playbackState={ytRoomState.playbackState}
            clockOffsetMs={clockOffsetMs}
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
        </div>

        {/* Quick Link Adder Bar */}
        <form
          onSubmit={handleAddYouTubeSubmit}
          className="bg-neutral-900 border border-neutral-800 rounded-2xl p-2 flex flex-col gap-1.5 shrink-0"
        >
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsPickerOpen(true)}
              disabled={!isConnected}
              className="min-h-[40px] px-3.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-md shadow-rose-600/20"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Выбрать видео</span>
            </button>
            <div className="relative flex-1 min-w-[160px]">
              <Link2 className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={ytUrlInput}
                onChange={(e) => {
                  setYtUrlInput(e.target.value);
                  setYtUrlError('');
                }}
                placeholder="Или вставьте ссылку на YouTube..."
                disabled={!isConnected || isAddingTrack}
                className="w-full min-h-[40px] bg-neutral-950 border border-neutral-800 focus:border-rose-500 rounded-xl pl-9 pr-3 py-1.5 text-xs sm:text-sm text-white placeholder-neutral-500 outline-none transition"
              />
            </div>
            <button
              type="submit"
              disabled={!isConnected || isAddingTrack || !ytUrlInput.trim()}
              className="min-h-[40px] px-3.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 border border-neutral-700 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              {isAddingTrack ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>Добавить</span>
            </button>
          </div>
          {ytUrlError && <p className="text-[11px] text-rose-400 px-1">{ytUrlError}</p>}
        </form>
      </div>

      {/* Right / Bottom Panel: Chat, Playlist, Users */}
      <aside className="h-[44%] lg:h-full lg:w-[360px] xl:w-[410px] bg-neutral-900 border border-neutral-800 rounded-2xl flex flex-col overflow-hidden shrink-0">
        {/* Tabs */}
        <div className="p-1 bg-neutral-950 border-b border-neutral-800 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSideTab('chat')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition ${
              sideTab === 'chat' ? 'bg-neutral-800 text-white shadow' : 'text-neutral-400 hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Чат</span>
          </button>

          <button
            type="button"
            onClick={() => setSideTab('playlist')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition ${
              sideTab === 'playlist' ? 'bg-neutral-800 text-white shadow' : 'text-neutral-400 hover:text-white'
            }`}
          >
            <ListVideo className="w-3.5 h-3.5" />
            <span>Очередь</span>
            {ytRoomState.playlist.length > 0 && (
              <span className="px-1.5 rounded-full bg-neutral-700 text-[10px] text-neutral-200 tabular-nums">
                {ytRoomState.playlist.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSideTab('users')}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition ${
              sideTab === 'users' ? 'bg-neutral-800 text-white shadow' : 'text-neutral-400 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Люди</span>
            <span className="px-1.5 rounded-full bg-neutral-700 text-[10px] text-neutral-200 tabular-nums">
              {ytRoomState.users.length}
            </span>
          </button>
        </div>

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
                        className={`max-w-[88%] rounded-2xl px-3 py-1.5 text-xs sm:text-sm ${
                          msg.stickerUrl
                            ? 'bg-transparent px-1 py-0.5'
                            : isMe
                            ? 'bg-rose-600/90 text-white rounded-tr-sm'
                            : 'bg-neutral-800 text-neutral-100 border border-neutral-700/60 rounded-tl-sm'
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
                      {stickerPacks.map((pack) => (
                        <button
                          key={pack.id}
                          type="button"
                          onClick={() => setActiveStickerPackId(pack.id)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer shrink-0 ${
                            activePack?.id === pack.id
                              ? 'bg-neutral-800 text-white'
                              : 'text-neutral-400 hover:text-white'
                          }`}
                        >
                          {pack.name}
                        </button>
                      ))}
                    </div>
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

              <form onSubmit={handleSendChatSubmit} className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowStickers((p) => !p)}
                  disabled={!isConnected}
                  className={`min-h-[40px] min-w-[40px] rounded-xl border flex items-center justify-center cursor-pointer shrink-0 transition ${
                    showStickers
                      ? 'bg-neutral-800 border-rose-500/60 text-rose-300'
                      : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-neutral-300'
                  }`}
                >
                  <Sticker className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  maxLength={500}
                  placeholder="Сообщение..."
                  disabled={!isConnected}
                  className="flex-1 min-w-0 min-h-[40px] bg-neutral-900 border border-neutral-800 focus:border-rose-500 rounded-xl px-3 py-1.5 text-xs sm:text-sm text-white placeholder-neutral-500 outline-none"
                />
                <button
                  type="submit"
                  disabled={!isConnected || !chatInput.trim()}
                  className="min-h-[40px] px-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white flex items-center justify-center cursor-pointer shrink-0 transition"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Playlist Tab */}
        {sideTab === 'playlist' && (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {ytRoomState.playlist.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-neutral-500 px-3">
                <p className="text-xs font-medium text-neutral-300">Очередь пуста</p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Вставьте ссылку на YouTube под плеером — видео сразу запустится для всех.
                </p>
              </div>
            ) : (
              ytRoomState.playlist.map((track, idx) => {
                const isActive = idx === ytRoomState.currentTrackIndex;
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
                      <img
                        src={`https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`}
                        alt={track.title}
                        referrerPolicy="no-referrer"
                        className="w-16 h-9 rounded-lg object-cover bg-neutral-900 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {track.title}
                        </div>
                        <div className="text-[10px] text-neutral-400 truncate mt-0.5">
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
          onAddTrack(video.videoId, video.title, video.author, playNow)
        }
      />
    </div>
  );
};
