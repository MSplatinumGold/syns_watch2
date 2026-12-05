import React, { useMemo, useRef, useState } from 'react';
import {
  Share2,
  Upload,
  Check,
  X,
  Download,
  Wifi,
  Globe,
  File as FileIcon,
  Image as ImageIcon,
  Film,
  Music,
  Users,
  Send,
} from 'lucide-react';
import type { AppUserPresence, NetworkConnectionMode } from '../types/watchparty.ts';
import type {
  IncomingP2PTransfer,
  OutgoingP2PTransfer,
} from '../hooks/useGlobalP2PShare.ts';
import { formatBytes } from '../utils/format.ts';

interface GlobalP2PShareRoomProps {
  onlineUsers: AppUserPresence[];
  currentUserId: string;
  selfLanGroupHash: string;
  networkMode: NetworkConnectionMode;
  isConnected: boolean;
  outgoingTransfers: OutgoingP2PTransfer[];
  incomingTransfers: IncomingP2PTransfer[];
  onSendFiles: (files: File[], recipients: AppUserPresence[]) => void;
  onAcceptIncoming: (transferId: string) => void;
  onDeclineIncoming: (transferId: string) => void;
  onCancelOutgoing: (key: string) => void;
  onDismissIncoming: (transferId: string) => void;
  onDismissOutgoing: (key: string) => void;
}

function renderFileTypeIcon(mimeType: string) {
  if (mimeType.startsWith('image/')) return <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />;
  if (mimeType.startsWith('video/')) return <Film className="w-4 h-4 text-rose-400 shrink-0" />;
  if (mimeType.startsWith('audio/')) return <Music className="w-4 h-4 text-sky-400 shrink-0" />;
  return <FileIcon className="w-4 h-4 text-neutral-300 shrink-0" />;
}

export const GlobalP2PShareRoom: React.FC<GlobalP2PShareRoomProps> = ({
  onlineUsers,
  currentUserId,
  selfLanGroupHash,
  networkMode,
  isConnected,
  outgoingTransfers,
  incomingTransfers,
  onSendFiles,
  onAcceptIncoming,
  onDeclineIncoming,
  onCancelOutgoing,
  onDismissIncoming,
  onDismissOutgoing,
}) => {
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [showAllInLanMode, setShowAllInLanMode] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const otherUsers = useMemo(
    () => onlineUsers.filter((u) => u.id !== currentUserId),
    [onlineUsers, currentUserId]
  );

  const displayedRecipients = useMemo(() => {
    if (networkMode === 'lan' && !showAllInLanMode && selfLanGroupHash) {
      return otherUsers.filter((u) => u.lanGroupHash === selfLanGroupHash);
    }
    return otherUsers;
  }, [otherUsers, networkMode, showAllInLanMode, selfLanGroupHash]);

  const activeSelectedRecipients = useMemo(
    () => displayedRecipients.filter((u) => selectedUserIds.includes(u.id)),
    [displayedRecipients, selectedUserIds]
  );

  const toggleRecipient = (id: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllVisible = () => {
    setSelectedUserIds(displayedRecipients.map((u) => u.id));
  };

  const clearSelection = () => {
    setSelectedUserIds([]);
  };

  const addFilesToQueue = (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const incoming = Array.from(files).filter((f) => f.size > 0);
    if (incoming.length === 0) return;
    setQueuedFiles((prev) => [...prev, ...incoming]);
  };

  const handleSend = () => {
    if (!isConnected || queuedFiles.length === 0 || activeSelectedRecipients.length === 0) return;
    onSendFiles(queuedFiles, activeSelectedRecipients);
    setQueuedFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-2 md:p-4">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Recipient Selector + File Picker */}
        <section className="lg:col-span-6 bg-neutral-900 border border-neutral-800 rounded-2xl p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Share2 className="w-4 h-4 text-rose-400" />
                <span>Прямая отправка по P2P</span>
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5">
                Выберите получателей и любые файлы — передача идёт напрямую без загрузки на сервер.
              </p>
            </div>
          </div>

          {/* Step 1: Select Recipients */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-300 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  1. Получатели ({activeSelectedRecipients.length}/{displayedRecipients.length})
                </span>
              </span>

              <div className="flex items-center gap-2">
                {networkMode === 'lan' && (
                  <button
                    type="button"
                    onClick={() => setShowAllInLanMode((prev) => !prev)}
                    className="text-[11px] text-neutral-400 hover:text-white underline cursor-pointer"
                  >
                    {showAllInLanMode ? 'Только моя сеть' : 'Показать всех'}
                  </button>
                )}
                {displayedRecipients.length > 0 && (
                  <button
                    type="button"
                    onClick={
                      activeSelectedRecipients.length === displayedRecipients.length
                        ? clearSelection
                        : selectAllVisible
                    }
                    className="text-[11px] text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                  >
                    {activeSelectedRecipients.length === displayedRecipients.length
                      ? 'Снять выбор'
                      : 'Выбрать всех'}
                  </button>
                )}
              </div>
            </div>

            {displayedRecipients.length === 0 ? (
              <div className="p-4 rounded-xl bg-neutral-950/70 border border-neutral-800 text-center space-y-1">
                <p className="text-xs font-medium text-neutral-300">
                  {networkMode === 'lan' && !showAllInLanMode
                    ? 'В вашей локальной сети пока нет других устройств'
                    : 'Нет других подключённых пользователей'}
                </p>
                <p className="text-[11px] text-neutral-500">
                  Попросите друга открыть приложение на том же сервере или в том же Wi-Fi.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                {displayedRecipients.map((u) => {
                  const selected = selectedUserIds.includes(u.id);
                  const isSameLan = Boolean(selfLanGroupHash && u.lanGroupHash === selfLanGroupHash);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleRecipient(u.id)}
                      className={`w-full min-h-[44px] px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                        selected
                          ? 'bg-rose-500/15 border-rose-500/60 text-white'
                          : 'bg-neutral-950/70 border-neutral-800 text-neutral-300 hover:border-neutral-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{u.nickname}</div>
                        <div className="text-[11px] text-neutral-400 flex items-center gap-1.5">
                          {isSameLan ? (
                            <>
                              <Wifi className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span>Одна Wi-Fi сеть</span>
                            </>
                          ) : (
                            <>
                              <Globe className="w-3 h-3 text-neutral-500 shrink-0" />
                              <span>Через интернет</span>
                            </>
                          )}
                        </div>
                      </div>

                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-rose-600 border-rose-500 text-white'
                            : 'border-neutral-700 bg-neutral-900'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Step 2: Select Files */}
          <div className="space-y-2 pt-2 border-t border-neutral-800">
            <span className="text-xs font-medium text-neutral-300 block">
              2. Файлы, фото или видео
            </span>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={(e) => addFilesToQueue(e.target.files)}
              className="hidden"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingOver(true);
              }}
              onDragLeave={() => setIsDraggingOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingOver(false);
                addFilesToQueue(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`min-h-[88px] rounded-xl border border-dashed p-4 flex flex-col items-center justify-center text-center cursor-pointer transition ${
                isDraggingOver
                  ? 'border-rose-500 bg-rose-500/10'
                  : 'border-neutral-700 hover:border-neutral-500 bg-neutral-950/60'
              }`}
            >
              <Upload className="w-5 h-5 text-rose-400 mb-1.5" />
              <span className="text-xs font-medium text-neutral-200">
                Нажмите или перетащите любые файлы сюда
              </span>
              <span className="text-[11px] text-neutral-500 mt-0.5">
                Фото, видео, архивы, APK и документы любого формата
              </span>
            </div>

            {queuedFiles.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {queuedFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${file.size}-${idx}`}
                    className="px-3 py-2 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {renderFileTypeIcon(file.type)}
                      <div className="min-w-0">
                        <div className="text-xs text-white truncate">{file.name}</div>
                        <div className="text-[11px] font-mono tabular-nums text-neutral-400">
                          {formatBytes(file.size)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setQueuedFiles((prev) => prev.filter((_, fIdx) => fIdx !== idx))
                      }
                      className="p-1.5 rounded-lg hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleSend}
              disabled={!isConnected || queuedFiles.length === 0 || activeSelectedRecipients.length === 0}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>
                Отправить выбранным ({activeSelectedRecipients.length})
              </span>
            </button>
          </div>
        </section>

        {/* Right Column: Incoming & Outgoing Transfers */}
        <section className="lg:col-span-6 space-y-4">
          {/* Incoming Transfers */}
          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white">
              Входящие файлы ({incomingTransfers.length})
            </h3>

            {incomingTransfers.length === 0 ? (
              <p className="text-xs text-neutral-500">
                Когда кто-то отправит вам файл по P2P, запрос появится здесь с кнопкой принятия и сохранения.
              </p>
            ) : (
              <div className="space-y-2.5">
                {incomingTransfers.map((item) => {
                  const pct =
                    item.size > 0
                      ? Math.min(100, Math.round((item.receivedBytes / item.size) * 100))
                      : 0;
                  return (
                    <div
                      key={item.transferId}
                      className="p-3 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {renderFileTypeIcon(item.mimeType)}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {item.fileName}
                            </div>
                            <div className="text-[11px] text-neutral-400 font-mono tabular-nums">
                              От {item.fromNickname} · {formatBytes(item.size)}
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
                            title="Убрать из списка"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {item.status === 'pending' && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onAcceptIncoming(item.transferId)}
                            className="flex-1 min-h-[40px] py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer transition"
                          >
                            Принять
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeclineIncoming(item.transferId)}
                            className="min-h-[40px] py-1.5 px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-xs font-medium cursor-pointer transition"
                          >
                            Отклонить
                          </button>
                        </div>
                      )}

                      {item.status === 'receiving' && (
                        <div className="space-y-1">
                          <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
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
                        <div className="space-y-2 pt-1">
                          {item.mimeType.startsWith('image/') && (
                            <img
                              src={item.blobUrl}
                              alt={item.fileName}
                              className="max-h-44 rounded-lg object-contain bg-black/40"
                            />
                          )}
                          {item.mimeType.startsWith('video/') && (
                            <video
                              src={item.blobUrl}
                              controls
                              playsInline
                              className="max-h-48 w-full rounded-lg bg-black"
                            />
                          )}
                          {item.mimeType.startsWith('audio/') && (
                            <audio src={item.blobUrl} controls className="w-full h-9" />
                          )}
                          <a
                            href={item.blobUrl}
                            download={item.fileName}
                            className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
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
                  );
                })}
              </div>
            )}
          </div>

          {/* Outgoing Transfers */}
          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white">
              Исходящие отправки ({outgoingTransfers.length})
            </h3>

            {outgoingTransfers.length === 0 ? (
              <p className="text-xs text-neutral-500">
                История и прогресс ваших отправок отобразятся здесь.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {outgoingTransfers.map((item) => {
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
                    <div
                      key={item.key}
                      className="p-3 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {item.fileName}
                          </div>
                          <div className="text-[11px] text-neutral-400 truncate font-mono tabular-nums">
                            Кому: {item.targetNickname} · {formatBytes(item.size)}
                          </div>
                        </div>
                        {item.status === 'waiting' || item.status === 'sending' ? (
                          <button
                            type="button"
                            onClick={() => onCancelOutgoing(item.key)}
                            className="px-2 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-[11px] text-neutral-300 cursor-pointer shrink-0"
                          >
                            Отменить
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onDismissOutgoing(item.key)}
                            className="p-1 text-neutral-500 hover:text-white cursor-pointer shrink-0"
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
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
