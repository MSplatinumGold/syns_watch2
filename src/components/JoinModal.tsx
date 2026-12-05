import React, { useState, useEffect, useMemo } from 'react';
import {
  Play,
  Server,
  ChevronDown,
  ChevronUp,
  Globe,
  Wifi,
  Search,
  Loader2,
  RotateCcw,
  Users,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { AppUserPresence, NetworkConnectionMode } from '../types/watchparty.ts';
import {
  type ServerConfigSnapshot,
  parseInviteInput,
  setManualServerUrl,
  setNetworkConnectionMode,
  setLanServerUrl,
  scanLocalNetworkServers,
} from '../utils/serverConfig.ts';
import { ServerConfigPanel } from './ServerConfigPanel.tsx';

interface JoinModalProps {
  initialRoomId?: string;
  initialNickname?: string;
  serverConfig: ServerConfigSnapshot;
  isConnected: boolean;
  isCreatingRoom?: boolean;
  serverWakePhase?: 'idle' | 'checking' | 'waking' | 'online';
  wakeSecondsLeft?: number;
  wakeExtraSeconds?: number;
  currentUserId: string;
  onlineUsers: AppUserPresence[];
  selfLanGroupHash: string;
  onCreateRoom: (nickname: string) => void;
  onJoinRoom: (roomId: string, nickname: string) => void;
  onJoinLanRoom?: (nickname: string) => void;
  onSaveNickname?: (nickname: string) => void;
}

export const JoinModal: React.FC<JoinModalProps> = ({
  initialRoomId,
  initialNickname = '',
  serverConfig,
  isConnected,
  isCreatingRoom = false,
  serverWakePhase = 'idle',
  wakeSecondsLeft = 40,
  wakeExtraSeconds = 0,
  currentUserId,
  onlineUsers,
  selfLanGroupHash,
  onCreateRoom,
  onJoinRoom,
  onJoinLanRoom,
  onSaveNickname,
}) => {
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(
    initialRoomId ? 'join' : 'create'
  );
  const [nickname, setNickname] = useState(initialNickname);
  const [roomId, setRoomId] = useState(initialRoomId || '');
  const [error, setError] = useState('');
  const [showServerPanel, setShowServerPanel] = useState(
    () =>
      serverConfig.networkMode === 'host' &&
      serverConfig.isNativeApp &&
      !serverConfig.activeServerUrl
  );

  // LAN mode state
  const [lanIpInput, setLanIpInput] = useState(serverConfig.lanServerUrl || '');
  const [isScanningLan, setIsScanningLan] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ checked: number; total: number } | null>(null);
  const [discoveredLanServers, setDiscoveredLanServers] = useState<
    Array<{ url: string; latencyMs: number }>
  >([]);
  const [lanNotice, setLanNotice] = useState<{ type: 'ok' | 'info' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (initialRoomId) {
      setRoomId(initialRoomId);
      setActiveTab('join');
    }
  }, [initialRoomId]);

  useEffect(() => {
    if (initialNickname && !nickname) {
      setNickname(initialNickname);
    }
  }, [initialNickname, nickname]);

  useEffect(() => {
    setLanIpInput(serverConfig.lanServerUrl || '');
  }, [serverConfig.lanServerUrl]);

  const lanPeers = useMemo(() => {
    const others = onlineUsers.filter((u) => u.id !== currentUserId);
    if (!selfLanGroupHash) return [];
    return others.filter((u) => u.lanGroupHash === selfLanGroupHash);
  }, [onlineUsers, currentUserId, selfLanGroupHash]);

  const totalOtherOnline = useMemo(
    () => onlineUsers.filter((u) => u.id !== currentUserId).length,
    [onlineUsers, currentUserId]
  );

  const handleSelectNetworkMode = (mode: NetworkConnectionMode) => {
    setError('');
    setLanNotice(null);
    setNetworkConnectionMode(mode);
  };

  const handleApplyLanServer = (e?: React.FormEvent) => {
    e?.preventDefault();
    setLanNotice(null);
    const res = setLanServerUrl(lanIpInput);
    if (!res.ok) {
      setLanNotice({
        type: 'error',
        text: 'Укажите локальный IP или адрес, например 192.168.1.15:3000',
      });
      return;
    }
    setLanNotice({
      type: res.url ? 'ok' : 'info',
      text: res.url
        ? `Подключено к локальному серверу: ${res.url.replace(/^https?:\/\//, '')}`
        : 'Используется общий сигналинг с авто-фильтром устройств вашей Wi-Fi сети.',
    });
  };

  const handleScanWifiServers = async () => {
    setIsScanningLan(true);
    setScanProgress({ checked: 0, total: 1 });
    setLanNotice(null);
    setDiscoveredLanServers([]);
    try {
      const results = await scanLocalNetworkServers((checked, total) => {
        setScanProgress({ checked, total });
      });
      setDiscoveredLanServers(results);
      if (results.length === 0) {
        setLanNotice({
          type: 'info',
          text: 'Локальный сервер в Wi-Fi не найден — устройства всё равно видят друг друга напрямую по Wi-Fi P2P.',
        });
      }
    } catch {
      setLanNotice({
        type: 'error',
        text: 'Не удалось просканировать подсеть Wi-Fi.',
      });
    } finally {
      setIsScanningLan(false);
      setScanProgress(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingRoom) return;
    setError('');

    const cleanNick = nickname.trim().slice(0, 24);
    if (!cleanNick) {
      setError('Пожалуйста, введите ваш никнейм');
      return;
    }

    if (serverConfig.isNativeApp && !serverConfig.activeServerUrl) {
      setError('Сначала укажите адрес Render-сервера или локального хоста');
      if (serverConfig.networkMode === 'host') setShowServerPanel(true);
      return;
    }

    onSaveNickname?.(cleanNick);

    if (serverConfig.networkMode === 'lan') {
      onJoinLanRoom?.(cleanNick);
      return;
    }

    if (activeTab === 'create') {
      onCreateRoom(cleanNick);
    } else {
      const parsed = parseInviteInput(roomId);
      if (parsed.serverUrl) {
        setManualServerUrl(parsed.serverUrl);
      }
      if (!parsed.roomId) {
        setError('Введите код из 4 цифр или вставьте ссылку-приглашение');
        return;
      }
      onJoinRoom(parsed.roomId, cleanNick);
    }
  };

  return (
    <div className="flex-1 min-h-0 w-full overflow-y-auto pt-4 md:pt-6 pb-[calc(1rem+var(--safe-bottom))] pl-[calc(1rem+var(--safe-left))] pr-[calc(1rem+var(--safe-right))] flex flex-col items-center">
      <div className="my-auto w-full max-w-md flex flex-col items-center">
        <div className="relative w-full bg-neutral-900 border border-neutral-800 rounded-3xl p-5 sm:p-6 md:p-7 shadow-2xl overflow-hidden">
          {/* Glow ambient background */}
          <div className="absolute -top-24 -left-24 w-48 h-48 bg-rose-600/20 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />

          {/* Connection Mode Switcher: Host (Internet) vs Local Network (Wi-Fi) */}
          <div className="relative mb-4">
            <div className="flex p-1 bg-neutral-950 rounded-xl border border-neutral-800">
              <button
                type="button"
                onClick={() => handleSelectNetworkMode('host')}
                className={`flex-1 min-h-[40px] py-1.5 px-2 text-xs font-semibold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  serverConfig.networkMode === 'host'
                    ? 'bg-neutral-800 text-white shadow'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                <Globe
                  className={`w-3.5 h-3.5 shrink-0 ${
                    serverConfig.networkMode === 'host' ? 'text-rose-400' : ''
                  }`}
                />
                <span>Через хост</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectNetworkMode('lan')}
                className={`flex-1 min-h-[40px] py-1.5 px-2 text-xs font-semibold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  serverConfig.networkMode === 'lan'
                    ? 'bg-neutral-800 text-white shadow'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                <Wifi
                  className={`w-3.5 h-3.5 shrink-0 ${
                    serverConfig.networkMode === 'lan' ? 'text-emerald-400' : ''
                  }`}
                />
                <span>В локальной сети</span>
              </button>
            </div>
          </div>

          {/* LAN Mode Radar & Local Server Discovery */}
          {serverConfig.networkMode === 'lan' && (
            <div className="relative mb-4 p-3 rounded-2xl bg-neutral-950/85 border border-emerald-500/25 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <Wifi className="w-3.5 h-3.5 shrink-0" />
                  <span>Поиск в локальной сети</span>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-neutral-400">
                  {isConnected
                    ? `В Wi-Fi: ${lanPeers.length} · Всего: ${totalOtherOnline}`
                    : 'Ожидание подключения'}
                </span>
              </div>

              {!isConnected && !initialNickname ? (
                <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-400">
                  <span>Введите никнейм ниже, чтобы увидеть устройства рядом.</span>
                  {nickname.trim() && onSaveNickname && (
                    <button
                      type="button"
                      onClick={() => onSaveNickname(nickname.trim().slice(0, 24))}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 font-semibold whitespace-nowrap cursor-pointer"
                    >
                      Найти
                    </button>
                  )}
                </div>
              ) : lanPeers.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-neutral-400">
                    Обнаружены устройства в вашей Wi-Fi сети:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {lanPeers.map((peer) => (
                      <span
                        key={peer.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 font-medium"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        <span className="truncate max-w-[120px]">{peer.nickname}</span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-neutral-400 leading-snug flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>
                    Пока рядом никого не видно. Откройте приложение на другом устройстве в том же Wi-Fi.
                  </span>
                </div>
              )}

              {/* Direct LAN Server / Scanner */}
              <div className="pt-2 border-t border-neutral-800/80 space-y-2">
                <form onSubmit={handleApplyLanServer} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={lanIpInput}
                    onChange={(e) => setLanIpInput(e.target.value)}
                    placeholder="Локальный сервер IP (192.168.1.x:3000)"
                    className="flex-1 min-w-0 min-h-[38px] bg-neutral-900 border border-neutral-800 focus:border-emerald-500 rounded-xl px-2.5 py-1.5 text-[11px] font-mono text-white placeholder-neutral-500 outline-none"
                  />
                  <button
                    type="submit"
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[11px] font-semibold text-white transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    IP
                  </button>
                </form>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleScanWifiServers}
                    disabled={isScanningLan}
                    className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-60 border border-neutral-800 text-[11px] font-medium text-neutral-200 flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    {isScanningLan ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                        <span>
                          Поиск в Wi-Fi
                          {scanProgress ? ` (${scanProgress.checked}/${scanProgress.total})` : '...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Search className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Найти сервер в Wi-Fi</span>
                      </>
                    )}
                  </button>

                  {serverConfig.lanServerUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setLanServerUrl('');
                        setLanIpInput('');
                        setLanNotice({
                          type: 'info',
                          text: 'Сброшено на облачный сигналинг с фильтром Wi-Fi.',
                        });
                      }}
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-[11px] text-neutral-300 hover:text-white flex items-center gap-1 transition cursor-pointer"
                      title="Сбросить на облачный сигналинг"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {discoveredLanServers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {discoveredLanServers.map((srv) => (
                      <button
                        key={srv.url}
                        type="button"
                        onClick={() => {
                          setLanIpInput(srv.url);
                          setLanServerUrl(srv.url);
                          setLanNotice({
                            type: 'ok',
                            text: `Выбран локальный сервер ${srv.url.replace(/^https?:\/\//, '')}`,
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-mono text-emerald-200 cursor-pointer"
                      >
                        {srv.url.replace(/^https?:\/\//, '')} · {srv.latencyMs}мс
                      </button>
                    ))}
                  </div>
                )}

                {lanNotice && (
                  <div
                    className={`p-2 rounded-xl border text-[11px] flex items-start gap-1.5 ${
                      lanNotice.type === 'ok'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : lanNotice.type === 'error'
                        ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-300'
                    }`}
                  >
                    {lanNotice.type === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    )}
                    <span className="leading-snug">{lanNotice.text}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Create / Join Room Tabs Switch (Host mode uses 4-digit code; LAN mode has no code) */}
          {serverConfig.networkMode === 'host' && (
            <div className="relative flex p-1 bg-neutral-950 rounded-xl mb-5 border border-neutral-800">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('create');
                  setError('');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                  activeTab === 'create'
                    ? 'bg-neutral-800 text-white shadow'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                Создать комнату
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('join');
                  setError('');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                  activeTab === 'join'
                    ? 'bg-neutral-800 text-white shadow'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                Войти по коду
              </button>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="relative space-y-4">
            {serverConfig.networkMode === 'host' && activeTab === 'join' && (
              <div>
                <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                  Код из 4 цифр или ссылка-приглашение
                </label>
                <input
                  type="text"
                  placeholder="например: 4829 или ссылка"
                  value={roomId}
                  onChange={(e) => {
                    const val = e.target.value;
                    const parsed = parseInviteInput(val);
                    if (parsed.serverUrl) {
                      setManualServerUrl(parsed.serverUrl);
                      setRoomId(parsed.roomId);
                    } else {
                      setRoomId(val);
                    }
                  }}
                  className="w-full min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 font-mono outline-none transition"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-neutral-400 mb-1.5">
                Ваш никнейм
              </label>
              <input
                type="text"
                placeholder="Введите имя (например: Alex)"
                value={nickname}
                maxLength={24}
                onChange={(e) => setNickname(e.target.value)}
                className="w-full min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition"
              />
            </div>

            {error && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 px-3 py-2 rounded-xl">
                {error}
              </p>
            )}

            {!isConnected && serverWakePhase === 'waking' && (
              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 text-amber-200">
                    <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                    <span className="font-medium leading-snug">
                      {wakeSecondsLeft > 0
                        ? 'Сервер спит и запускается… примерный отсчёт'
                        : 'Почти готово, ждём ответ сервера…'}
                    </span>
                  </div>
                  <span className="font-mono font-bold tabular-nums text-amber-300 shrink-0">
                    {wakeSecondsLeft > 0 ? `~${wakeSecondsLeft}с` : `+${wakeExtraSeconds}с`}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-neutral-950 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500 to-rose-500 transition-[width] duration-700"
                    style={{
                      width: `${Math.min(100, Math.max(4, ((40 - wakeSecondsLeft) / 40) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isCreatingRoom}
              className="w-full min-h-[44px] py-3 bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 disabled:opacity-75 disabled:cursor-wait text-white font-semibold text-sm rounded-xl shadow-lg shadow-rose-600/30 transition transform active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2"
            >
              {isCreatingRoom ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {serverWakePhase === 'waking'
                      ? wakeSecondsLeft > 0
                        ? `Пробуждаем сервер… ~${wakeSecondsLeft}с`
                        : `Ждём ответ сервера (+${wakeExtraSeconds}с)…`
                      : 'Создаём комнату…'}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white" />
                  <span>
                    {serverConfig.networkMode === 'lan'
                      ? 'Смотреть в локальной сети (без кода)'
                      : activeTab === 'create'
                      ? 'Создать комнату (4 цифры)'
                      : 'Присоединиться к просмотру'}
                  </span>
                </>
              )}
            </button>
          </form>

          {/* Host Server & Beacon Configuration Drawer (in Host mode) */}
          {serverConfig.networkMode === 'host' && (
            <div className="relative mt-4 pt-3 border-t border-neutral-800/80">
              <button
                type="button"
                onClick={() => setShowServerPanel((prev) => !prev)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-neutral-950/75 hover:bg-neutral-800/80 border border-neutral-800 flex items-center justify-between gap-2 text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Server className="w-4 h-4 text-rose-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-neutral-200 leading-tight">
                      Хост-сервер (Render) и маяк
                    </div>
                    <div className="text-[11px] font-mono text-neutral-400 truncate mt-0.5">
                      {serverConfig.activeServerUrl
                        ? serverConfig.activeServerUrl.replace(/^https?:\/\//, '')
                        : serverConfig.isNativeApp
                        ? 'Не настроен (нажмите для выбора)'
                        : 'Текущий сайт'}
                    </div>
                  </div>
                </div>
                {showServerPanel ? (
                  <ChevronUp className="w-4 h-4 text-neutral-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0" />
                )}
              </button>

              {showServerPanel && (
                <div className="mt-3 p-3 rounded-2xl bg-neutral-950/70 border border-neutral-800">
                  <ServerConfigPanel serverConfig={serverConfig} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
