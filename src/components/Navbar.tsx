import React, { useState, useEffect, useRef } from 'react';
import {
  Copy,
  Check,
  Users,
  LogOut,
  Radio,
  Settings,
  X,
  Trash2,
  Mic,
  MessageSquare,
  Volume2,
  Headphones,
  Square,
  Sparkles,
  Tag,
  Palette,
  Sun,
  BookOpen,
  ChevronRight,
  Activity,
  Pencil,
  Bell,
  Server,
  ChevronDown,
  Film,
  ListVideo,
  Wifi,
  QrCode,
  Smile,
  Layers,
  Images,
  Box,
} from 'lucide-react';
import { copyToClipboard } from '../utils/format.ts';
import { APP_VERSION, CHANGELOG } from '../utils/changelog.ts';
import {
  UI_THEMES,
  NEWYEAR_BUBBLE_STYLES,
  type UiThemeId,
  type NewYearBubbleStyle,
} from '../utils/themes.ts';
import type { MechanicsTabId } from '../utils/mechanics.ts';
import type { AppRoomTab, VoiceMode } from '../types/watchparty.ts';
import {
  buildRoomInviteUrl,
  isDesktopQrSupported,
  type InviteTargetKind,
  type ServerConfigSnapshot,
} from '../utils/serverConfig.ts';
import { ServerConfigPanel } from './ServerConfigPanel.tsx';

interface NavbarProps {
  roomId: string | null;
  activeAppTab: AppRoomTab;
  onSelectAppTab: (tab: AppRoomTab) => void;
  globalChatUnread?: number;
  pendingP2PIncomingCount?: number;
  globalOnlineCount?: number;
  ytRoomCode?: string | null;
  ytRoomUserCount?: number;
  onLeaveYtRoom?: () => void;
  onOpenQrInvite?: (kind: InviteTargetKind, code: string) => void;
  isHost: boolean;
  nickname: string;
  userCount: number;
  isConnected: boolean;
  voiceMode?: VoiceMode;
  isMicOn?: boolean;
  isSelfSpeaking?: boolean;
  voiceVolumePercent?: number;
  voicePriorityRatio?: number; // 0 = 100:0 (Video:Voice), 50 = 50:50, 67 = default (33:67), 100 = 0:100
  selfDuckPercent?: number; // 0..100, default 30 (video drops to 30% when speaking)
  isMicTestActive?: boolean;
  subscribeMicLevel?: (cb: (level: number) => void) => () => void;
  isPeerSimActive?: boolean;
  voiceError?: string | null;
  onToggleMicTest?: () => void;
  onTogglePeerSim?: () => void;
  onSwitchVoiceMode?: (mode: VoiceMode) => void;
  onChangeVoiceVolume?: (val: number) => void;
  onChangeVoicePriority?: (val: number) => void;
  onChangeSelfDuckPercent?: (val: number) => void;
  onChangeNickname: (newNickname: string) => void;
  onLeaveRoom: () => void;
  onCloseRoom: () => void;
  uiTheme?: UiThemeId;
  onChangeUiTheme?: (theme: UiThemeId) => void;
  newYearBubbleStyle?: NewYearBubbleStyle;
  onChangeNewYearBubbleStyle?: (style: NewYearBubbleStyle) => void;
  uploadConcurrency?: 1 | 2 | 4;
  onChangeUploadConcurrency?: (streams: 1 | 2 | 4) => void;
  ambilightEnabled?: boolean;
  onToggleAmbilight?: (enabled: boolean) => void;
  videoDrawEnabled?: boolean;
  onToggleVideoDraw?: (enabled: boolean) => void;
  videoDrawColor?: string;
  onChangeVideoDrawColor?: (color: string) => void;
  showQuickEmojis?: boolean;
  onToggleShowQuickEmojis?: (enabled: boolean) => void;
  showVideoTabsInNavbar?: boolean;
  activeVideoTab?: 'chat' | 'playlist' | 'participants' | 'cinema3d';
  onSelectVideoTab?: (tab: 'chat' | 'playlist' | 'participants' | 'cinema3d') => void;
  hasActive3DRoom?: boolean;
  unreadVideoChatCount?: number;
  activeBetaTab?: 'chat' | 'playlist' | 'users';
  onSelectBetaTab?: (tab: 'chat' | 'playlist' | 'users') => void;
  ytPlaylistCount?: number;
  unreadBetaChatCount?: number;
  chatSoundEnabled?: boolean;
  onToggleChatSound?: (enabled: boolean) => void;
  serverConfig?: ServerConfigSnapshot;
  onServerSwitched?: (newUrl: string) => void;
  onOpenMechanics?: (tab?: MechanicsTabId) => void;
  onOpenServerTraffic?: () => void;
  inlineMediaTrayEnabled?: boolean;
  onToggleInlineMediaTray?: (enabled: boolean) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  roomId,
  activeAppTab,
  onSelectAppTab,
  globalChatUnread = 0,
  pendingP2PIncomingCount = 0,
  globalOnlineCount = 0,
  ytRoomCode = null,
  ytRoomUserCount = 0,
  onLeaveYtRoom,
  onOpenQrInvite,
  isHost,
  nickname,
  userCount,
  isConnected,
  voiceMode = 'text',
  isMicOn = false,
  isSelfSpeaking = false,
  voiceVolumePercent = 100,
  voicePriorityRatio = 67,
  selfDuckPercent = 30,
  isMicTestActive = false,
  subscribeMicLevel,
  isPeerSimActive = false,
  voiceError = null,
  onToggleMicTest,
  onTogglePeerSim,
  onSwitchVoiceMode,
  onChangeVoiceVolume,
  onChangeVoicePriority,
  onChangeSelfDuckPercent,
  onChangeNickname,
  onLeaveRoom,
  onCloseRoom,
  uiTheme = 'default',
  onChangeUiTheme,
  newYearBubbleStyle = 'snowcap',
  onChangeNewYearBubbleStyle,
  uploadConcurrency = 4,
  onChangeUploadConcurrency,
  ambilightEnabled = true,
  onToggleAmbilight,
  videoDrawEnabled = false,
  onToggleVideoDraw,
  videoDrawColor = '#f43f5e',
  onChangeVideoDrawColor,
  showQuickEmojis = false,
  onToggleShowQuickEmojis,
  showVideoTabsInNavbar = false,
  activeVideoTab = 'chat',
  onSelectVideoTab,
  hasActive3DRoom = false,
  unreadVideoChatCount = 0,
  activeBetaTab = 'chat',
  onSelectBetaTab,
  ytPlaylistCount = 0,
  unreadBetaChatCount = 0,
  chatSoundEnabled = true,
  onToggleChatSound,
  serverConfig,
  onServerSwitched,
  onOpenMechanics,
  onOpenServerTraffic,
  inlineMediaTrayEnabled = false,
  onToggleInlineMediaTray,
}) => {
  const [copied, setCopied] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'updates'>('general');
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [showServerSection, setShowServerSection] = useState(false);
  const [showThemeSection, setShowThemeSection] = useState(false);
  const [showBrushColorSection, setShowBrushColorSection] = useState(false);
  const [showStreamsSection, setShowStreamsSection] = useState(false);
  const [nickInput, setNickInput] = useState(nickname);
  const [nickSaved, setNickSaved] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const micLevelBarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isMicTestActive || !subscribeMicLevel) {
      if (micLevelBarRef.current) micLevelBarRef.current.style.width = '0%';
      return;
    }
    return subscribeMicLevel((level) => {
      if (micLevelBarRef.current) {
        micLevelBarRef.current.style.width = `${level}%`;
      }
    });
  }, [isMicTestActive, subscribeMicLevel]);

  useEffect(() => {
    setNickInput(nickname);
  }, [nickname]);

  useEffect(() => {
    if (!showSettings) {
      setShowCloseConfirm(false);
      return;
    }
    const handleClickOutside = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setShowSettings(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showSettings]);

  const handleCopyLink = async () => {
    if (activeAppTab === 'beta' && ytRoomCode) {
      const ok = await copyToClipboard(ytRoomCode);
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
      return;
    }
    if (!roomId) return;
    const inviteUrl = buildRoomInviteUrl(roomId);
    const ok = await copyToClipboard(inviteUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleSaveNickname = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = nickInput.trim().slice(0, 24);
    if (!clean) return;
    if (clean !== nickname) {
      onChangeNickname(clean);
    }
    setNickSaved(true);
    setTimeout(() => setNickSaved(false), 1800);
  };

  const handleConfirmClose = () => {
    setShowCloseConfirm(false);
    setShowSettings(false);
    onCloseRoom();
  };

  const videoPriorityPart = 100 - voicePriorityRatio;
  const voicePriorityPart = voicePriorityRatio;

  const combinedMessengerBadge = globalChatUnread + pendingP2PIncomingCount;
  const canShowDesktopQr = isDesktopQrSupported();
  const isWatchingActiveRoom =
    (activeAppTab === 'video' && Boolean(roomId)) ||
    (activeAppTab === 'beta' && Boolean(ytRoomCode));

  const appTabsNav = (
    <nav
      aria-label="Основные разделы"
      className="flex items-center gap-0.5 p-0.5 bg-neutral-900 border border-neutral-800 rounded-xl max-w-full"
    >
      <button
        type="button"
        onClick={() => onSelectAppTab('video')}
        title="Просмотр видео"
        aria-label="Просмотр видео"
        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-center shrink-0 ${
          activeAppTab === 'video'
            ? 'bg-neutral-800 text-white shadow'
            : 'text-neutral-400 hover:text-white'
        }`}
      >
        <Film className={`w-4 h-4 shrink-0 ${activeAppTab === 'video' ? 'text-rose-400' : ''}`} />
      </button>

      <button
        type="button"
        onClick={() => onSelectAppTab('chat')}
        title="Чат и медиа"
        aria-label="Чат и медиа"
        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1 shrink-0 ${
          activeAppTab === 'chat'
            ? 'bg-neutral-800 text-white shadow'
            : 'text-neutral-400 hover:text-white'
        }`}
      >
        <MessageSquare className={`w-4 h-4 shrink-0 ${activeAppTab === 'chat' ? 'text-rose-400' : ''}`} />
        {combinedMessengerBadge > 0 && activeAppTab !== 'chat' && (
          <span className="px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold tabular-nums">
            {combinedMessengerBadge > 99 ? '99+' : combinedMessengerBadge}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onSelectAppTab('beta')}
        title="Бета режим — YouTube"
        aria-label="Бета режим"
        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 shrink-0 ${
          activeAppTab === 'beta'
            ? 'bg-neutral-800 text-white shadow'
            : 'text-neutral-400 hover:text-white'
        }`}
      >
        <Sparkles className={`w-4 h-4 shrink-0 ${activeAppTab === 'beta' ? 'text-amber-400' : ''}`} />
        <span className="px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/15 text-[9px] font-bold tracking-wider text-amber-300 leading-none">
          BETA
        </span>
      </button>
    </nav>
  );

  return (
    <header className="pt-[var(--safe-top)] pl-[max(0.625rem,var(--safe-left))] pr-[max(0.625rem,var(--safe-right))] md:pl-[max(1rem,var(--safe-left))] md:pr-[max(1rem,var(--safe-right))] border-b border-neutral-800 bg-neutral-950/95 flex flex-col shrink-0 z-[60] relative">
      <div className="h-12 md:h-14 flex items-center justify-between gap-2">
        {/* Left: Room Code pill when inside an active room (replaces collapsed red dot), otherwise brand badge */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          {isWatchingActiveRoom ? (
            <>
              {activeAppTab === 'beta' && ytRoomCode ? (
                <div className="flex items-center bg-neutral-900 border border-neutral-800 rounded-full pl-2.5 pr-1 py-0.5 md:py-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-mono text-neutral-300">
                    <Radio className={`w-3 h-3 shrink-0 ${isConnected ? 'text-rose-500 animate-pulse' : 'text-neutral-500'}`} />
                    <strong className="text-white tracking-wider uppercase text-[11px] md:text-xs tabular-nums">{ytRoomCode}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="ml-1 p-1 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white transition cursor-pointer"
                    title="Скопировать код комнаты"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                  {canShowDesktopQr && onOpenQrInvite && (
                    <button
                      type="button"
                      onClick={() => onOpenQrInvite('beta', ytRoomCode)}
                      className="hidden md:inline-flex p-1 rounded-full hover:bg-neutral-800 text-neutral-300 hover:text-white transition cursor-pointer"
                      title="Показать QR-код для входа с телефона"
                    >
                      <QrCode className="w-3.5 h-3.5 text-rose-400" />
                    </button>
                  )}
                </div>
              ) : roomId?.startsWith('lan-') ? (
                <div
                  className="flex items-center gap-1.5 bg-neutral-900 border border-emerald-500/30 rounded-full px-2.5 md:px-3 py-1 text-[11px] md:text-xs font-medium text-emerald-200 min-w-0"
                  title="Локальная сеть без кода"
                >
                  <Wifi className={`w-3 h-3 md:w-3.5 md:h-3.5 shrink-0 ${isConnected ? 'text-emerald-400' : 'text-neutral-500'}`} />
                  <span className="sm:hidden truncate">Wi-Fi</span>
                  <span className="hidden sm:inline truncate">Локальная сеть</span>
                </div>
              ) : roomId ? (
                <div className="flex items-center bg-neutral-900 border border-neutral-800 rounded-full pl-2.5 pr-1 py-0.5 md:py-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-mono text-neutral-300">
                    <Radio className={`w-3 h-3 shrink-0 ${isConnected ? 'text-rose-500 animate-pulse' : 'text-neutral-500'}`} />
                    <strong className="text-white tracking-wider uppercase text-[11px] md:text-xs">{roomId}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="ml-1 p-1 rounded-full hover:bg-neutral-800 text-neutral-400 hover:text-white transition cursor-pointer"
                    title="Скопировать ссылку на комнату"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                  {canShowDesktopQr && onOpenQrInvite && (
                    <button
                      type="button"
                      onClick={() => onOpenQrInvite('video', roomId)}
                      className="hidden md:inline-flex p-1 rounded-full hover:bg-neutral-800 text-neutral-300 hover:text-white transition cursor-pointer"
                      title="Показать QR-код для входа с телефона"
                    >
                      <QrCode className="w-3.5 h-3.5 text-rose-400" />
                    </button>
                  )}
                </div>
              ) : null}

              {roomId && activeAppTab === 'video' && onSwitchVoiceMode && (
                <button
                  type="button"
                  onClick={() => onSwitchVoiceMode(voiceMode === 'text' ? 'voice' : 'text')}
                  className={`hidden sm:flex px-2.5 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer items-center gap-1.5 ${
                    voiceMode === 'voice'
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                      : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-neutral-200 hover:text-white'
                  }`}
                  title={
                    voiceMode === 'text'
                      ? 'Переключиться в голосовой чат'
                      : 'Вернуться в текстовый чат (микрофон выключится)'
                  }
                >
                  {voiceMode === 'text' ? (
                    <>
                      <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="hidden lg:inline">Голосовой чат</span>
                    </>
                  ) : (
                    <>
                      <MessageSquare className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span className="hidden lg:inline">Текстовый чат</span>
                      {isMicOn && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isSelfSpeaking ? 'bg-emerald-400 animate-ping' : 'bg-emerald-400'
                          }`}
                        />
                      )}
                    </>
                  )}
                </button>
              )}
            </>
          ) : (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-neutral-900/70 border border-neutral-800/80 text-xs font-semibold text-neutral-200 whitespace-nowrap">
              <span className={`w-2 h-2 rounded-full shrink-0 ${isConnected ? 'bg-rose-500' : 'bg-neutral-500'}`} />
              <span>SyncWatch</span>
            </div>
          )}
        </div>

        {/* Center: Top App Tabs on desktop lobby OR icon-only Video Room Tabs on mobile */}
        {!isWatchingActiveRoom ? (
          <div className="hidden md:flex items-center justify-center min-w-0">
            {appTabsNav}
          </div>
        ) : activeAppTab === 'video' && roomId && showVideoTabsInNavbar && onSelectVideoTab ? (
          <nav
            aria-label="Разделы комнаты"
            className="flex items-center gap-0.5 p-0.5 bg-neutral-900 border border-neutral-800 rounded-xl shrink-0"
          >
            <button
              type="button"
              onClick={() => onSelectVideoTab('chat')}
              title="Чат"
              aria-label="Чат"
              className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer ${
                activeVideoTab === 'chat'
                  ? 'bg-neutral-800 text-white shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              {unreadVideoChatCount > 0 && activeVideoTab !== 'chat' && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectVideoTab('playlist')}
              title="Плейлист"
              aria-label="Плейлист"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer ${
                activeVideoTab === 'playlist'
                  ? 'bg-neutral-800 text-white shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Film className="w-4 h-4 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onSelectVideoTab('participants')}
              title="Люди"
              aria-label="Люди"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer ${
                activeVideoTab === 'participants'
                  ? 'bg-neutral-800 text-white shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onSelectVideoTab('cinema3d')}
              title={hasActive3DRoom ? '3D-комната активна' : '3D-комнаты'}
              aria-label="3D-комнаты"
              className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer ${
                activeVideoTab === 'cinema3d'
                  ? 'bg-fuchsia-600 text-white shadow'
                  : 'text-fuchsia-300 hover:text-white'
              }`}
            >
              <Box className="w-4 h-4 shrink-0" />
              {hasActive3DRoom && activeVideoTab !== 'cinema3d' && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>
          </nav>
        ) : activeAppTab === 'beta' && ytRoomCode && onSelectBetaTab ? (
          <nav
            aria-label="Разделы комнаты YouTube и Rutube"
            className="flex items-center gap-0.5 p-0.5 bg-neutral-900 border border-neutral-800 rounded-xl shrink-0"
          >
            <button
              type="button"
              onClick={() => onSelectBetaTab('chat')}
              title="Чат"
              aria-label="Чат"
              className={`relative h-8 min-w-[32px] px-2 sm:px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeBetaTab === 'chat'
                  ? 'bg-neutral-800 text-white shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Чат</span>
              {unreadBetaChatCount > 0 && activeBetaTab !== 'chat' && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectBetaTab('playlist')}
              title="Очередь"
              aria-label="Очередь"
              className={`h-8 min-w-[32px] px-2 sm:px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeBetaTab === 'playlist'
                  ? 'bg-neutral-800 text-white shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <ListVideo className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Очередь</span>
              {ytPlaylistCount > 0 && (
                <span className="hidden sm:inline px-1.5 rounded-full bg-neutral-700 text-[10px] text-neutral-200 tabular-nums">
                  {ytPlaylistCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectBetaTab('users')}
              title="Люди"
              aria-label="Люди"
              className={`h-8 min-w-[32px] px-2 sm:px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeBetaTab === 'users'
                  ? 'bg-neutral-800 text-white shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Люди</span>
              {ytRoomUserCount > 0 && (
                <span className="hidden sm:inline px-1.5 rounded-full bg-neutral-700 text-[10px] text-neutral-200 tabular-nums">
                  {ytRoomUserCount}
                </span>
              )}
            </button>
          </nav>
        ) : null}

        {/* Right: Pencil Draw Toggle (icon-only: white off, green on), Online Count, Settings Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {activeAppTab === 'video' && roomId && onToggleVideoDraw && (
            <button
              type="button"
              onClick={() => onToggleVideoDraw(!videoDrawEnabled)}
              aria-pressed={videoDrawEnabled}
              aria-label={videoDrawEnabled ? 'Выключить рисование на видео' : 'Включить рисование на видео'}
              title={videoDrawEnabled ? 'Рисование включено (нажмите, чтобы выключить)' : 'Включить рисование на видео'}
              className={`w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer shrink-0 ${
                videoDrawEnabled
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/50 text-emerald-400'
                  : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-white'
              }`}
            >
              <Pencil className="w-4 h-4 shrink-0" />
            </button>
          )}

          <div
            className="hidden lg:flex items-center gap-1.5 px-2 py-1 rounded-full bg-neutral-900 border border-neutral-800 text-xs text-neutral-400"
            title={roomId ? 'Участников в видеокомнате' : 'Пользователей онлайн в приложении'}
          >
            <Users className="w-3.5 h-3.5 text-emerald-400" />
            <span className="font-mono tabular-nums text-white text-[11px]">
              {roomId && activeAppTab === 'video'
                ? userCount
                : activeAppTab === 'beta' && ytRoomUserCount > 0
                ? ytRoomUserCount
                : globalOnlineCount || userCount}
            </span>
          </div>

        <div className="relative" ref={settingsRef}>
          <button
            onClick={() => {
              setNickInput(nickname);
              setShowSettings((prev) => !prev);
            }}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer flex items-center gap-1.5 ${
              showSettings
                ? 'bg-neutral-800 border-neutral-600 text-white'
                : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800 text-neutral-300 hover:text-white'
            }`}
            title="Настройки"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Настройки</span>
          </button>

          {showSettings && (
            <div className="settings-menu-surface absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-1.5rem)] max-h-[82vh] overflow-y-auto p-3.5 bg-neutral-900/90 border border-neutral-700/80 rounded-2xl shadow-2xl z-[70] text-left space-y-3.5">
              <div className="flex items-center justify-between pb-2 border-b border-neutral-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Settings className="w-3.5 h-3.5 text-rose-400" />
                  <span>Настройки</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400 border border-neutral-700/60">
                    {APP_VERSION}
                  </span>
                </div>
                <button
                  onClick={() => setShowSettings(false)}
                  className="p-1 rounded-lg hover:bg-neutral-800 text-neutral-400 hover:text-white transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Settings Tabs: General / Updates */}
              <div className="flex p-1 bg-neutral-950 rounded-xl border border-neutral-800">
                <button
                  type="button"
                  onClick={() => setSettingsTab('general')}
                  className={`flex-1 py-1.5 text-[11px] font-semibold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    settingsTab === 'general'
                      ? 'bg-neutral-800 text-white shadow'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Settings className="w-3 h-3" />
                  <span>Основные</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab('updates')}
                  className={`flex-1 py-1.5 text-[11px] font-semibold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    settingsTab === 'updates'
                      ? 'bg-neutral-800 text-white shadow'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3 h-3 text-amber-400" />
                  <span>Обновления</span>
                </button>
              </div>

              {settingsTab === 'general' ? (
                <>
              {/* In-Lobby Nickname Change */}
              <form onSubmit={handleSaveNickname} className="space-y-1.5">
                <label className="block text-[11px] font-medium text-neutral-400">
                  Сменить никнейм в лобби
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    maxLength={24}
                    value={nickInput}
                    onChange={(e) => setNickInput(e.target.value)}
                    placeholder="Ваш ник..."
                    className="flex-1 min-w-0 bg-neutral-950 border border-neutral-700 focus:border-rose-500 text-white text-xs rounded-lg px-2.5 py-1.5 outline-none transition"
                  />
                  <button
                    type="submit"
                    disabled={!nickInput.trim()}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold transition cursor-pointer shrink-0 flex items-center gap-1"
                  >
                    {nickSaved ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Ок</span>
                      </>
                    ) : (
                      <span>Сохранить</span>
                    )}
                  </button>
                </div>
              </form>

              {/* Interface Theme Selector behind Context Button */}
              {onChangeUiTheme && (() => {
                const activeThemeMeta = UI_THEMES.find((t) => t.id === uiTheme) || UI_THEMES[0];
                return (
                  <div className="pt-2.5 border-t border-neutral-800 space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowThemeSection((prev) => !prev)}
                      className="w-full px-3 py-2 rounded-xl bg-neutral-950/90 hover:bg-neutral-800 border border-neutral-800 transition cursor-pointer flex items-center justify-between gap-2 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Palette className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        <span className="text-xs font-semibold text-white truncate">
                          Стиль интерфейса
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${activeThemeMeta.swatches[1]} 0%, ${activeThemeMeta.swatches[2]} 100%)`,
                          }}
                        />
                        <span className="text-[10px] text-neutral-400">
                          {activeThemeMeta.name} ({UI_THEMES.length})
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-neutral-400 transition-transform ${
                            showThemeSection ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </button>

                    {showThemeSection && (
                      <div className="space-y-2">
                        <div className="max-h-64 overflow-y-auto grid grid-cols-2 gap-1.5 p-2 rounded-xl bg-neutral-950/80 border border-neutral-800">
                          {UI_THEMES.map((theme) => {
                            const isActive = uiTheme === theme.id;
                            return (
                              <button
                                key={theme.id}
                                type="button"
                                onClick={() => onChangeUiTheme(theme.id)}
                                title={theme.description}
                                className={`px-2 py-2 rounded-xl border text-left transition cursor-pointer flex items-center gap-1.5 min-w-0 ${
                                  isActive
                                    ? 'bg-neutral-800 border-rose-500/70 text-white shadow-sm'
                                    : 'bg-neutral-950/70 border-neutral-800 text-neutral-300 hover:bg-neutral-800/70 hover:border-neutral-700'
                                }`}
                              >
                                <span
                                  className="w-4 h-4 rounded-full shrink-0 border border-white/25 overflow-hidden"
                                  style={{
                                    background: `linear-gradient(135deg, ${theme.swatches[0]} 0%, ${theme.swatches[1]} 55%, ${theme.swatches[2]} 100%)`,
                                  }}
                                />
                                <span className="text-[11px] font-medium truncate flex-1">
                                  {theme.name}
                                </span>
                                {theme.isAnimated && !isActive && (
                                  <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                                )}
                                {isActive && <Check className="w-3 h-3 text-rose-400 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>

                        {uiTheme === 'newyear' && onChangeNewYearBubbleStyle && (
                          <div className="p-2 rounded-xl bg-neutral-950/80 border border-amber-500/30 space-y-1.5">
                            <div className="text-[10px] font-semibold text-amber-300/90 uppercase tracking-wide px-0.5">
                              Новогодний стиль сообщений
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              {NEWYEAR_BUBBLE_STYLES.map((st) => {
                                const selected = newYearBubbleStyle === st.id;
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    onClick={() => onChangeNewYearBubbleStyle(st.id)}
                                    title={st.description}
                                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium transition cursor-pointer flex items-center justify-center gap-1.5 ${
                                      selected
                                        ? 'bg-rose-600/25 border-amber-400/70 text-white'
                                        : 'bg-neutral-900/70 border-neutral-800 text-neutral-300 hover:border-neutral-700'
                                    }`}
                                  >
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/30"
                                      style={{
                                        background:
                                          st.id === 'snowcap'
                                            ? 'linear-gradient(180deg, #ffffff 0%, #bae6fd 100%)'
                                            : 'linear-gradient(90deg, #facc15 0%, #fb7185 50%, #34d399 100%)',
                                      }}
                                    />
                                    <span className="truncate">{st.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Video Upload Streams Selector behind compact collapsible button */}
              {onChangeUploadConcurrency && (
                <div className="pt-2.5 border-t border-neutral-800 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowStreamsSection((prev) => !prev)}
                    className="w-full px-3 py-2 rounded-xl bg-neutral-950/90 hover:bg-neutral-800 border border-neutral-800 transition cursor-pointer flex items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="text-xs font-semibold text-white truncate">
                        Потоки загрузки видео
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-mono tabular-nums text-neutral-400">
                        {uploadConcurrency === 1
                          ? '1 поток'
                          : uploadConcurrency === 2
                          ? '2 потока'
                          : '4 потока'}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-neutral-400 transition-transform ${
                          showStreamsSection ? 'rotate-180' : ''
                        }`}
                      />
                    </div>
                  </button>

                  {showStreamsSection && (
                    <div className="p-2 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-2">
                      <div className="text-[10px] text-neutral-500 leading-tight px-0.5">
                        4 — быстрее на высоком пинге; 1–2 — стабильнее через прокси
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {([1, 2, 4] as const).map((n) => {
                          const active = uploadConcurrency === n;
                          return (
                            <button
                              key={n}
                              type="button"
                              onClick={() => onChangeUploadConcurrency(n)}
                              className={`py-1.5 rounded-lg border text-[11px] font-mono tabular-nums transition cursor-pointer ${
                                active
                                  ? 'bg-sky-600/25 border-sky-400/70 text-white font-semibold'
                                  : 'bg-neutral-900/70 border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:border-neutral-700'
                              }`}
                            >
                              {n === 1 ? '1 поток' : n === 2 ? '2 потока' : '4 потока'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Ambilight Toggle */}
              {onToggleAmbilight && (
                <div className="pt-2.5 border-t border-neutral-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-neutral-200 leading-tight">
                        Подсветка Ambilight
                      </div>
                      <div className="text-[10px] text-neutral-500 leading-tight mt-0.5">
                        Мягкое свечение вокруг плеера
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ambilightEnabled}
                    onClick={() => onToggleAmbilight(!ambilightEnabled)}
                    className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer flex items-center ${
                      ambilightEnabled ? 'bg-rose-600 justify-end' : 'bg-neutral-800 border border-neutral-700 justify-start'
                    }`}
                    title={ambilightEnabled ? 'Выключить Ambilight' : 'Включить Ambilight'}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                  </button>
                </div>
              )}

              {/* Quick Emotions Strip Toggle */}
              {onToggleShowQuickEmojis && (
                <div className="pt-2.5 border-t border-neutral-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Smile className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-neutral-200 leading-tight">
                        Полоска эмоций
                      </div>
                      <div className="text-[10px] text-neutral-500 leading-tight mt-0.5">
                        Быстрые реакции над полем ввода
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showQuickEmojis}
                    onClick={() => onToggleShowQuickEmojis(!showQuickEmojis)}
                    className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer flex items-center ${
                      showQuickEmojis ? 'bg-rose-600 justify-end' : 'bg-neutral-800 border border-neutral-700 justify-start'
                    }`}
                    title={showQuickEmojis ? 'Скрыть полоску эмоций' : 'Показать полоску эмоций'}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                  </button>
                </div>
              )}

              {/* Inline Media Tray Toggle (default off = classic system gallery picker) */}
              {onToggleInlineMediaTray && (
                <div className="pt-2.5 border-t border-neutral-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Images className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-neutral-200 leading-tight">
                        Встроенная лента медиа
                      </div>
                      <div className="text-[10px] text-neutral-500 leading-tight mt-0.5">
                        {inlineMediaTrayEnabled
                          ? 'Фото и видео над чатом рядом с видео'
                          : 'Выкл — стандартная галерея с переходом'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={inlineMediaTrayEnabled}
                    onClick={() => onToggleInlineMediaTray(!inlineMediaTrayEnabled)}
                    className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer flex items-center ${
                      inlineMediaTrayEnabled ? 'bg-rose-600 justify-end' : 'bg-neutral-800 border border-neutral-700 justify-start'
                    }`}
                    title={
                      inlineMediaTrayEnabled
                        ? 'Вернуть стандартную галерею'
                        : 'Включить встроенную ленту медиа'
                    }
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                  </button>
                </div>
              )}

              {/* Video Drawing Mode Toggle & Brush Color behind separate button */}
              {onToggleVideoDraw && (
                <div className="pt-2.5 border-t border-neutral-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Pencil className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-neutral-200 leading-tight">
                          Рисование на видео
                        </div>
                        <div className="text-[10px] text-neutral-500 leading-tight mt-0.5">
                          След виден всем и тает через 5 сек
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={videoDrawEnabled}
                      onClick={() => onToggleVideoDraw(!videoDrawEnabled)}
                      className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer flex items-center ${
                        videoDrawEnabled ? 'bg-rose-600 justify-end' : 'bg-neutral-800 border border-neutral-700 justify-start'
                      }`}
                      title={videoDrawEnabled ? 'Выключить рисование на видео' : 'Включить рисование на видео'}
                    >
                      <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                    </button>
                  </div>

                  {onChangeVideoDrawColor && (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setShowBrushColorSection((prev) => !prev)}
                        className="w-full px-2.5 py-1.5 rounded-xl bg-neutral-950/90 hover:bg-neutral-800 border border-neutral-800 transition cursor-pointer flex items-center justify-between gap-2"
                      >
                        <span className="text-[11px] font-medium text-neutral-300">Цвет кисти</span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-white/25"
                            style={{ backgroundColor: videoDrawColor }}
                          />
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-neutral-400 transition-transform ${
                              showBrushColorSection ? 'rotate-180' : ''
                            }`}
                          />
                        </div>
                      </button>

                      {showBrushColorSection && (
                        <div className="flex items-center justify-center gap-2 p-2 rounded-xl bg-neutral-950/80 border border-neutral-800">
                          {['#f43f5e', '#facc15', '#34d399', '#38bdf8', '#a78bfa', '#ffffff'].map((hex) => {
                            const selected = videoDrawColor.toLowerCase() === hex;
                            return (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => onChangeVideoDrawColor(hex)}
                                className={`w-5 h-5 rounded-full border transition cursor-pointer ${
                                  selected
                                    ? 'ring-2 ring-white ring-offset-1 ring-offset-neutral-900 border-white scale-110'
                                    : 'border-white/25 hover:scale-110'
                                }`}
                                style={{ backgroundColor: hex }}
                                title={`Цвет ${hex}`}
                              />
                            );
                          })}
                          <label
                            className="w-5 h-5 rounded-full border border-neutral-600 overflow-hidden cursor-pointer flex items-center justify-center bg-gradient-to-tr from-rose-500 via-amber-400 to-sky-400"
                            title="Выбрать произвольный цвет"
                          >
                            <input
                              type="color"
                              value={videoDrawColor}
                              onChange={(e) => onChangeVideoDrawColor(e.target.value)}
                              className="opacity-0 w-0 h-0 absolute"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Compact Icon-Only Row: Notifications (Icon + Switch) & Mechanics (Icon Only) */}
              {(onToggleChatSound || onOpenMechanics) && (
                <div className="pt-2.5 border-t border-neutral-800 flex items-center justify-between gap-2">
                  {onToggleChatSound ? (
                    <div
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-neutral-950/80 border border-neutral-800"
                      title={chatSoundEnabled ? 'Уведомления чата включены' : 'Уведомления чата выключены'}
                    >
                      <Bell
                        className={`w-4 h-4 shrink-0 ${
                          chatSoundEnabled ? 'text-emerald-400' : 'text-neutral-500'
                        }`}
                      />
                      <button
                        type="button"
                        role="switch"
                        aria-checked={chatSoundEnabled}
                        aria-label="Уведомления чата"
                        onClick={() => onToggleChatSound(!chatSoundEnabled)}
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer flex items-center ${
                          chatSoundEnabled
                            ? 'bg-rose-600 justify-end'
                            : 'bg-neutral-800 border border-neutral-700 justify-start'
                        }`}
                        title={chatSoundEnabled ? 'Выключить уведомления' : 'Включить уведомления'}
                      >
                        <span className="w-4 h-4 rounded-full bg-white shadow-sm block" />
                      </button>
                    </div>
                  ) : (
                    <div />
                  )}

                  {onOpenMechanics && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowSettings(false);
                        onOpenMechanics('player');
                      }}
                      aria-label="Все механики и команды"
                      title="Все механики и команды"
                      className="w-9 h-9 rounded-xl bg-neutral-950/90 hover:bg-neutral-800 border border-neutral-800 hover:border-amber-500/40 transition cursor-pointer flex items-center justify-center shrink-0"
                    >
                      <BookOpen className="w-4 h-4 text-amber-400" />
                    </button>
                  )}
                </div>
              )}

              {/* Host Server & Beacon Section */}
              {serverConfig && (
                <div className="pt-2.5 border-t border-neutral-800 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowServerSection((prev) => !prev)}
                    className="w-full px-3 py-2 rounded-xl bg-neutral-950/90 hover:bg-neutral-800 border border-neutral-800 transition cursor-pointer flex items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Server className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          Хост-сервер и маяк
                        </div>
                        <div className="text-[10px] font-mono text-neutral-400 truncate">
                          {serverConfig.activeServerUrl
                            ? serverConfig.activeServerUrl.replace(/^https?:\/\//, '')
                            : 'Текущий сайт'}
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-neutral-400 transition-transform shrink-0 ${
                        showServerSection ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {showServerSection && (
                    <div className="p-2.5 rounded-xl bg-neutral-950/80 border border-neutral-800">
                      <ServerConfigPanel
                        serverConfig={serverConfig}
                        compact
                        onServerSwitched={(url) => {
                          setShowSettings(false);
                          onServerSwitched?.(url);
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Detailed Host Server Traffic Usage Statistics */}
              {onOpenServerTraffic && (
                <div className="pt-2.5 border-t border-neutral-800">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettings(false);
                      onOpenServerTraffic();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-neutral-950/90 hover:bg-neutral-800 border border-neutral-800 hover:border-emerald-500/40 transition cursor-pointer flex items-center justify-between gap-2 text-left group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                        <Activity className="w-3.5 h-3.5 text-emerald-400" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          Трафик хост-сервера
                        </div>
                        <div className="text-[10px] text-neutral-400 truncate">
                          Детальная статистика IN/OUT, сокетов и RAM
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-500 group-hover:text-emerald-300 transition shrink-0" />
                  </button>
                </div>
              )}

              {/* Voice Chat Audio & Ducking Priority Settings (when voice enabled) */}
              {onSwitchVoiceMode && (
              <div className="pt-2.5 border-t border-neutral-800 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Звук голосового чата</span>
                </div>

                {/* Global Voice Volume Boost 0..200% */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-neutral-300">Громкость собеседников</span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-400">
                      {voiceVolumePercent}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={5}
                    value={voiceVolumePercent}
                    onChange={(e) => onChangeVoiceVolume?.(Number(e.target.value))}
                    className="w-full accent-emerald-500 h-1.5 bg-neutral-800 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Speaking Priority Ratio: 100:0 (Video) <-> 50:50 <-> 0:100 (Voice) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-neutral-300">Приоритет при речи друзей</span>
                    <span className="font-mono tabular-nums font-semibold text-amber-300">
                      {videoPriorityPart}:{voicePriorityPart}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={voicePriorityRatio}
                    onChange={(e) => onChangeVoicePriority?.(Number(e.target.value))}
                    className="w-full accent-amber-500 h-1.5 bg-neutral-800 rounded-lg cursor-pointer"
                  />
                  <div className="flex items-center justify-between text-[10px] text-neutral-500">
                    <span>100:0 Видео</span>
                    <button
                      type="button"
                      onClick={() => onChangeVoicePriority?.(67)}
                      className="text-neutral-400 hover:text-amber-300 underline cursor-pointer"
                    >
                      Сброс (33:67)
                    </button>
                    <span>0:100 Голос</span>
                  </div>
                  <p className="text-[10px] text-neutral-500 leading-snug">
                    Срабатывает только во время речи собеседников. По умолчанию видео становится тише голоса на треть.
                  </p>
                </div>

                {/* Self Speaking Video Ducking (default 30%) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-neutral-300">Видео, когда говорите вы</span>
                    <span className="font-mono tabular-nums font-semibold text-rose-300">
                      до {selfDuckPercent}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={selfDuckPercent}
                    onChange={(e) => onChangeSelfDuckPercent?.(Number(e.target.value))}
                    className="w-full accent-rose-500 h-1.5 bg-neutral-800 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Debug Voice Test Buttons */}
                <div className="pt-2 border-t border-neutral-800/70 space-y-2">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">
                    <span>Debug: тест голоса</span>
                    {(isMicTestActive || isPeerSimActive) && (
                      <span className="text-emerald-400 animate-pulse">Активен</span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onToggleMicTest?.()}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium transition cursor-pointer flex items-center justify-center gap-1 ${
                        isMicTestActive
                          ? 'bg-emerald-600/25 border-emerald-500/60 text-emerald-200'
                          : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-neutral-200'
                      }`}
                      title="Включить петлю микрофона (услышать свой голос с задержкой 0.18с)"
                    >
                      {isMicTestActive ? (
                        <>
                          <Square className="w-3 h-3 fill-emerald-400 text-emerald-400 shrink-0" />
                          <span>Стоп микро</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span>Тест микро</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onTogglePeerSim?.()}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium transition cursor-pointer flex items-center justify-center gap-1 ${
                        isPeerSimActive
                          ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                          : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-neutral-200'
                      }`}
                      title="Имитация речи собеседника для проверки громкости и приглушения видео"
                    >
                      {isPeerSimActive ? (
                        <>
                          <Square className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
                          <span>Стоп тест</span>
                        </>
                      ) : (
                        <>
                          <Headphones className="w-3 h-3 text-amber-400 shrink-0" />
                          <span>Собеседник</span>
                        </>
                      )}
                    </button>
                  </div>

                  {isMicTestActive && (
                    <div className="space-y-1">
                      <div className="h-1.5 w-full bg-neutral-950 rounded-full overflow-hidden border border-neutral-800">
                        <div
                          ref={micLevelBarRef}
                          className="h-full bg-gradient-to-r from-emerald-500 to-amber-400 transition-all duration-75"
                          style={{ width: '0%' }}
                        />
                      </div>
                      <p className="text-[10px] text-emerald-300/90">
                        Вы слышите свой голос через усиление {voiceVolumePercent}%.
                      </p>
                    </div>
                  )}

                  {voiceError && (
                    <p className="text-[10px] text-amber-300 leading-snug">{voiceError}</p>
                  )}
                </div>
              </div>
              )}

              {ytRoomCode && onLeaveYtRoom && (
                <div className="pt-2 border-t border-neutral-800">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettings(false);
                      onLeaveYtRoom();
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5 text-rose-400" />
                    <span>Выйти из YouTube-комнаты</span>
                  </button>
                </div>
              )}

              {roomId && (
                <div className="pt-2 border-t border-neutral-800 space-y-2">
                  {/* Leave Room (available for any user) */}
                  <button
                    onClick={() => {
                      setShowSettings(false);
                      onLeaveRoom();
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5 text-neutral-400" />
                    <span>Выйти из видеокомнаты</span>
                  </button>

                  {/* Host: Close Room & Purge */}
                  {isHost && (
                    <>
                      {!showCloseConfirm ? (
                        <button
                          onClick={() => setShowCloseConfirm(true)}
                          className="w-full py-2 px-3 rounded-xl bg-rose-950/60 hover:bg-rose-900/80 border border-rose-800/50 text-rose-300 hover:text-white text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-2"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Закрыть комнату и удалить файлы</span>
                        </button>
                      ) : (
                        <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-600/40 space-y-2">
                          <p className="text-[11px] text-rose-200 leading-snug">
                            Отключить всех участников и безвозвратно удалить видео и медиа?
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={handleConfirmClose}
                              className="flex-1 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold transition cursor-pointer"
                            >
                              Да, удалить
                            </button>
                            <button
                              onClick={() => setShowCloseConfirm(false)}
                              className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-300 rounded-lg text-xs transition cursor-pointer"
                            >
                              Отмена
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
                </>
              ) : (
                <div className="space-y-3">
                  {/* Current Version Card */}
                  <div className="p-2.5 rounded-xl bg-gradient-to-br from-rose-500/10 via-neutral-950 to-amber-500/10 border border-rose-500/25 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">
                        Текущая версия
                      </div>
                      <div className="text-xs font-bold text-white mt-0.5 flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-amber-400" />
                        <span>{APP_VERSION}</span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-semibold">
                      Актуально
                    </span>
                  </div>

                  {/* Changelog Diary */}
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-0.5">
                    <div className="text-[11px] font-semibold text-neutral-400">
                      Дневник изменений
                    </div>

                    {CHANGELOG.map((entry) => (
                      <div
                        key={entry.version}
                        className="p-2.5 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-bold text-white truncate">
                              {entry.version}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded border text-[9px] font-semibold shrink-0 ${
                                entry.tag === 'Release'
                                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                                  : entry.tag === 'Beta'
                                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                  : 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                              }`}
                            >
                              {entry.tag}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                            {entry.date}
                          </span>
                        </div>

                        <p className="text-[11px] font-medium text-amber-300/95 leading-snug">
                          {entry.title}
                        </p>

                        <ul className="space-y-1.5">
                          {entry.changes.map((item, idx) => (
                            <li
                              key={idx}
                              className="text-[11px] text-neutral-300 leading-snug flex items-start gap-1.5"
                            >
                              <span className="w-1 h-1 rounded-full bg-rose-400 mt-1.5 shrink-0" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Mobile Bottom Tier inside Header: 3 App Room Tabs (hidden while watching inside a video/YouTube room) */}
      {!isWatchingActiveRoom && (
        <div className="md:hidden pb-1.5 flex items-center justify-center">
          {appTabsNav}
        </div>
      )}
    </header>
  );
};

