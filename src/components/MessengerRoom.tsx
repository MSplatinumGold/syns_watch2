import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  QrCode,
  Download,
  File as FileIcon,
  Image as ImageIcon,
  Share2,
  Server,
  Upload,
  Pin,
  PinOff,
} from 'lucide-react';
import type {
  AppUserPresence,
  ChatMessage,
  ChatReplyRef,
  NetworkConnectionMode,
} from '../types/watchparty.ts';
import type {
  IncomingP2PTransfer,
  OutgoingP2PTransfer,
} from '../hooks/useGlobalP2PShare.ts';
import { copyToClipboard, formatBytes } from '../utils/format.ts';
import {
  getPinnedStickerPackIds,
  refreshStickerPacksFromServer,
  sortStickerPacksWithPinned,
  togglePinStickerPack,
  usePinnedStickerPackIds,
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
import {
  isDesktopQrSupported,
  parseInviteInput,
  resolveServerUrl,
  setNetworkConnectionMode,
} from '../utils/serverConfig.ts';
import { InlineMediaTray } from './InlineMediaTray.tsx';

const MAX_CHAT_MEDIA_BYTES = 10 * 1024 * 1024;

interface MessengerRoomProps {
  messages: ChatMessage[];
  onlineUsers: AppUserPresence[];
  currentUserId: string;
  selfLanGroupHash: string;
  networkMode: NetworkConnectionMode;
  isConnected: boolean;
  p2pEnabled: boolean;
  onToggleP2P: (enabled: boolean) => void;
  chatRoomSession: { roomKey: string; code: string | null; isLan: boolean } | null;
  onCreateCodeRoom: () => void;
  onJoinCodeRoom: (code: string) => void;
  onLeaveChatRoom: () => void;
  onSendMessage: (text: string, replyTo?: ChatReplyRef, stickerId?: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onLocalMediaMessageSent: (message: ChatMessage) => void;
  outgoingTransfers: OutgoingP2PTransfer[];
  incomingTransfers: IncomingP2PTransfer[];
  onSendFiles: (files: File[], recipients: AppUserPresence[], useP2P: boolean) => void;
  onAcceptIncoming: (transferId: string) => void;
  onDeclineIncoming: (transferId: string) => void;
  onCancelOutgoing: (key: string) => void;
  onDismissIncoming: (transferId: string) => void;
  onDismissOutgoing: (key: string) => void;
  onOpenQrInvite?: (code: string) => void;
  inlineMediaTrayEnabled?: boolean;
}

type TimelineItem =
  | { kind: 'message'; sortAt: number; seq: number; message: ChatMessage }
  | { kind: 'incoming'; sortAt: number; seq: number; transfer: IncomingP2PTransfer }
  | { kind: 'outgoing'; sortAt: number; seq: number; transfer: OutgoingP2PTransfer };

function isQuickChatMediaType(file: File): boolean {
  return (
    (file.type.startsWith('image/') && file.type !== 'image/svg+xml') ||
    file.type.startsWith('video/') ||
    file.type.startsWith('audio/')
  );
}

function renderFileTypeIcon(mimeType: string) {
  if (mimeType.startsWith('image/')) return <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />;
  if (mimeType.startsWith('video/')) return <Film className="w-4 h-4 text-rose-400 shrink-0" />;
  if (mimeType.startsWith('audio/')) return <Music className="w-4 h-4 text-sky-400 shrink-0" />;
  return <FileIcon className="w-4 h-4 text-neutral-300 shrink-0" />;
}

const MessengerCachedImage: React.FC<{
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

export const MessengerRoom: React.FC<MessengerRoomProps> = ({
  messages,
  onlineUsers,
  currentUserId,
  selfLanGroupHash,
  networkMode,
  isConnected,
  p2pEnabled,
  onToggleP2P,
  chatRoomSession,
  onCreateCodeRoom,
  onJoinCodeRoom,
  onLeaveChatRoom,
  onSendMessage,
  onDeleteMessage,
  onLocalMediaMessageSent,
  outgoingTransfers,
  incomingTransfers,
  onSendFiles,
  onAcceptIncoming,
  onDeclineIncoming,
  onCancelOutgoing,
  onDismissIncoming,
  onDismissOutgoing,
  onOpenQrInvite,
  inlineMediaTrayEnabled = false,
}) => {
  const [inputText, setInputText] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const stickerPacks = useStickerPacks();
  const pinnedPackIds = usePinnedStickerPackIds();
  const orderedStickerPacks = useMemo(
    () => sortStickerPacksWithPinned(stickerPacks, pinnedPackIds),
    [stickerPacks, pinnedPackIds]
  );
  const stickerSync = useStickerSyncState();
  const [showStickers, setShowStickers] = useState(false);
  const [showInlineMediaTray, setShowInlineMediaTray] = useState(false);
  const [activeStickerPackId, setActiveStickerPackId] = useState(() => {
    const pinned = getPinnedStickerPackIds();
    return pinned[0] || stickerPacks[0]?.id || 'persik';
  });
  const [replyingTo, setReplyingTo] = useState<ChatReplyRef | null>(null);

  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [queuedPreviewUrl, setQueuedPreviewUrl] = useState<string | null>(null);
  const [forceFileTransfer, setForceFileTransfer] = useState(false);
  const [customRecipientIds, setCustomRecipientIds] = useState<string[] | null>(null);
  const [showRecipientPicker, setShowRecipientPicker] = useState(false);

  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [showMobileUsers, setShowMobileUsers] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const feedEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stickerPanelRef = useRef<HTMLDivElement>(null);
  const canShowDesktopQr = isDesktopQrSupported();

  const otherUsers = useMemo(
    () => onlineUsers.filter((u) => u.id !== currentUserId),
    [onlineUsers, currentUserId]
  );

  // Selected recipients for file transfer mode (default = everyone in the room)
  const effectiveRecipients = useMemo(() => {
    if (customRecipientIds === null) return otherUsers;
    const valid = otherUsers.filter((u) => customRecipientIds.includes(u.id));
    return valid;
  }, [otherUsers, customRecipientIds]);

  // Unified chronological messenger timeline
  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [];
    let seq = 0;
    for (const m of messages) {
      items.push({ kind: 'message', sortAt: m.timestamp, seq: seq++, message: m });
    }
    for (const t of incomingTransfers) {
      items.push({ kind: 'incoming', sortAt: t.createdAt, seq: seq++, transfer: t });
    }
    for (const t of outgoingTransfers) {
      items.push({ kind: 'outgoing', sortAt: t.createdAt, seq: seq++, transfer: t });
    }
    items.sort((a, b) => (a.sortAt !== b.sortAt ? a.sortAt - b.sortAt : a.seq - b.seq));
    return items;
  }, [messages, incomingTransfers, outgoingTransfers]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [timeline.length]);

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
      if (queuedPreviewUrl) URL.revokeObjectURL(queuedPreviewUrl);
    };
  }, [queuedPreviewUrl]);

  const clearQueuedFiles = () => {
    if (queuedPreviewUrl) URL.revokeObjectURL(queuedPreviewUrl);
    setQueuedPreviewUrl(null);
    setQueuedFiles([]);
    setForceFileTransfer(false);
    setShowRecipientPicker(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Determine whether current queued files will go as inline chat media or via file transfer channel
  const canSendAsQuickChatMedia = useMemo(() => {
    if (forceFileTransfer || p2pEnabled) return false;
    if (queuedFiles.length !== 1) return false;
    const single = queuedFiles[0];
    return isQuickChatMediaType(single) && single.size <= MAX_CHAT_MEDIA_BYTES;
  }, [queuedFiles, forceFileTransfer, p2pEnabled]);

  const handleQueueFiles = async (fileList: FileList | File[] | null) => {
    setMediaError(null);
    if (!fileList || fileList.length === 0) return;
    const raw = Array.from(fileList).filter((f) => f.size > 0);
    if (raw.length === 0) return;

    const processed: File[] = [];
    for (const f of raw) {
      if (
        raw.length === 1 &&
        f.type.startsWith('image/') &&
        f.type !== 'image/gif' &&
        f.type !== 'image/svg+xml'
      ) {
        try {
          const compressed = await compressImageForChat(f);
          processed.push(compressed);
          continue;
        } catch {}
      }
      processed.push(f);
    }

    const nextQueue = [...queuedFiles, ...processed];
    setQueuedFiles(nextQueue);
    setShowStickers(false);

    if (queuedPreviewUrl) URL.revokeObjectURL(queuedPreviewUrl);
    if (nextQueue.length === 1 && nextQueue[0].type.startsWith('image/')) {
      setQueuedPreviewUrl(URL.createObjectURL(nextQueue[0]));
    } else {
      setQueuedPreviewUrl(null);
    }
  };

  const handleRemoveQueuedFile = (idx: number) => {
    const next = queuedFiles.filter((_, i) => i !== idx);
    if (next.length === 0) {
      clearQueuedFiles();
      return;
    }
    setQueuedFiles(next);
    if (queuedPreviewUrl) URL.revokeObjectURL(queuedPreviewUrl);
    if (next.length === 1 && next[0].type.startsWith('image/')) {
      setQueuedPreviewUrl(URL.createObjectURL(next[0]));
    } else {
      setQueuedPreviewUrl(null);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isConnected || isUploadingMedia) return;
    setMediaError(null);

    if (queuedFiles.length > 0) {
      // Path A: Single image/video/audio <= 10 MB -> save in chat media history
      if (canSendAsQuickChatMedia) {
        const mediaFile = queuedFiles[0];
        setIsUploadingMedia(true);
        setUploadPercent(0);
        try {
          const formData = new FormData();
          formData.append('media', mediaFile);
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
            registerLocalChatMedia(uploaded.media.url, mediaFile);
          }
          onLocalMediaMessageSent(uploaded);
          setInputText('');
          setReplyingTo(null);
          clearQueuedFiles();
        } catch (err) {
          setMediaError(err instanceof Error ? err.message : 'Ошибка отправки медиа');
        } finally {
          setIsUploadingMedia(false);
          setUploadPercent(0);
        }
        return;
      }

      // Path B: Any files, large files > 10 MB, multi-file batches, or P2P direct transfer
      if (effectiveRecipients.length === 0) {
        setMediaError(
          otherUsers.length === 0
            ? 'Для передачи файлов или больших видео нужен хотя бы один собеседник в комнате.'
            : 'Выберите хотя бы одного получателя.'
        );
        return;
      }

      onSendFiles(queuedFiles, effectiveRecipients, p2pEnabled);
      clearQueuedFiles();

      // If user also typed text, send it as a chat message alongside the files
      const cleanCaption = inputText.trim();
      if (cleanCaption) {
        onSendMessage(cleanCaption, replyingTo || undefined);
        setInputText('');
        setReplyingTo(null);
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

  const toggleRecipientId = (userId: string) => {
    setCustomRecipientIds((prev) => {
      const base = prev === null ? otherUsers.map((u) => u.id) : prev;
      return base.includes(userId) ? base.filter((id) => id !== userId) : [...base, userId];
    });
  };

  const activePack =
    orderedStickerPacks.find((p) => p.id === activeStickerPackId) || orderedStickerPacks[0];
  const isActivePackPinned = Boolean(activePack && pinnedPackIds.includes(activePack.id));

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
    const parsed = parseInviteInput(codeInput);
    const digits = (parsed.roomId || codeInput).replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      setCodeError('Введите ровно 4 цифры кода');
      return;
    }
    setCodeError('');
    onJoinCodeRoom(digits);
    setCodeInput('');
  };

  // Host/Internet mode: prompt for 4-digit room code before entering Messenger
  if (networkMode === 'host' && (!chatRoomSession || chatRoomSession.isLan)) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 pb-[calc(1rem+var(--safe-bottom))] overflow-y-auto">
        <div className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5">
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
              <span>Чат и медиа</span>
            </h2>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Единый мессенджер: переписка, стикеры, фото, видео и отправка любых файлов без ограничений по размеру.
            </p>
          </div>

          <button
            type="button"
            onClick={onCreateCodeRoom}
            disabled={!isConnected}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-45 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-rose-600/25"
          >
            <Plus className="w-4 h-4" />
            <span>Создать комнату (4 цифры)</span>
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
                value={codeInput}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.includes('chatCode=') || val.includes('://')) {
                    const parsed = parseInviteInput(val);
                    setCodeInput(parsed.roomId.replace(/\D/g, '').slice(0, 4));
                  } else {
                    setCodeInput(val.replace(/\D/g, '').slice(0, 4));
                  }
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

      {/* Main Messenger Column */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          void handleQueueFiles(e.dataTransfer.files);
        }}
        className="flex-1 min-w-0 min-h-0 bg-neutral-900 border border-neutral-800 rounded-2xl flex flex-col overflow-hidden shadow-xl relative"
      >
        {/* Drag-and-Drop Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-40 bg-neutral-950/85 backdrop-blur-sm border-2 border-dashed border-rose-500 rounded-2xl flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Upload className="w-8 h-8 text-rose-400" />
            <p className="text-sm font-semibold text-white">Отпустите файлы для отправки в чат</p>
            <p className="text-xs text-neutral-400">Фото, видео, архивы, APK и документы</p>
          </div>
        )}

        {/* Top Messenger Header */}
        <div className="px-3.5 py-2.5 bg-neutral-950/80 border-b border-neutral-800 flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-white truncate">
                {chatRoomSession.isLan ? 'Чат и медиа · Wi-Fi' : 'Чат и медиа'}
              </h2>
              {chatRoomSession.code ? (
                <div className="inline-flex items-center gap-1 bg-neutral-900 border border-neutral-700 rounded-full pl-2.5 pr-1 py-0.5 text-xs font-mono">
                  <span className="text-neutral-400 text-[11px]">Код:</span>
                  <strong className="text-rose-300 tracking-widest tabular-nums">{chatRoomSession.code}</strong>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="p-1 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer"
                    title="Скопировать код комнаты"
                  >
                    {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                  {canShowDesktopQr && onOpenQrInvite && (
                    <button
                      type="button"
                      onClick={() => onOpenQrInvite(chatRoomSession.code!)}
                      className="p-1 rounded-full hover:bg-neutral-800 text-neutral-300 hover:text-white cursor-pointer"
                      title="Показать QR-код для входа с телефона"
                    >
                      <QrCode className="w-3.5 h-3.5 text-rose-400" />
                    </button>
                  )}
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                  <Wifi className="w-3 h-3" />
                  <span>Без кода</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-neutral-400 truncate mt-0.5">
              Сообщения, стикеры, фото, видео и передача любых файлов
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Transport Mode Toggle for large/arbitrary files */}
            <button
              type="button"
              onClick={() => onToggleP2P(!p2pEnabled)}
              className={`min-h-[38px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                p2pEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:text-white'
              }`}
              title={
                p2pEnabled
                  ? 'Файлы передаются напрямую P2P (0 МБ трафика сервера). Нажмите, чтобы переключить на сервер.'
                  : 'Файлы передаются через сервер без лимита. Нажмите для прямой передачи P2P.'
              }
            >
              {p2pEnabled ? (
                <>
                  <Share2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="hidden sm:inline">P2P</span>
                </>
              ) : (
                <>
                  <Server className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="hidden sm:inline">Сервер</span>
                </>
              )}
            </button>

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
              <span className="font-mono tabular-nums">{onlineUsers.length}</span>
              {showMobileUsers ? (
                <ChevronUp className="w-3.5 h-3.5 text-neutral-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-neutral-400" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Mobile Users Drawer */}
        {showMobileUsers && (
          <div className="lg:hidden px-3 py-2 bg-neutral-950/60 border-b border-neutral-800 max-h-36 overflow-y-auto space-y-1.5 shrink-0">
            {onlineUsers.map((u) => {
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

        {/* Unified Chronological Messenger Feed */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3">
          {timeline.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-neutral-500 px-4">
              <p className="text-sm font-medium text-neutral-300">
                Диалог пока пуст
              </p>
              <p className="text-xs text-neutral-500 mt-1 max-w-sm">
                Напишите сообщение, отправьте стикер или прикрепите фото, видео и любые файлы через кнопку скрепки или перетаскиванием.
              </p>
            </div>
          ) : (
            timeline.map((entry) => {
              if (entry.kind === 'incoming') {
                const item = entry.transfer;
                const pct =
                  item.size > 0
                    ? Math.min(100, Math.round((item.receivedBytes / item.size) * 100))
                    : 0;
                return (
                  <div key={`in-${item.transferId}`} className="flex flex-col items-start">
                    <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-neutral-400">
                      <span className="font-semibold text-neutral-200">{item.fromNickname}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-[10px] text-neutral-500">
                        {formatTimeLabel(item.createdAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`text-[10px] font-medium ${
                          item.viaServer ? 'text-sky-400' : 'text-emerald-400'
                        }`}
                      >
                        {item.viaServer ? 'файл через сервер' : 'файл P2P'}
                      </span>
                    </div>

                    <div className="max-w-[88%] sm:max-w-[74%] min-w-[240px] rounded-2xl rounded-tl-sm bg-neutral-800/95 border border-neutral-700/70 p-3 space-y-2.5 shadow-sm">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-700 flex items-center justify-center shrink-0">
                            {renderFileTypeIcon(item.mimeType)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {item.fileName}
                            </div>
                            <div className="text-[11px] text-neutral-400 font-mono tabular-nums mt-0.5">
                              {formatBytes(item.size)}
                              {item.status === 'receiving' && item.speedBps > 0
                                ? ` · ${formatBytes(item.speedBps)}/с`
                                : ''}
                            </div>
                          </div>
                        </div>

                        {item.status !== 'pending' && (
                          <button
                            type="button"
                            onClick={() => onDismissIncoming(item.transferId)}
                            className="p-1 text-neutral-500 hover:text-white cursor-pointer shrink-0"
                            title="Убрать из ленты"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {item.status === 'pending' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onAcceptIncoming(item.transferId)}
                            className="flex-1 min-h-[38px] py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer transition"
                          >
                            Принять
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeclineIncoming(item.transferId)}
                            className="min-h-[38px] py-1.5 px-3 rounded-xl bg-neutral-900 hover:bg-neutral-700 border border-neutral-700 text-neutral-300 text-xs font-medium cursor-pointer transition"
                          >
                            Отклонить
                          </button>
                        </div>
                      )}

                      {item.status === 'receiving' && (
                        <div className="space-y-1">
                          <div className="w-full h-1.5 rounded-full bg-neutral-900 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 transition-all duration-150"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="text-[11px] text-neutral-400 font-mono tabular-nums">
                            Приём: {pct}% ({formatBytes(item.receivedBytes)} / {formatBytes(item.size)})
                          </div>
                        </div>
                      )}

                      {item.status === 'completed' && item.blobUrl && (
                        <div className="space-y-2">
                          {item.mimeType.startsWith('image/') && (
                            <img
                              src={item.blobUrl}
                              alt={item.fileName}
                              onClick={() => setLightboxImageUrl(item.blobUrl!)}
                              className="max-h-52 w-auto rounded-xl object-contain bg-black/40 cursor-zoom-in"
                            />
                          )}
                          {item.mimeType.startsWith('video/') && (
                            <video
                              src={item.blobUrl}
                              controls
                              playsInline
                              className="max-h-52 w-full rounded-xl bg-black"
                            />
                          )}
                          {item.mimeType.startsWith('audio/') && (
                            <audio src={item.blobUrl} controls className="w-full h-9" />
                          )}
                          <a
                            href={item.blobUrl}
                            download={item.fileName}
                            className="w-full min-h-[38px] py-1.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Сохранить файл</span>
                          </a>
                        </div>
                      )}

                      {item.status === 'error' && (
                        <p className="text-[11px] text-rose-400">
                          {item.errorMessage || 'Ошибка передачи'}
                        </p>
                      )}
                    </div>
                  </div>
                );
              }

              if (entry.kind === 'outgoing') {
                const item = entry.transfer;
                const pct =
                  item.size > 0
                    ? Math.min(100, Math.round((item.sentBytes / item.size) * 100))
                    : 0;
                const statusLabel =
                  item.status === 'waiting'
                    ? 'Ожидание ответа получателя...'
                    : item.status === 'sending'
                    ? `Отправка ${pct}%${item.speedBps > 0 ? ` · ${formatBytes(item.speedBps)}/с` : ''}`
                    : item.status === 'completed'
                    ? 'Доставлено'
                    : item.status === 'rejected'
                    ? 'Получатель отклонил файл'
                    : item.status === 'cancelled'
                    ? 'Отменено'
                    : item.errorMessage || 'Ошибка передачи';

                return (
                  <div key={`out-${item.key}`} className="flex flex-col items-end">
                    <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-neutral-400">
                      <span className="font-semibold text-neutral-200">Вы → {item.targetNickname}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-[10px] text-neutral-500">
                        {formatTimeLabel(item.createdAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`text-[10px] font-medium ${
                          item.viaServer ? 'text-sky-400' : 'text-emerald-400'
                        }`}
                      >
                        {item.viaServer ? 'через сервер' : 'P2P'}
                      </span>
                    </div>

                    <div className="max-w-[88%] sm:max-w-[74%] min-w-[230px] rounded-2xl rounded-tr-sm bg-neutral-950/90 border border-neutral-800 p-3 space-y-2 shadow-sm">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center shrink-0">
                            {renderFileTypeIcon(item.mimeType)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {item.fileName}
                            </div>
                            <div className="text-[11px] text-neutral-400 font-mono tabular-nums mt-0.5">
                              {formatBytes(item.size)}
                            </div>
                          </div>
                        </div>

                        {item.status === 'waiting' || item.status === 'sending' ? (
                          <button
                            type="button"
                            onClick={() => onCancelOutgoing(item.key)}
                            className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-[11px] text-neutral-300 cursor-pointer shrink-0"
                          >
                            Отменить
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onDismissOutgoing(item.key)}
                            className="p-1 text-neutral-500 hover:text-white cursor-pointer shrink-0"
                            title="Убрать из ленты"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {item.status === 'sending' && (
                        <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                          <div
                            className="h-full bg-rose-500 transition-all duration-150"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}

                      <div
                        className={`text-[11px] font-mono tabular-nums ${
                          item.status === 'completed'
                            ? 'text-emerald-400'
                            : item.status === 'rejected' || item.status === 'error'
                            ? 'text-rose-400'
                            : 'text-neutral-400'
                        }`}
                      >
                        {statusLabel}
                      </div>
                    </div>
                  </div>
                );
              }

              // Standard Chat Message
              const msg = entry.message;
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
                        ? 'chat-msg-bubble chat-msg-self bg-rose-600/90 text-white rounded-tr-sm'
                        : 'chat-msg-bubble chat-msg-other bg-neutral-800/95 text-neutral-100 border border-neutral-700/60 rounded-tl-sm'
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
                          <MessengerCachedImage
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

        {/* Messenger Bottom Composer */}
        <div className="p-2.5 sm:p-3 bg-neutral-950 border-t border-neutral-800 space-y-2 shrink-0 relative">
          {/* Sticker Drawer */}
          {showStickers && (
            <div
              ref={stickerPanelRef}
              className="absolute bottom-full left-2 right-2 sm:left-auto sm:right-3 mb-2 sm:w-80 bg-neutral-900 border border-neutral-700/80 rounded-2xl shadow-2xl p-2.5 z-30"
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
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer shrink-0 flex items-center gap-1 ${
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

          {/* Queued Attachments Bar */}
          {queuedFiles.length > 0 && (
            <div className="p-2 rounded-xl bg-neutral-900 border border-neutral-800 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-[11px] font-medium text-neutral-300 flex items-center gap-1.5 flex-wrap">
                  <span>Вложения: {queuedFiles.length}</span>
                  <span aria-hidden="true">·</span>
                  <span className={canSendAsQuickChatMedia ? 'text-rose-300' : 'text-emerald-300'}>
                    {canSendAsQuickChatMedia
                      ? 'Быстрое медиа в чат'
                      : p2pEnabled
                      ? 'Передача файлов P2P'
                      : 'Передача файлов через сервер'}
                  </span>
                </div>

                {queuedFiles.length === 1 &&
                  isQuickChatMediaType(queuedFiles[0]) &&
                  queuedFiles[0].size <= MAX_CHAT_MEDIA_BYTES &&
                  !p2pEnabled && (
                    <button
                      type="button"
                      onClick={() => setForceFileTransfer((prev) => !prev)}
                      className="text-[11px] text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      {forceFileTransfer ? 'Отправить как медиа в чат' : 'Отправить как файл'}
                    </button>
                  )}
              </div>

              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {queuedFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${file.size}-${idx}`}
                    className="flex items-center justify-between gap-2 bg-neutral-950/75 px-2.5 py-1.5 rounded-lg border border-neutral-800/80"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {queuedFiles.length === 1 && queuedPreviewUrl ? (
                        <img
                          src={queuedPreviewUrl}
                          alt={file.name}
                          className="w-8 h-8 rounded object-cover shrink-0"
                        />
                      ) : (
                        renderFileTypeIcon(file.type)
                      )}
                      <div className="min-w-0">
                        <div className="text-xs text-white truncate">{file.name}</div>
                        <div className="text-[10px] font-mono tabular-nums text-neutral-400">
                          {formatBytes(file.size)}
                          {isUploadingMedia ? ` · ${uploadPercent}%` : ''}
                        </div>
                      </div>
                    </div>
                    {!isUploadingMedia && (
                      <button
                        type="button"
                        onClick={() => handleRemoveQueuedFile(idx)}
                        className="p-1 text-neutral-400 hover:text-white cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Recipient Selector when routing via file transfer channel */}
              {!canSendAsQuickChatMedia && (
                <div className="pt-1 border-t border-neutral-800/80 space-y-1.5">
                  {otherUsers.length === 0 ? (
                    <p className="text-[11px] text-amber-300/90">
                      В комнате пока нет других участников для приёма файла. Пригласите друга по коду или отправьте фото/видео до 10 МБ прямо в ленту чата.
                    </p>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-neutral-400">
                          Получатели:{' '}
                          <strong className="text-neutral-200">
                            {effectiveRecipients.length === otherUsers.length
                              ? `все в комнате (${otherUsers.length})`
                              : `${effectiveRecipients.length} из ${otherUsers.length}`}
                          </strong>
                        </span>
                        {otherUsers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setShowRecipientPicker((prev) => !prev)}
                            className="text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                          >
                            {showRecipientPicker ? 'Скрыть' : 'Выбрать'}
                          </button>
                        )}
                      </div>

                      {showRecipientPicker && otherUsers.length > 1 && (
                        <div className="flex flex-wrap gap-1.5">
                          {otherUsers.map((u) => {
                            const selected = effectiveRecipients.some((r) => r.id === u.id);
                            return (
                              <button
                                key={u.id}
                                type="button"
                                onClick={() => toggleRecipientId(u.id)}
                                className={`px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition flex items-center gap-1 ${
                                  selected
                                    ? 'bg-rose-500/20 border-rose-500/50 text-white'
                                    : 'bg-neutral-950 border-neutral-800 text-neutral-400 hover:text-white'
                                }`}
                              >
                                {selected && <Check className="w-3 h-3 text-rose-400" />}
                                <span>{u.nickname}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {inlineMediaTrayEnabled && showInlineMediaTray && (
            <InlineMediaTray
              disabled={!isConnected || isUploadingMedia}
              onSelectFile={(file) => void handleQueueFiles([file])}
              onOpenSystemPicker={() => fileInputRef.current?.click()}
              onClose={() => setShowInlineMediaTray(false)}
            />
          )}

          {/* Main Input Row (Telegram-style unified bar: supports text, stickers, and any file via paperclip) */}
          <form
            onSubmit={handleSend}
            className="flex items-center gap-0.5 rounded-2xl bg-neutral-900 border border-neutral-800 focus-within:border-neutral-600 px-1.5 py-1 transition"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={(e) => {
                void handleQueueFiles(e.target.files);
                if (fileInputRef.current) fileInputRef.current.value = '';
              }}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => {
                if (inlineMediaTrayEnabled) {
                  setShowStickers(false);
                  setShowInlineMediaTray((prev) => !prev);
                } else {
                  fileInputRef.current?.click();
                }
              }}
              disabled={!isConnected || isUploadingMedia}
              className={`p-2 rounded-xl flex items-center justify-center transition cursor-pointer shrink-0 disabled:opacity-35 ${
                inlineMediaTrayEnabled && showInlineMediaTray
                  ? 'text-rose-400 hover:bg-neutral-800/70'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-800/70'
              }`}
              title={
                inlineMediaTrayEnabled
                  ? 'Открыть встроенную ленту фото и видео'
                  : 'Прикрепить фото, видео или любой файл'
              }
            >
              <Paperclip className="w-5 h-5" />
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              maxLength={500}
              placeholder={
                isConnected
                  ? 'Написать сообщение...'
                  : 'Подключение к серверу...'
              }
              disabled={!isConnected || isUploadingMedia}
              className="flex-1 min-w-0 min-h-[38px] bg-transparent px-1.5 py-1.5 text-sm text-white placeholder-neutral-500 outline-none"
            />

            <button
              type="button"
              onClick={() => setShowStickers((prev) => !prev)}
              disabled={!isConnected || isUploadingMedia}
              className={`p-2 rounded-xl flex items-center justify-center transition cursor-pointer shrink-0 disabled:opacity-35 ${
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
              disabled={
                !isConnected ||
                isUploadingMedia ||
                (!inputText.trim() && queuedFiles.length === 0)
              }
              className="p-2 rounded-xl text-rose-400 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-30 flex items-center justify-center transition cursor-pointer shrink-0"
              title="Отправить"
            >
              {isUploadingMedia ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Send className="w-5 h-5" />
              )}
            </button>
          </form>
        </div>
      </section>

      {/* Desktop Connected Users Sidebar */}
      <aside className="hidden lg:flex w-72 xl:w-80 bg-neutral-900 border border-neutral-800 rounded-2xl flex-col overflow-hidden shrink-0">
        <div className="px-4 py-3 bg-neutral-950/80 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Users className="w-4 h-4 text-emerald-400" />
            <span>
              {networkMode === 'lan' ? 'Устройства в сети' : 'Участники комнаты'}
            </span>
          </div>
          <span className="text-xs font-mono tabular-nums text-neutral-400">
            {onlineUsers.length}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {onlineUsers.map((u) => {
            const isMe = u.id === currentUserId;
            const isSameLan = Boolean(selfLanGroupHash && u.lanGroupHash === selfLanGroupHash);
            const tabLabel =
              u.activeTab === 'chat'
                ? 'В чате и медиа'
                : u.activeTab === 'beta'
                ? 'В бета-режиме (YouTube)'
                : u.inVideoRoomId
                ? `Смотрит видео (${u.inVideoRoomId})`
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
