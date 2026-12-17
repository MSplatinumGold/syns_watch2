import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Sticker,
  Paperclip,
  X,
  Loader2,
  Trash2,
  Reply,
  Users,
  Wifi,
  Globe,
  Film,
  Music,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  LogOut,
  KeyRound,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type {
  AppUserPresence,
  ChatMessage,
  ChatReplyRef,
  NetworkConnectionMode,
} from '../types/watchparty.ts';
import { copyToClipboard, formatBytes } from '../utils/format.ts';
import {
  refreshStickerPacksFromServer,
  useStickerPacks,
  useStickerSyncState,
} from '../utils/stickers.ts';
import {
  compressImageForChat,
  fetchAndCacheChatImage,
  getCachedChatMediaUrl,
  registerLocalChatMedia,
} from '../utils/mediaCache.ts';
import { StickerAsset } from './StickerAsset.tsx';
import { resolveServerUrl, setNetworkConnectionMode } from '../utils/serverConfig.ts';

const MAX_CHAT_MEDIA_BYTES = 10 * 1024 * 1024;

interface GlobalChatRoomProps {
  messages: ChatMessage[];
  onlineUsers: AppUserPresence[];
  currentUserId: string;
  selfLanGroupHash: string;
  networkMode: NetworkConnectionMode;
  isConnected: boolean;
  chatRoomSession: { roomKey: string; code: string | null; isLan: boolean } | null;
  onCreateCodeRoom: () => void;
  onJoinCodeRoom: (code: string) => void;
  onLeaveChatRoom: () => void;
  onSendMessage: (text: string, replyTo?: ChatReplyRef, stickerId?: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onLocalMediaMessageSent: (message: ChatMessage) => void;
}

const GlobalCachedImage: React.FC<{
  src: string;
  alt: string;
  onOpenLightbox: (url: string) => void;
}> = ({ src, alt, onOpenLightbox }) => {
  const [resolvedSrc, setResolvedSrc] = useState<string>(
    () => getCachedChatMediaUrl(src) || resolveServerUrl(src)
  );

  useEffect(() => {
    const cached = getCachedChatMediaUrl(src);
    if (cached) {
      setResolvedSrc(cached);
      return;
    }
    setResolvedSrc(resolveServerUrl(src));
    let cancelled = false;
    fetchAndCacheChatImage(src).then((blobUrl) => {
      if (!cancelled && blobUrl) {
        setResolvedSrc(blobUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      onClick={(e) => {
        e.stopPropagation();
        onOpenLightbox(getCachedChatMediaUrl(src) || resolvedSrc);
      }}
      className="max-h-56 w-auto rounded-xl object-contain bg-black/40 cursor-zoom-in"
    />
  );
};

export const GlobalChatRoom: React.FC<GlobalChatRoomProps> = ({
  messages,
  onlineUsers,
  currentUserId,
  selfLanGroupHash,
  networkMode,
  isConnected,
  chatRoomSession,
  onCreateCodeRoom,
  onJoinCodeRoom,
  onLeaveChatRoom,
  onSendMessage,
  onDeleteMessage,
  onLocalMediaMessageSent,
}) => {
  const [inputText, setInputText] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const stickerPacks = useStickerPacks();
  const stickerSync = useStickerSyncState();
  const [showStickers, setShowStickers] = useState(false);
  const [activeStickerPackId, setActiveStickerPackId] = useState(
    () => stickerPacks[0]?.id || 'persik'
  );
  const [replyingTo, setReplyingTo] = useState<ChatReplyRef | null>(null);
  const [pendingMediaFile, setPendingMediaFile] = useState<File | null>(null);
  const [pendingMediaPreview, setPendingMediaPreview] = useState<string | null>(null);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [showMobileUsers, setShowMobileUsers] = useState(false);

  const feedEndRef = useRef<HTMLDivElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const stickerPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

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

  useEffect(() => {
    return () => {
      if (pendingMediaPreview) URL.revokeObjectURL(pendingMediaPreview);
    };
  }, [pendingMediaPreview]);

  const clearPendingMedia = () => {
    if (pendingMediaPreview) URL.revokeObjectURL(pendingMediaPreview);
    setPendingMediaFile(null);
    setPendingMediaPreview(null);
    if (mediaInputRef.current) mediaInputRef.current.value = '';
  };

  const handleSelectMediaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    setMediaError(null);
    if (!rawFile) return;

    const isAllowed =
      (rawFile.type.startsWith('image/') && rawFile.type !== 'image/svg+xml') ||
      rawFile.type.startsWith('video/') ||
      rawFile.type.startsWith('audio/');
    if (!isAllowed) {
      setMediaError('Поддерживаются только изображения, видео и аудиофайлы.');
      return;
    }

    let fileToUse = rawFile;
    if (rawFile.type.startsWith('image/') && rawFile.type !== 'image/gif') {
      try {
        fileToUse = await compressImageForChat(rawFile);
      } catch {
        fileToUse = rawFile;
      }
    }

    if (fileToUse.size > MAX_CHAT_MEDIA_BYTES) {
      setMediaError('Файл превышает 10 МБ.');
      return;
    }

    if (pendingMediaPreview) URL.revokeObjectURL(pendingMediaPreview);
    setPendingMediaFile(fileToUse);
    setPendingMediaPreview(URL.createObjectURL(fileToUse));
    setShowStickers(false);
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isConnected) return;
    setMediaError(null);

    if (pendingMediaFile) {
      setIsUploadingMedia(true);
      setUploadPercent(0);
      try {
        const formData = new FormData();
        formData.append('media', pendingMediaFile);
        if (inputText.trim()) formData.append('text', inputText.trim());
        if (replyingTo) formData.append('replyTo', JSON.stringify(replyingTo));

        const uploaded = await new Promise<ChatMessage>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', resolveServerUrl('/api/global-chat/upload'));
          if (currentUserId) xhr.setRequestHeader('x-socket-id', currentUserId);
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
              setUploadPercent(Math.round((ev.loaded / ev.total) * 100));
            }
          };
          xhr.onload = () => {
            try {
              const data = JSON.parse(xhr.responseText);
              if (xhr.status >= 200 && xhr.status < 300 && data?.message) {
                resolve(data.message);
              } else {
                reject(new Error(data?.error || 'Ошибка загрузки файла'));
              }
            } catch {
              reject(new Error('Некорректный ответ сервера'));
            }
          };
          xhr.onerror = () => reject(new Error('Ошибка сети при загрузке'));
          xhr.send(formData);
        });

        if (uploaded.media?.url) {
          registerLocalChatMedia(uploaded.media.url, pendingMediaFile);
        }
        onLocalMediaMessageSent(uploaded);
        setInputText('');
        setReplyingTo(null);
        clearPendingMedia();
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'Ошибка отправки медиа');
      } finally {
        setIsUploadingMedia(false);
        setUploadPercent(0);
      }
      return;
    }

    const clean = inputText.trim();
    if (!clean) return;
    onSendMessage(clean, replyingTo || undefined);
    setInputText('');
    setReplyingTo(null);
  };

  const handleSendSticker = (stickerId: string) => {
    if (!isConnected) return;
    onSendMessage('', replyingTo || undefined, stickerId);
    setReplyingTo(null);
    setShowStickers(false);
  };

  const activePack = stickerPacks.find((p) => p.id === activeStickerPackId) || stickerPacks[0];
  const visibleUsers = onlineUsers;

  const formatTimeLabel = (ts: number) => {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const handleCopyCode = async () => {
    if (!chatRoomSession?.code) return;
    const ok = await copyToClipboard(chatRoomSession.code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleJoinCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = codeInput.replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      setCodeError('Введите ровно 4 цифры кода');
      return;
    }
    setCodeError('');
    onJoinCodeRoom(digits);
    setCodeInput('');
  };

  // In Host/Internet mode: prompt for 4-digit room code before entering chat
  if (networkMode === 'host' && (!chatRoomSession || chatRoomSession.isLan)) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 pb-[calc(1rem+var(--safe-bottom))] overflow-y-auto">
        <div className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5">
          {/* Network Mode Quick Switch */}
          <div className="flex p-1 bg-neutral-950 rounded-xl border border-neutral-800">
            <button
              type="button"
              onClick={() => setNetworkConnectionMode('host')}
              className="flex-1 min-h-[38px] py-1.5 px-2 text-xs font-semibold rounded-lg bg-neutral-800 text-white shadow flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>Через хост (код)</span>
            </button>
            <button
              type="button"
              onClick={() => setNetworkConnectionMode('lan')}
              className="flex-1 min-h-[38px] py-1.5 px-2 text-xs font-semibold rounded-lg text-neutral-400 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <Wifi className="w-3.5 h-3.5 shrink-0" />
              <span>Локальная сеть (без кода)</span>
            </button>
          </div>

          <div className="space-y-1">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-rose-400" />
              <span>Чат через интернет</span>
            </h2>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Создайте новый чат с кодом из 4 цифр или введите код, чтобы подключиться к собеседникам.
            </p>
          </div>

          <button
            type="button"
            onClick={onCreateCodeRoom}
            disabled={!isConnected}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-45 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-rose-600/25"
          >
            <Plus className="w-4 h-4" />
            <span>Создать чат (4 цифры)</span>
          </button>

          <div className="flex items-center gap-3 text-[11px] text-neutral-500">
            <span className="h-px flex-1 bg-neutral-800" />
            <span>или войдите по коду</span>
            <span className="h-px flex-1 bg-neutral-800" />
          </div>

          <form onSubmit={handleJoinCodeSubmit} className="space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                value={codeInput}
                onChange={(e) => {
                  setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setCodeError('');
                }}
                placeholder="Код (4 цифры)"
                className="flex-1 min-w-0 min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl px-3.5 py-2 text-base font-mono tracking-[0.25em] text-center text-white placeholder:tracking-normal placeholder:text-xs placeholder-neutral-500 outline-none transition"
              />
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

  // Waiting for auto-join in LAN mode
  if (!chatRoomSession) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4">
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-neutral-900 border border-neutral-800 text-xs text-neutral-300">
          <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
          <span>Подключаемся к локальному чату Wi-Fi (без кода)...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-2 md:p-3 overflow-hidden">
      {/* Image Lightbox */}
      {lightboxImageUrl && (
        <div
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center pt-[calc(1rem+var(--safe-top))] pb-[calc(1rem+var(--safe-bottom))] pl-[calc(1rem+var(--safe-left))] pr-[calc(1rem+var(--safe-right))]"
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            className="absolute top-[calc(1rem+var(--safe-top))] right-[calc(1rem+var(--safe-right))] p-2 rounded-full bg-neutral-900/90 border border-neutral-700 text-white hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImageUrl}
            alt="Просмотр изображения"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}

      {/* Main Global Chat Column */}
      <section className="flex-1 min-w-0 min-h-0 bg-neutral-900 border border-neutral-800 rounded-2xl flex flex-col overflow-hidden shadow-xl">
        {/* Top info bar */}
        <div className="px-3.5 py-2.5 bg-neutral-950/80 border-b border-neutral-800 flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-white truncate">
                {chatRoomSession.isLan ? 'Чат в локальной сети' : 'Чат по коду'}
              </h2>
              {chatRoomSession.code ? (
                <div className="inline-flex items-center gap-1 bg-neutral-900 border border-neutral-700 rounded-full pl-2.5 pr-1 py-0.5 text-xs font-mono">
                  <span className="text-neutral-400 text-[11px]">Код:</span>
                  <strong className="text-rose-300 tracking-widest">{chatRoomSession.code}</strong>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="p-1 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer"
                    title="Скопировать код чата"
                  >
                    {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                  <Wifi className="w-3 h-3" />
                  <span>Без кода</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-neutral-400 truncate mt-0.5">
              До 100 последних сообщений в памяти · стикеры и медиа до 10 МБ
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!chatRoomSession.isLan && (
              <button
                type="button"
                onClick={onLeaveChatRoom}
                className="min-h-[38px] px-2.5 py-1 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-300 hover:text-white flex items-center gap-1.5 cursor-pointer transition"
                title="Выйти и ввести другой код"
              >
                <LogOut className="w-3.5 h-3.5 text-rose-400" />
                <span className="hidden sm:inline">Сменить код</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowMobileUsers((prev) => !prev)}
              className="lg:hidden min-h-[38px] px-2.5 py-1 rounded-xl bg-neutral-900 border border-neutral-800 text-xs text-neutral-200 flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              <span className="font-mono tabular-nums">{visibleUsers.length}</span>
              {showMobileUsers ? (
                <ChevronUp className="w-3.5 h-3.5 text-neutral-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-neutral-400" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Mobile Online Users Drawer */}
        {showMobileUsers && (
          <div className="lg:hidden px-3 py-2 bg-neutral-950/60 border-b border-neutral-800 max-h-36 overflow-y-auto space-y-1.5 shrink-0">
            {visibleUsers.map((u) => {
              const isMe = u.id === currentUserId;
              const isSameLan = Boolean(selfLanGroupHash && u.lanGroupHash === selfLanGroupHash);
              return (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-2 text-xs text-neutral-200 py-0.5"
                >
                  <span className="truncate font-medium">
                    {u.nickname}
                    {isMe ? ' (вы)' : ''}
                  </span>
                  <span className="text-[11px] text-neutral-400 shrink-0">
                    {isSameLan ? 'локальная сеть' : 'через хост'}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-neutral-500 px-4">
              <p className="text-sm font-medium text-neutral-300">
                Общий чат пока пуст
              </p>
              <p className="text-xs text-neutral-500 mt-1 max-w-sm">
                Напишите приветствие, отправьте стикер или быстрое фото — сообщения увидят все участники приложения.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = msg.userId === currentUserId;
              const resolvedMediaUrl = msg.media?.url ? resolveServerUrl(msg.media.url) : '';
              return (
                <div
                  key={msg.id}
                  className={`group flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-neutral-400">
                    <span className="font-semibold text-neutral-200">{msg.nickname}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[10px] text-neutral-500">
                      {formatTimeLabel(msg.timestamp)}
                    </span>
                  </div>

                  <div
                    className={`relative max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                      msg.stickerUrl
                        ? 'bg-transparent px-1 py-1 shadow-none'
                        : isMe
                        ? 'bg-rose-600/90 text-white rounded-tr-sm'
                        : 'bg-neutral-800/95 text-neutral-100 border border-neutral-700/60 rounded-tl-sm'
                    }`}
                  >
                    {msg.replyTo && (
                      <div className="mb-1.5 pl-2 border-l-2 border-white/30 text-[11px] opacity-85 truncate">
                        <span className="font-semibold">{msg.replyTo.nickname}: </span>
                        <span>{msg.replyTo.text || '[медиа/стикер]'}</span>
                      </div>
                    )}

                    {msg.stickerUrl && (
                      <div className="w-28 h-28 flex items-center justify-center">
                        <StickerAsset
                          src={msg.stickerUrl}
                          alt={msg.stickerId || 'Стикер'}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}

                    {msg.media && (
                      <div className="mb-1.5">
                        {msg.media.expired ? (
                          <div className="px-3 py-2 rounded-xl bg-black/30 text-xs text-neutral-400">
                            Медиафайл удалён по квоте памяти
                          </div>
                        ) : msg.media.mediaKind === 'image' ? (
                          <GlobalCachedImage
                            src={msg.media.url}
                            alt={msg.media.originalName}
                            onOpenLightbox={setLightboxImageUrl}
                          />
                        ) : msg.media.mediaKind === 'video' ? (
                          <video
                            src={resolvedMediaUrl}
                            controls
                            playsInline
                            className="max-h-56 rounded-xl bg-black"
                          />
                        ) : (
                          <div className="flex items-center gap-2 p-2 rounded-xl bg-black/30">
                            <Music className="w-4 h-4 text-amber-400 shrink-0" />
                            <audio src={resolvedMediaUrl} controls className="h-8 max-w-[220px]" />
                          </div>
                        )}
                      </div>
                    )}

                    {msg.text && (
                      <p className="whitespace-pre-wrap break-words leading-relaxed">{msg.text}</p>
                    )}

                    {/* Quick Hover Actions */}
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
                            hasMedia: Boolean(msg.media),
                            mediaKind: msg.media?.mediaKind,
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
                          onClick={() => onDeleteMessage(msg.id)}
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
          <div ref={feedEndRef} />
        </div>

        {/* Bottom Input Area */}
        <div className="p-2.5 sm:p-3 bg-neutral-950 border-t border-neutral-800 space-y-2 shrink-0 relative">
          {/* Sticker Drawer */}
          {showStickers && (
            <div
              ref={stickerPanelRef}
              className="absolute bottom-full left-2 right-2 sm:left-auto sm:right-3 mb-2 sm:w-80 bg-neutral-900 border border-neutral-700/80 rounded-2xl shadow-2xl p-2.5 z-30"
            >
              <div className="flex items-center gap-1 pb-2 mb-2 border-b border-neutral-800">
                <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto">
                  {stickerPacks.map((pack) => (
                    <button
                      key={pack.id}
                      type="button"
                      onClick={() => setActiveStickerPackId(pack.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer shrink-0 ${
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
                  title="Проверить новые стикеры на сервере"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${stickerSync.isSyncing ? 'animate-spin text-amber-400' : ''}`}
                  />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5 max-h-52 overflow-y-auto">
                {activePack?.stickers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSendSticker(s.id)}
                    className="p-1.5 rounded-xl hover:bg-neutral-800 transition flex items-center justify-center cursor-pointer"
                    title={s.id}
                  >
                    <StickerAsset src={s.url} version={s.version} alt={s.id} className="w-12 h-12" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {mediaError && (
            <div className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
              <span>{mediaError}</span>
              <button type="button" onClick={() => setMediaError(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {replyingTo && (
            <div className="px-3 py-1.5 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0 truncate text-neutral-300">
                <span className="text-rose-400 font-medium">Ответ {replyingTo.nickname}: </span>
                <span>{replyingTo.text || '[медиа/стикер]'}</span>
              </div>
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                className="text-neutral-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {pendingMediaFile && (
            <div className="p-2 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {pendingMediaFile.type.startsWith('image/') && pendingMediaPreview ? (
                  <img
                    src={pendingMediaPreview}
                    alt={pendingMediaFile.name}
                    className="w-10 h-10 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <Film className="w-5 h-5 text-rose-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs text-white truncate">{pendingMediaFile.name}</div>
                  <div className="text-[11px] font-mono tabular-nums text-neutral-400">
                    {formatBytes(pendingMediaFile.size)}
                    {isUploadingMedia ? ` · ${uploadPercent}%` : ''}
                  </div>
                </div>
              </div>
              {!isUploadingMedia && (
                <button
                  type="button"
                  onClick={clearPendingMedia}
                  className="p-1 text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSend} className="flex items-center gap-1.5 sm:gap-2">
            <input
              ref={mediaInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,video/*,audio/*"
              onChange={handleSelectMediaFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => mediaInputRef.current?.click()}
              disabled={!isConnected || isUploadingMedia}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0 disabled:opacity-40"
              title="Прикрепить картинку, видео или аудио (до 10 МБ)"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowStickers((prev) => !prev)}
              disabled={!isConnected || isUploadingMedia}
              className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition cursor-pointer shrink-0 disabled:opacity-40 ${
                showStickers
                  ? 'bg-neutral-800 border-rose-500/60 text-rose-300'
                  : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-neutral-300 hover:text-white'
              }`}
              title="Стикеры"
            >
              <Sticker className="w-4 h-4" />
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              maxLength={500}
              placeholder={
                isConnected
                  ? 'Сообщение в общий чат...'
                  : 'Подключение к серверу...'
              }
              disabled={!isConnected || isUploadingMedia}
              className="flex-1 min-w-0 min-h-[44px] bg-neutral-900 border border-neutral-800 focus:border-rose-500 rounded-xl px-3.5 py-2 text-sm text-white placeholder-neutral-500 outline-none transition"
            />

            <button
              type="submit"
              disabled={!isConnected || isUploadingMedia || (!inputText.trim() && !pendingMediaFile)}
              className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0"
              title="Отправить"
            >
              {isUploadingMedia ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </form>
        </div>
      </section>

      {/* Desktop Connected App Users Sidebar */}
      <aside className="hidden lg:flex w-72 xl:w-80 bg-neutral-900 border border-neutral-800 rounded-2xl flex-col overflow-hidden shrink-0">
        <div className="px-4 py-3 bg-neutral-950/80 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Users className="w-4 h-4 text-emerald-400" />
            <span>
              {networkMode === 'lan' ? 'Устройства в сети' : 'Онлайн в приложении'}
            </span>
          </div>
          <span className="text-xs font-mono tabular-nums text-neutral-400">
            {visibleUsers.length}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {visibleUsers.map((u) => {
            const isMe = u.id === currentUserId;
            const isSameLan = Boolean(selfLanGroupHash && u.lanGroupHash === selfLanGroupHash);
            const tabLabel =
              u.activeTab === 'chat'
                ? 'В общем чате'
                : u.activeTab === 'p2p'
                ? 'В обмене медиа'
                : u.inVideoRoomId
                ? `Смотрит (${u.inVideoRoomId})`
                : 'Выбор комнаты';
            return (
              <div
                key={u.id}
                className="px-3 py-2.5 rounded-xl bg-neutral-950/70 border border-neutral-800/80 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white truncate">
                    {u.nickname}
                    {isMe ? ' (вы)' : ''}
                  </span>
                  {isSameLan ? (
                    <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Globe className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  )}
                </div>
                <div className="text-[11px] text-neutral-400 truncate">
                  {tabLabel} · {isSameLan ? 'одна Wi-Fi сеть' : 'через хост'}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
};
