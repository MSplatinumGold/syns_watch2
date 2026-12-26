/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import type {
  RoomState,
  User,
  PlaylistItem,
  ChatMessage,
  ChatReplyRef,
  DanmakuItem,
  FloatingEmojiItem,
  RoomUploadProgress,
  ClientToServerEvents,
  ServerToClientEvents,
  DrawPointInput,
  DrawStrokePacket,
  AppRoomTab,
  AppUserPresence,
  YouTubeRoomState,
} from './types/watchparty.ts';
import { useP2PFileSwarm } from './hooks/useP2PFileSwarm.ts';
import { useGlobalP2PShare } from './hooks/useGlobalP2PShare.ts';
import { Navbar } from './components/Navbar.tsx';
import { VideoPlayer } from './components/VideoPlayer.tsx';
import {
  detectCinema3DActionFromText,
  getCinema3DRoomMeta,
  isSameRowNeighbor,
  type Cinema3DActionEvent,
  type Cinema3DActionId,
  type Cinema3DAvatarConfig,
  type Cinema3DParticipant,
  type Cinema3DPoseId,
  type Cinema3DRoomSession,
  type Cinema3DRoomType,
  type Cinema3DTheme,
} from './types/cinema3d.ts';
import { loadCinema3DAvatar } from './utils/cinema3dStore.ts';

const LazyCinema3DRoom = React.lazy(() =>
  import('./components/Cinema3DRoom.tsx').then((m) => ({ default: m.Cinema3DRoom }))
);
import { ChatPanel } from './components/ChatPanel.tsx';
import { PlaylistPanel } from './components/PlaylistPanel.tsx';
import { ParticipantsPanel } from './components/ParticipantsPanel.tsx';
import { MessengerRoom } from './components/MessengerRoom.tsx';
import { BetaRoom } from './components/BetaRoom.tsx';
import { QrInviteModal } from './components/QrInviteModal.tsx';
import { JoinModal } from './components/JoinModal.tsx';
import { SiteMechanicsModal } from './components/SiteMechanicsModal.tsx';
import { ServerTrafficModal } from './components/ServerTrafficModal.tsx';
import {
  clearAllSessionMediaCaches,
  registerLocalTrackFile,
  revokeLocalTrackUrl,
  computeFastFileFingerprint,
  findBestLocalMatch,
  isVideoLikeFile,
  type LocalLibraryFile,
} from './utils/mediaCache.ts';
import { formatBytes } from './utils/format.ts';
import { AnimatedThemeOverlay } from './components/AnimatedThemeOverlay.tsx';
import {
  ANIMATED_THEME_IDS,
  applyUiTheme,
  getSavedUiTheme,
  getSavedNewYearBubbleStyle,
  applyNewYearBubbleStyle,
  type UiThemeId,
  type NewYearBubbleStyle,
} from './utils/themes.ts';
import type { MechanicsTabId } from './utils/mechanics.ts';
import { initChatSoundUnlock, playChatNotificationSound } from './utils/chatSound.ts';
import { refreshStickerPacksFromServer } from './utils/stickers.ts';
import {
  getServerConfigSnapshot,
  subscribeServerConfig,
  getSocketServerUrl,
  resolveServerUrl,
  setManualServerUrl,
  setNetworkConnectionMode,
  fetchBeaconServerUrl,
  normalizeServerUrl,
  isNativeCapacitorApp,
  type InviteTargetKind,
  type ServerConfigSnapshot,
} from './utils/serverConfig.ts';
import {
  MessageSquare,
  Film,
  Users,
  ChevronUp,
  ChevronDown,
  GripHorizontal,
  AlertCircle,
  X,
  UserCheck,
  Loader2,
  Server,
  Box,
} from 'lucide-react';

const EMPTY_USERS: Record<string, User> = {};
const EMPTY_PLAYLIST: PlaylistItem[] = [];
const DEFAULT_PLAYBACK_STATE = {
  isPlaying: false,
  currentTime: 0,
  lastUpdatedServerTime: 0,
  isSystemPausedForBuffering: false,
};

export default function App() {
  const [roomId, setRoomId] = useState<string | null>(null);
  const [nickname, setNickname] = useState<string>(() => {
    try {
      return (localStorage.getItem('watchparty_nickname') || '').trim().slice(0, 24);
    } catch {
      return '';
    }
  });
  const [nicknameDraft, setNicknameDraft] = useState<string>('');
  const [hostToken, setHostToken] = useState<string>('');
  const [socketId, setSocketId] = useState<string>('');
  const [isConnected, setIsConnected] = useState(false);
  const [socketInstance, setSocketInstance] = useState<
    Socket<ServerToClientEvents, ClientToServerEvents> | null
  >(null);

  // Top-level app tabs (Video Watch default, Unified Messenger Chat+Media, Beta Mode)
  const [activeAppTab, setActiveAppTab] = useState<AppRoomTab>('video');
  const activeAppTabRef = useRef<AppRoomTab>('video');
  activeAppTabRef.current = activeAppTab;

  // Global app presence & scoped Messenger / YouTube Beta room state
  const [onlineAppUsers, setOnlineAppUsers] = useState<AppUserPresence[]>([]);
  const [selfLanGroupHash, setSelfLanGroupHash] = useState<string>('');
  const [chatRoomSession, setChatRoomSession] = useState<{
    roomKey: string;
    code: string | null;
    isLan: boolean;
  } | null>(null);
  const [chatRoomUsers, setChatRoomUsers] = useState<AppUserPresence[]>([]);
  const [ytRoomState, setYtRoomState] = useState<YouTubeRoomState | null>(null);
  const [isCreatingYtRoom, setIsCreatingYtRoom] = useState(false);
  const [betaSideTab, setBetaSideTab] = useState<'chat' | 'playlist' | 'users'>('chat');
  const betaSideTabRef = useRef<'chat' | 'playlist' | 'users'>('chat');
  betaSideTabRef.current = betaSideTab;
  const [unreadBetaChatCount, setUnreadBetaChatCount] = useState(0);
  const ytCreateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [qrModal, setQrModal] = useState<{ open: boolean; kind: InviteTargetKind; code: string }>({
    open: false,
    kind: 'video',
    code: '',
  });
  const [isJoiningLanVideo, setIsJoiningLanVideo] = useState(false);
  const [globalChatMessages, setGlobalChatMessages] = useState<ChatMessage[]>([]);
  const [globalChatUnread, setGlobalChatUnread] = useState<number>(0);
  const seenGlobalChatIdsRef = useRef<Set<string>>(new Set());
  const chatRoomSessionRef = useRef(chatRoomSession);
  chatRoomSessionRef.current = chatRoomSession;
  const ytRoomCodeRef = useRef<string | null>(null);
  ytRoomCodeRef.current = ytRoomState?.code || null;
  const pendingLanVideoJoinRef = useRef(false);
  const pendingDeepLinkRef = useRef<{ kind: InviteTargetKind; code: string } | null>(null);

  // Active tab on mobile/desktop right sidebar (inside Video Watch room) + full-screen 3D tab
  const [activeTab, setActiveTab] = useState<'chat' | 'playlist' | 'participants' | 'cinema3d'>('chat');
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  // Room state
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [danmakuItems, setDanmakuItems] = useState<DanmakuItem[]>([]);
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmojiItem[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [bufferingUsers, setBufferingUsers] = useState<string[]>([]);
  const [roomUploadProgress, setRoomUploadProgress] = useState<RoomUploadProgress | null>(null);
  // Multi-room 3D Cinema system (created by host, lazy-loaded Three.js, local video files only)
  const is3DCinemaOpen = activeTab === 'cinema3d' && activeAppTab === 'video' && Boolean(roomId);
  const is3DCinemaOpenRef = useRef(false);
  is3DCinemaOpenRef.current = is3DCinemaOpen;
  const [cinema3dRoom, setCinema3dRoom] = useState<Cinema3DRoomSession | null>(null);
  const cinema3dRoomRef = useRef<Cinema3DRoomSession | null>(null);
  cinema3dRoomRef.current = cinema3dRoom;
  const [cinema3dRoomFull, setCinema3dRoomFull] = useState<{
    roomName: string;
    maxSeats: number;
  } | null>(null);
  const cinema3dRoomFullRef = useRef<{ roomName: string; maxSeats: number } | null>(null);
  cinema3dRoomFullRef.current = cinema3dRoomFull;
  const [cinema3dParticipants, setCinema3dParticipants] = useState<Record<string, Cinema3DParticipant>>({});
  const cinema3dParticipantsRef = useRef<Record<string, Cinema3DParticipant>>({});
  cinema3dParticipantsRef.current = cinema3dParticipants;
  const [latestCinema3DAction, setLatestCinema3DAction] = useState<Cinema3DActionEvent | null>(null);
  const cinema3dCreateAckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [localTrackUrls, setLocalTrackUrls] = useState<Record<string, string>>({});
  const [localTrackMismatches, setLocalTrackMismatches] = useState<Record<string, string>>({});
  const [localLibrary, setLocalLibrary] = useState<LocalLibraryFile[]>([]);
  const [localLibraryLabel, setLocalLibraryLabel] = useState<string | null>(null);
  const [uiTheme, setUiTheme] = useState<UiThemeId>(() => getSavedUiTheme());
  const [newYearBubbleStyle, setNewYearBubbleStyle] = useState<NewYearBubbleStyle>(() =>
    getSavedNewYearBubbleStyle()
  );
  const [uploadConcurrency, setUploadConcurrency] = useState<1 | 2 | 4>(() => {
    try {
      const saved = localStorage.getItem('watchparty_upload_streams_v2');
      if (saved === '1') return 1;
      if (saved === '2') return 2;
      return 4;
    } catch {
      return 4;
    }
  });
  const [ambilightEnabled, setAmbilightEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('watchparty_ambilight');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [showQuickEmojis, setShowQuickEmojis] = useState<boolean>(() => {
    try {
      return localStorage.getItem('watchparty_show_quick_emojis') === 'true';
    } catch {
      return false;
    }
  });
  const [inlineMediaTrayEnabled, setInlineMediaTrayEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('watchparty_inline_media_tray') === 'true';
    } catch {
      return false;
    }
  });
  const [videoDrawEnabled, setVideoDrawEnabled] = useState<boolean>(false);
  const [videoDrawColor, setVideoDrawColor] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('watchparty_draw_color');
      return saved && /^#[0-9a-fA-F]{6}$/.test(saved) ? saved : '#f43f5e';
    } catch {
      return '#f43f5e';
    }
  });
  const [chatSoundEnabled, setChatSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('watchparty_chat_sound');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const chatSoundEnabledRef = useRef<boolean>(chatSoundEnabled);
  chatSoundEnabledRef.current = chatSoundEnabled;
  const [serverConfig, setServerConfig] = useState<ServerConfigSnapshot>(() =>
    getServerConfigSnapshot()
  );
  const [serverWakePhase, setServerWakePhase] = useState<'idle' | 'checking' | 'waking' | 'online'>('idle');
  const [wakeCountdown, setWakeCountdown] = useState<{ left: number; extra: number }>({
    left: 40,
    extra: 0,
  });
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [mechanicsModal, setMechanicsModal] = useState<{ open: boolean; tab: MechanicsTabId }>({
    open: false,
    tab: 'player',
  });
  const [showServerTraffic, setShowServerTraffic] = useState(false);
  const [p2pEnabled, setP2pEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('watchparty_p2p_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const handleToggleP2P = useCallback((enabled: boolean) => {
    setP2pEnabled(enabled);
    try {
      localStorage.setItem('watchparty_p2p_enabled', enabled ? 'true' : 'false');
    } catch {}
  }, []);

  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const roomIdRef = useRef<string | null>(null);
  roomIdRef.current = roomId;
  const hostTokenRef = useRef<string>('');
  hostTokenRef.current = hostToken;
  const networkModeRef = useRef(serverConfig.networkMode);
  networkModeRef.current = serverConfig.networkMode;
  const loadedChatRoomRef = useRef<string | null>(null);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const nicknameRef = useRef<string>('');
  nicknameRef.current = nickname;
  const isConnectedRef = useRef<boolean>(false);
  isConnectedRef.current = isConnected;
  const serverWakePhaseRef = useRef<'idle' | 'checking' | 'waking' | 'online'>('idle');
  serverWakePhaseRef.current = serverWakePhase;
  const wakeGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeTriggerRef = useRef<(() => void) | null>(null);

  // Check initial query parameter ?room=...
  const [initialUrlRoomId, setInitialUrlRoomId] = useState<string | undefined>(undefined);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [isTablet, setIsTablet] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const clockOffsetMsRef = useRef(0);
  clockOffsetMsRef.current = clockOffsetMs;
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [customViewportHeight, setCustomViewportHeight] = useState<number | null>(null);
  const [portraitVideoPercent, setPortraitVideoPercent] = useState<number>(30);
  const [isPortraitVideoCollapsed, setIsPortraitVideoCollapsed] = useState<boolean>(false);
  const [appNotice, setAppNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const bestClockRttRef = useRef<number>(Infinity);
  const baselineViewportHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const lastOrientationRef = useRef<'portrait' | 'landscape' | null>(null);
  const portraitMainRef = useRef<HTMLElement>(null);
  const isResizingChatRef = useRef<boolean>(false);
  const danmakuTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const emojiTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const danmakuLaneExpiryRef = useRef<number[]>([0, 0, 0, 0]);
  const danmakuNextLaneRef = useRef<number>(0);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const multiFilesInputRef = useRef<HTMLInputElement>(null);
  const singleTrackFileInputRef = useRef<HTMLInputElement>(null);
  const pendingTargetTrackIdRef = useRef<string | null>(null);
  const localTrackUrlsRef = useRef<Record<string, string>>({});
  localTrackUrlsRef.current = localTrackUrls;
  const lastEmittedLocalStateRef = useRef<string>('');
  const autoStartedP2PIdsRef = useRef<Set<string>>(new Set());
  const drawSubscribersRef = useRef<Set<(packet: DrawStrokePacket) => void>>(new Set());

  const showAppNotice = useCallback((text: string, type: 'error' | 'info' = 'info') => {
    setAppNotice({ type, text });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setAppNotice(null);
      noticeTimerRef.current = null;
    }, 6000);
  }, []);

  const clearOverlayTimers = useCallback(() => {
    danmakuTimersRef.current.forEach(clearTimeout);
    danmakuTimersRef.current.clear();
    emojiTimersRef.current.forEach(clearTimeout);
    emojiTimersRef.current.clear();
  }, []);

  // Load cached chat history from sessionStorage when entering a room (persists across F5 until tab/room closes)
  useEffect(() => {
    if (!roomId) {
      loadedChatRoomRef.current = null;
      seenMessageIdsRef.current.clear();
      return;
    }
    try {
      const raw = sessionStorage.getItem(`watchparty_chat_${roomId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (m): m is ChatMessage => Boolean(m && typeof m.id === 'string' && typeof m.timestamp === 'number')
          ).slice(-250);
          seenMessageIdsRef.current = new Set(valid.map((m) => m.id));
          setMessages(valid);
        }
      } else {
        seenMessageIdsRef.current.clear();
      }
    } catch {
      seenMessageIdsRef.current.clear();
    }
    loadedChatRoomRef.current = roomId;
  }, [roomId]);

  // Persist chat history in sessionStorage for the current tab session
  useEffect(() => {
    if (!roomId || loadedChatRoomRef.current !== roomId) return;
    try {
      sessionStorage.setItem(`watchparty_chat_${roomId}`, JSON.stringify(messages.slice(-250)));
    } catch {}
  }, [messages, roomId]);

  // Persist & apply selected UI theme
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  // Persist & apply New Year chat bubble variant
  useEffect(() => {
    applyNewYearBubbleStyle(newYearBubbleStyle);
  }, [newYearBubbleStyle]);

  // Persist video upload stream count setting
  useEffect(() => {
    try {
      localStorage.setItem('watchparty_upload_streams_v2', String(uploadConcurrency));
    } catch {}
  }, [uploadConcurrency]);

  // Persist Ambilight preference
  useEffect(() => {
    try {
      localStorage.setItem('watchparty_ambilight', String(ambilightEnabled));
    } catch {}
  }, [ambilightEnabled]);

  // Persist quick emojis strip preference (hidden by default)
  useEffect(() => {
    try {
      localStorage.setItem('watchparty_show_quick_emojis', String(showQuickEmojis));
    } catch {}
  }, [showQuickEmojis]);

  // Persist inline media tray mode preference (disabled by default)
  useEffect(() => {
    try {
      localStorage.setItem('watchparty_inline_media_tray', String(inlineMediaTrayEnabled));
    } catch {}
  }, [inlineMediaTrayEnabled]);

  // Persist video drawing brush color
  useEffect(() => {
    try {
      localStorage.setItem('watchparty_draw_color', videoDrawColor);
    } catch {}
  }, [videoDrawColor]);

  // Persist chat notification sound preference & unlock Web Audio on first gesture
  useEffect(() => {
    try {
      localStorage.setItem('watchparty_chat_sound', String(chatSoundEnabled));
    } catch {}
  }, [chatSoundEnabled]);

  useEffect(() => {
    if (isNativeCapacitorApp()) {
      document.documentElement.setAttribute('data-native-app', 'true');
    }
    return initChatSoundUnlock();
  }, []);

  const handleP2PTrackCompleted = useCallback(
    (track: PlaylistItem, file: File) => {
      const blobUrl = registerLocalTrackFile(track.id, file, true);
      setLocalTrackUrls((prev) => ({ ...prev, [track.id]: blobUrl }));
      setLocalTrackMismatches((prev) => {
        if (!prev[track.id]) return prev;
        const next = { ...prev };
        delete next[track.id];
        return next;
      });
      showAppNotice(`P2P-загрузка завершена: «${track.originalName}»`, 'info');
    },
    [showAppNotice]
  );

  useEffect(() => {
    try {
      if (nickname) {
        localStorage.setItem('watchparty_nickname', nickname);
      }
    } catch {}
  }, [nickname]);

  useEffect(() => {
    if (!isConnected) return;
    void refreshStickerPacksFromServer();
  }, [isConnected, serverConfig.activeServerUrl]);

  const {
    outgoingTransfers: globalP2POutgoing,
    incomingTransfers: globalP2PIncoming,
    pendingIncomingCount: globalP2PPendingCount,
    sendFilesToUsers: sendGlobalP2PFiles,
    acceptIncomingTransfer: acceptGlobalP2PIncoming,
    declineIncomingTransfer: declineGlobalP2PIncoming,
    cancelOutgoingTransfer: cancelGlobalP2POutgoing,
    dismissIncomingTransfer: dismissGlobalP2PIncoming,
    dismissOutgoingTransfer: dismissGlobalP2POutgoing,
  } = useGlobalP2PShare(socketInstance, isConnected);

  const {
    downloads: p2pDownloads,
    registerSourceFile: registerP2PSourceFile,
    unregisterSourceFile: unregisterP2PSourceFile,
    startDownload: startP2PDownload,
    togglePauseDownload: togglePauseP2PDownload,
    cancelDownload: cancelP2PDownload,
    getSourceFile: getP2PSourceFile,
    resetAll: resetP2PSwarm,
  } = useP2PFileSwarm({
    socketRef,
    isConnected,
    socketId,
    users: roomState?.users ?? EMPTY_USERS,
    playlist: roomState?.playlist ?? EMPTY_PLAYLIST,
    onTrackCompleted: handleP2PTrackCompleted,
  });

  // Auto-join P2P swarm download ONLY when user explicitly opted in to P2P
  const activePlaylistTrack = roomState?.playlist?.[roomState?.currentTrackIndex ?? 0];
  useEffect(() => {
    if (!p2pEnabled || !isConnected || !activePlaylistTrack || activePlaylistTrack.sourceMode !== 'p2p') return;
    if (localTrackUrls[activePlaylistTrack.id]) return;
    if (p2pDownloads[activePlaylistTrack.id]) return;
    if (autoStartedP2PIdsRef.current.has(activePlaylistTrack.id)) return;

    const hasSeeder = Object.values(roomState?.users ?? EMPTY_USERS).some(
      (u) => u.id !== socketId && u.p2pSeedTrackIds?.includes(activePlaylistTrack.id)
    );
    if (hasSeeder) {
      autoStartedP2PIdsRef.current.add(activePlaylistTrack.id);
      startP2PDownload(activePlaylistTrack);
    }
  }, [
    p2pEnabled,
    isConnected,
    activePlaylistTrack,
    localTrackUrls,
    p2pDownloads,
    roomState?.users,
    socketId,
    startP2PDownload,
  ]);

  // Ensure session Blob URLs are released when App unmounts
  useEffect(() => {
    return () => {
      clearAllSessionMediaCaches();
    };
  }, []);

  useEffect(() => {
    const handleLayoutCheck = () => {
      const isTouch =
        'ontouchstart' in window ||
        (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0);

      let isPortrait: boolean;
      if (isTouch && window.screen?.orientation?.type) {
        // Physical device hardware orientation - immune to virtual keyboard resizing
        isPortrait = window.screen.orientation.type.startsWith('portrait');
      } else if (isTouch && typeof window.orientation === 'number') {
        isPortrait = window.orientation === 0 || window.orientation === 180;
      } else if (isTouch && window.screen?.height && window.screen?.width) {
        // Compare physical screen dimensions (static hardware values)
        isPortrait = window.screen.height >= window.screen.width;
      } else {
        // Desktop window resizing
        isPortrait = window.innerHeight >= window.innerWidth;
      }

      const nextOrientation: 'portrait' | 'landscape' = isPortrait ? 'portrait' : 'landscape';
      setOrientation(nextOrientation);
      const effectiveWidth =
        isTouch && window.screen?.width
          ? Math.min(window.innerWidth, window.screen.width)
          : window.innerWidth;
      setIsTablet(effectiveWidth < 1024);

      const vv = window.visualViewport;
      const vvHeight = vv ? vv.height : window.innerHeight;

      if (lastOrientationRef.current !== nextOrientation) {
        lastOrientationRef.current = nextOrientation;
        baselineViewportHeightRef.current = Math.max(vvHeight, window.innerHeight);
      } else if (vvHeight > baselineViewportHeightRef.current) {
        baselineViewportHeightRef.current = vvHeight;
      }

      if (isTouch && isPortrait) {
        const kbOpen = vvHeight < baselineViewportHeightRef.current * 0.78;
        setIsKeyboardOpen(kbOpen);
        if (kbOpen) {
          if (vv && vv.height < window.innerHeight - 20) {
            setCustomViewportHeight(Math.floor(vv.height));
          } else {
            setCustomViewportHeight(null);
          }
          if (window.scrollY !== 0) {
            window.scrollTo(0, 0);
          }
        } else {
          setCustomViewportHeight(null);
        }
      } else {
        setIsKeyboardOpen(false);
        setCustomViewportHeight(null);
      }
    };

    handleLayoutCheck();
    window.addEventListener('resize', handleLayoutCheck);
    window.addEventListener('orientationchange', handleLayoutCheck);
    window.visualViewport?.addEventListener('resize', handleLayoutCheck);
    window.visualViewport?.addEventListener('scroll', handleLayoutCheck);
    if (window.screen?.orientation) {
      window.screen.orientation.addEventListener('change', handleLayoutCheck);
    }
    return () => {
      window.removeEventListener('resize', handleLayoutCheck);
      window.removeEventListener('orientationchange', handleLayoutCheck);
      window.visualViewport?.removeEventListener('resize', handleLayoutCheck);
      window.visualViewport?.removeEventListener('scroll', handleLayoutCheck);
      if (window.screen?.orientation) {
        window.screen.orientation.removeEventListener('change', handleLayoutCheck);
      }
    };
  }, []);

  // Drag handle resize support for portrait mobile chat/video split
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!isResizingChatRef.current || !portraitMainRef.current) return;
      const rect = portraitMainRef.current.getBoundingClientRect();
      if (rect.height <= 0) return;
      const relY = e.clientY - rect.top;
      const percent = (relY / rect.height) * 100;
      if (percent < 10) {
        setIsPortraitVideoCollapsed(true);
      } else {
        setIsPortraitVideoCollapsed(false);
        setPortraitVideoPercent(Math.max(15, Math.min(55, Math.round(percent))));
      }
    };

    const handlePointerUp = () => {
      isResizingChatRef.current = false;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeServerConfig((snap) => setServerConfig(snap));

    const params = new URLSearchParams(window.location.search);
    const serverFromUrl = params.get('server');
    const cleanServerFromUrl = serverFromUrl ? normalizeServerUrl(serverFromUrl) : '';
    const currentSnap = getServerConfigSnapshot();

    if (
      cleanServerFromUrl &&
      (currentSnap.isNativeApp || cleanServerFromUrl !== window.location.origin)
    ) {
      setManualServerUrl(cleanServerFromUrl);
    } else if (currentSnap.beaconUrl && currentSnap.mode === 'auto') {
      void fetchBeaconServerUrl(currentSnap.beaconUrl);
    }

    const chatCodeParam = params.get('chatCode');
    const ytRoomParam = params.get('ytRoom');
    const roomFromUrl = params.get('room');
    const tabParam = params.get('tab');

    if (chatCodeParam && /^\d{4}$/.test(chatCodeParam.trim())) {
      const code = chatCodeParam.trim();
      setNetworkConnectionMode('host');
      setActiveAppTab('chat');
      pendingDeepLinkRef.current = { kind: 'chat', code };
    } else if (ytRoomParam && /^\d{4}$/.test(ytRoomParam.trim())) {
      const code = ytRoomParam.trim();
      setActiveAppTab('beta');
      pendingDeepLinkRef.current = { kind: 'beta', code };
    } else if (roomFromUrl) {
      const cleanRoom = roomFromUrl.trim().toLowerCase();
      setInitialUrlRoomId(cleanRoom);
      setActiveAppTab('video');
      if (cleanRoom) {
        pendingDeepLinkRef.current = { kind: 'video', code: cleanRoom };
      }
    } else if (tabParam === 'chat' || tabParam === 'beta' || tabParam === 'video') {
      setActiveAppTab(tabParam);
    }

    // Check saved session
    const savedToken = sessionStorage.getItem('watchparty_host_token');
    if (savedToken) {
      setHostToken(savedToken);
    }

    return unsub;
  }, []);

  const hasNickname = Boolean(nickname);

  // Background cold-start wake-up detector & approximate 40s countdown
  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let activeAbort: AbortController | null = null;
    let activeFetchTimeout: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (wakeGraceTimerRef.current) {
        clearTimeout(wakeGraceTimerRef.current);
        wakeGraceTimerRef.current = null;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (activeFetchTimeout) {
        clearTimeout(activeFetchTimeout);
        activeFetchTimeout = null;
      }
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
    };

    const startWakingIfNotConnected = () => {
      if (cancelled || isConnectedRef.current) return;
      if (serverWakePhaseRef.current !== 'waking') {
        setWakeCountdown({ left: 40, extra: 0 });
        setServerWakePhase('waking');
      }
    };

    const markOnline = () => {
      clearTimers();
      if (!cancelled) {
        setServerWakePhase('online');
        setWakeCountdown({ left: 40, extra: 0 });
      }
    };

    const runHealthProbe = async () => {
      if (cancelled || isConnectedRef.current) {
        if (isConnectedRef.current) markOnline();
        return;
      }
      if (serverConfig.isNativeApp && !serverConfig.activeServerUrl) {
        setServerWakePhase('idle');
        return;
      }

      if (serverWakePhaseRef.current !== 'waking') {
        setServerWakePhase('checking');
        if (!wakeGraceTimerRef.current) {
          wakeGraceTimerRef.current = setTimeout(() => {
            wakeGraceTimerRef.current = null;
            startWakingIfNotConnected();
          }, 1200);
        }
      }

      if (activeAbort) activeAbort.abort();
      if (activeFetchTimeout) clearTimeout(activeFetchTimeout);

      const controller = new AbortController();
      activeAbort = controller;
      activeFetchTimeout = setTimeout(() => controller.abort(), 75000);

      try {
        const res = await fetch(resolveServerUrl('/api/health'), {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (activeFetchTimeout) {
          clearTimeout(activeFetchTimeout);
          activeFetchTimeout = null;
        }
        if (cancelled) return;
        if (res.ok) {
          markOnline();
          return;
        }
        startWakingIfNotConnected();
        retryTimer = setTimeout(() => void runHealthProbe(), 4000);
      } catch (err) {
        if (activeFetchTimeout) {
          clearTimeout(activeFetchTimeout);
          activeFetchTimeout = null;
        }
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        startWakingIfNotConnected();
        retryTimer = setTimeout(() => void runHealthProbe(), 4000);
      }
    };

    wakeTriggerRef.current = () => {
      if (cancelled || isConnectedRef.current) return;
      if (serverWakePhaseRef.current !== 'checking' && serverWakePhaseRef.current !== 'waking') {
        void runHealthProbe();
      }
    };

    setServerWakePhase('idle');
    setWakeCountdown({ left: 40, extra: 0 });
    void runHealthProbe();

    return () => {
      cancelled = true;
      wakeTriggerRef.current = null;
      clearTimers();
    };
  }, [serverConfig.activeServerUrl, serverConfig.isNativeApp]);

  // Clear wake countdown immediately once Socket.IO connects
  useEffect(() => {
    if (isConnected) {
      if (wakeGraceTimerRef.current) {
        clearTimeout(wakeGraceTimerRef.current);
        wakeGraceTimerRef.current = null;
      }
      setServerWakePhase('online');
      setWakeCountdown({ left: 40, extra: 0 });
    }
  }, [isConnected]);

  // Tick approximate 40s countdown while waiting for cold server start
  useEffect(() => {
    if (serverWakePhase !== 'waking') return;
    const intervalId = setInterval(() => {
      setWakeCountdown((prev) =>
        prev.left > 0
          ? { left: prev.left - 1, extra: 0 }
          : { left: 0, extra: prev.extra + 1 }
      );
    }, 1000);
    return () => clearInterval(intervalId);
  }, [serverWakePhase]);

  // Initialize global socket connection once nickname is known (stays alive across tabs & room join/leave)
  useEffect(() => {
    if (!hasNickname) return;

    // Connect to configured remote Render host, LAN server, or current origin
    const targetSocketUrl = getSocketServerUrl();
    const socketOpts = {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 25,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 4000,
      timeout: 45000,
    };
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = targetSocketUrl
      ? io(targetSocketUrl, socketOpts)
      : io(socketOpts);

    socketRef.current = socket;
    setSocketInstance(socket);
    wakeTriggerRef.current?.();

    let pingTimeouts: ReturnType<typeof setTimeout>[] = [];
    let pingInterval: ReturnType<typeof setInterval> | null = null;

    const sendTimePing = () => {
      if (socket.connected) {
        socket.emit('sync:time_ping', { clientSentAt: Date.now() });
      }
    };

    socket.on('connect', () => {
      setIsConnected(true);
      if (socket.id) {
        setSocketId(socket.id);
      }

      // Register in app-wide presence & global chat/P2P lobby
      socket.emit('app:register', {
        nickname: nicknameRef.current,
        networkMode: networkModeRef.current,
        activeTab: activeAppTabRef.current,
      });

      // Rejoin active video room if one is open (or pending LAN video join)
      if (roomIdRef.current) {
        if (roomIdRef.current.startsWith('lan-')) {
          socket.emit('room:join_lan', {
            nickname: nicknameRef.current,
            hostToken: hostTokenRef.current || undefined,
          });
        } else {
          socket.emit('room:join', {
            roomId: roomIdRef.current,
            nickname: nicknameRef.current,
            hostToken: hostTokenRef.current || undefined,
          });
        }
      } else if (pendingLanVideoJoinRef.current) {
        socket.emit('room:join_lan', {
          nickname: nicknameRef.current,
          hostToken: hostTokenRef.current || undefined,
        });
      }

      // Rejoin active Messenger room or YouTube Beta room after reconnect
      if (chatRoomSessionRef.current) {
        if (chatRoomSessionRef.current.isLan) {
          socket.emit('chat_room:join_lan');
        } else if (chatRoomSessionRef.current.code) {
          socket.emit('chat_room:join', { code: chatRoomSessionRef.current.code });
        }
      }
      if (ytRoomCodeRef.current) {
        socket.emit('yt_room:join', { code: ytRoomCodeRef.current });
      }

      // Calibrate clock offset against server time (3 quick probes + periodic refresh)
      bestClockRttRef.current = Infinity;
      pingTimeouts.forEach(clearTimeout);
      pingTimeouts = [
        setTimeout(sendTimePing, 50),
        setTimeout(sendTimePing, 450),
        setTimeout(sendTimePing, 950),
      ];
      if (pingInterval) clearInterval(pingInterval);
      pingInterval = setInterval(sendTimePing, 60000);
    });

    socket.on('sync:time_pong', ({ clientSentAt, serverTime }) => {
      const receivedAt = Date.now();
      const rtt = Math.max(0, receivedAt - clientSentAt);
      if (bestClockRttRef.current === Infinity || rtt <= bestClockRttRef.current * 1.25) {
        if (rtt < bestClockRttRef.current) {
          bestClockRttRef.current = rtt;
        }
        const estimatedServerNow = serverTime + rtt / 2;
        setClockOffsetMs(Math.round(estimatedServerNow - receivedAt));
      }
    });

    socket.on('connect_error', () => {
      wakeTriggerRef.current?.();
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
      lastEmittedLocalStateRef.current = '';
      wakeTriggerRef.current?.();
    });

    // App-wide presence & LAN group initialization
    socket.on('app:init', ({ users: initUsers, selfLanGroupHash: lanHash }) => {
      if (socket.id) setSocketId(socket.id);
      setSelfLanGroupHash(lanHash || '');
      setOnlineAppUsers(initUsers || []);
    });

    socket.on('app:users_updated', ({ users: updatedUsers }) => {
      setOnlineAppUsers(updatedUsers || []);
    });

    socket.on('chat_room:joined', ({ roomKey, code, isLan, history, users }) => {
      setChatRoomSession({ roomKey, code, isLan });
      setChatRoomUsers(users || []);
      seenGlobalChatIdsRef.current = new Set((history || []).map((m) => m.id));
      setGlobalChatMessages((history || []).slice(-100));
    });

    socket.on('chat_room:left', () => {
      setChatRoomSession(null);
      setChatRoomUsers([]);
      seenGlobalChatIdsRef.current.clear();
      setGlobalChatMessages([]);
    });

    socket.on('chat_room:users_updated', ({ users }) => {
      setChatRoomUsers(users || []);
    });

    // Beta YouTube Watch Together room listeners
    socket.on('yt_room:joined', ({ state }) => {
      if (ytCreateTimerRef.current) {
        clearTimeout(ytCreateTimerRef.current);
        ytCreateTimerRef.current = null;
      }
      setIsCreatingYtRoom(false);
      setYtRoomState(state);
    });

    socket.on('yt_room:left', () => {
      if (ytCreateTimerRef.current) {
        clearTimeout(ytCreateTimerRef.current);
        ytCreateTimerRef.current = null;
      }
      setIsCreatingYtRoom(false);
      setYtRoomState(null);
    });

    socket.on('yt_room:users_updated', ({ users }) => {
      setYtRoomState((prev) => (prev ? { ...prev, users: users || [] } : prev));
    });

    socket.on('yt_room:playlist_updated', ({ playlist, currentTrackIndex }) => {
      setYtRoomState((prev) => (prev ? { ...prev, playlist, currentTrackIndex } : prev));
    });

    socket.on('yt_room:sync_play', ({ currentTime, serverTimestamp }) => {
      setYtRoomState((prev) =>
        prev
          ? {
              ...prev,
              adWaitUsers: [],
              playbackState: {
                isPlaying: true,
                currentTime,
                lastUpdatedServerTime: serverTimestamp,
              },
            }
          : prev
      );
    });

    socket.on('yt_room:ad_wait_updated', ({ waitingUsers }) => {
      setYtRoomState((prev) =>
        prev ? { ...prev, adWaitUsers: waitingUsers || [] } : prev
      );
    });

    socket.on('yt_room:sync_pause', ({ currentTime }) => {
      setYtRoomState((prev) =>
        prev
          ? {
              ...prev,
              playbackState: {
                ...prev.playbackState,
                isPlaying: false,
                currentTime,
                lastUpdatedServerTime: Date.now(),
              },
            }
          : prev
      );
    });

    socket.on('yt_room:sync_seek', ({ targetTime, serverTimestamp }) => {
      setYtRoomState((prev) =>
        prev
          ? {
              ...prev,
              playbackState: {
                ...prev.playbackState,
                currentTime: targetTime,
                lastUpdatedServerTime: serverTimestamp,
              },
            }
          : prev
      );
    });

    socket.on('yt_room:chat_message', (message: ChatMessage) => {
      setYtRoomState((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === message.id)) return prev;
        return {
          ...prev,
          messages: [...prev.messages, message].slice(-100),
        };
      });
      if (message.type !== 'system' && message.userId !== socket.id) {
        if (activeAppTabRef.current !== 'beta' || betaSideTabRef.current !== 'chat') {
          setUnreadBetaChatCount((c) => c + 1);
        }
        if (chatSoundEnabledRef.current) {
          playChatNotificationSound();
        }
      }
    });

    socket.on('yt_room:chat_deleted', ({ messageId }) => {
      setYtRoomState((prev) =>
        prev ? { ...prev, messages: prev.messages.filter((m) => m.id !== messageId) } : prev
      );
    });

    socket.on('global_chat:message', (message: ChatMessage) => {
      if (seenGlobalChatIdsRef.current.has(message.id)) return;
      seenGlobalChatIdsRef.current.add(message.id);
      if (seenGlobalChatIdsRef.current.size > 200) {
        const oldest = seenGlobalChatIdsRef.current.values().next().value;
        if (oldest) seenGlobalChatIdsRef.current.delete(oldest);
      }
      setGlobalChatMessages((prev) => [...prev, message].slice(-100));

      if (
        chatSoundEnabledRef.current &&
        message.type !== 'system' &&
        message.userId !== socket.id
      ) {
        playChatNotificationSound();
      }
      if (activeAppTabRef.current !== 'chat' && message.userId !== socket.id) {
        setGlobalChatUnread((cnt) => cnt + 1);
      }
    });

    socket.on('global_chat:deleted', ({ messageId }) => {
      setGlobalChatMessages((prev) => prev.filter((m) => m.id !== messageId));
    });

    socket.on('global_chat:media_pruned', ({ deletedMediaIds }) => {
      const deletedSet = new Set(deletedMediaIds);
      setGlobalChatMessages((prev) =>
        prev.map((m) =>
          m.media && deletedSet.has(m.media.id)
            ? { ...m, media: { ...m.media, expired: true } }
            : m
        )
      );
    });

    // Room initial state
    socket.on('room:init_state', (state: RoomState) => {
      pendingLanVideoJoinRef.current = false;
      setIsJoiningLanVideo(false);
      if (state.roomId && state.roomId !== roomIdRef.current) {
        setRoomId(state.roomId);
      }
      setRoomState(state);
      setCinema3dRoom(state.cinema3dRoom ?? null);
      setCinema3dRoomFull(null);
      setRoomUploadProgress(state.activeUpload || null);
      if (state.playbackState.isSystemPausedForBuffering) {
        const waiting = Object.values(state.users)
          .filter((u) => u.isBuffering)
          .map((u) => u.nickname);
        setBufferingUsers(waiting);
      } else {
        setBufferingUsers([]);
      }
    });

    // User joined
    socket.on('room:user_joined', (user: User) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [user.id]: user,
          },
        };
      });
    });

    // User left
    socket.on('room:user_left', ({ userId, newHostId }) => {
      setTypingUsers((prev) => {
        if (!prev[userId]) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      setRoomState((prev) => {
        if (!prev) return prev;
        const newUsers = { ...prev.users };
        delete newUsers[userId];
        return {
          ...prev,
          hostId: newHostId || prev.hostId,
          users: newUsers,
        };
      });
    });

    // User nickname updated in lobby
    socket.on('room:user_updated', ({ userId, nickname: updatedNick }) => {
      setRoomState((prev) => {
        if (!prev || !prev.users[userId]) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [userId]: {
              ...prev.users[userId],
              nickname: updatedNick,
            },
          },
        };
      });
    });

    // User prefix updated (by any room participant)
    socket.on('room:user_prefix_updated', ({ userId, prefix }) => {
      setRoomState((prev) => {
        if (!prev || !prev.users[userId]) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [userId]: {
              ...prev.users[userId],
              prefix: prefix || undefined,
            },
          },
        };
      });
    });

    // User local file readiness updated
    socket.on('room:user_local_state', ({ userId, readyTrackIds, mismatchTrackIds }) => {
      setRoomState((prev) => {
        if (!prev || !prev.users[userId]) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [userId]: {
              ...prev.users[userId],
              localReadyTrackIds: readyTrackIds,
              localMismatchTrackIds: mismatchTrackIds,
            },
          },
        };
      });
    });

    // User P2P seeding availability updated
    socket.on('room:user_p2p_state', ({ userId, seedTrackIds }) => {
      setRoomState((prev) => {
        if (!prev || !prev.users[userId]) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [userId]: {
              ...prev.users[userId],
              p2pSeedTrackIds: seedTrackIds,
            },
          },
        };
      });
    });

    // Collaborative video drawing strokes (forwarded directly to canvas refs without React re-renders)
    socket.on('draw:points', (packet) => {
      drawSubscribersRef.current.forEach((cb) => cb(packet));
    });

    // Host changed
    socket.on('room:host_changed', ({ hostId }) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const updatedUsers = { ...prev.users };
        Object.keys(updatedUsers).forEach((id) => {
          updatedUsers[id] = { ...updatedUsers[id], isHost: id === hostId };
        });
        return {
          ...prev,
          hostId,
          users: updatedUsers,
        };
      });
    });

    // Sync play
    socket.on('sync:play', ({ currentTime, serverTimestamp }) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          playbackState: {
            isPlaying: true,
            currentTime,
            lastUpdatedServerTime: serverTimestamp,
            isSystemPausedForBuffering: false,
          },
        };
      });
      setBufferingUsers([]);
    });

    // Sync pause
    socket.on('sync:pause', ({ currentTime }) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          playbackState: {
            ...prev.playbackState,
            isPlaying: false,
            currentTime,
            lastUpdatedServerTime: Date.now(),
          },
        };
      });
    });

    // Sync seek
    socket.on('sync:seek', ({ targetTime }) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          playbackState: {
            ...prev.playbackState,
            currentTime: targetTime,
            lastUpdatedServerTime: Date.now(),
          },
        };
      });
    });

    // Smart Buffering Wait
    socket.on('sync:buffering_wait', ({ waitingForUsers }) => {
      setBufferingUsers(waitingForUsers);
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          playbackState: {
            ...prev.playbackState,
            isPlaying: false,
            isSystemPausedForBuffering: true,
          },
        };
      });
    });

    // Smart Buffering Resolved
    socket.on('sync:buffering_resolved', () => {
      setBufferingUsers([]);
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          playbackState: {
            ...prev.playbackState,
            isSystemPausedForBuffering: false,
          },
        };
      });
    });

    // Playlist updated
    socket.on('playlist:updated', ({ playlist, currentTrackIndex }) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          playlist,
          currentTrackIndex,
        };
      });
    });

    // Real-time tracking of what second each user is watching
    socket.on('users:progress', ({ userId, currentTime }) => {
      setRoomState((prev) => {
        if (!prev || !prev.users[userId]) return prev;
        return {
          ...prev,
          users: {
            ...prev.users,
            [userId]: {
              ...prev.users[userId],
              currentTime,
            },
          },
        };
      });
    });

    const typingTimers: Record<string, ReturnType<typeof setTimeout>> = {};

    // Chat message received (deduplicated & capped at 250 messages in memory)
    socket.on('chat:message', (message: ChatMessage) => {
      if (seenMessageIdsRef.current.has(message.id)) return;
      seenMessageIdsRef.current.add(message.id);
      if (seenMessageIdsRef.current.size > 400) {
        const oldest = seenMessageIdsRef.current.values().next().value;
        if (oldest) seenMessageIdsRef.current.delete(oldest);
      }

      setMessages((prev) => [...prev, message].slice(-250));

      if (
        chatSoundEnabledRef.current &&
        message.type !== 'system' &&
        message.userId !== socket.id
      ) {
        playChatNotificationSound();
      }

      if (message.type === 'message') {
        if (typingTimers[message.userId]) {
          clearTimeout(typingTimers[message.userId]);
          delete typingTimers[message.userId];
        }
        setTypingUsers((prev) => {
          if (!prev[message.userId]) return prev;
          const next = { ...prev };
          delete next[message.userId];
          return next;
        });
      }

      // Trigger Danmaku item on 4 dedicated bottom lanes to prevent text collisions (mask spoilers)
      if ((message.type === 'message' || message.type === 'action') && message.text) {
        const maskedDanmakuText = message.text.replace(/\|\|[\s\S]+?\|\|/g, '[спойлер]');
        const lanes = [69, 75, 81, 87];
        const now = Date.now();
        let chosenIdx = -1;
        for (let offset = 0; offset < lanes.length; offset++) {
          const idx = (danmakuNextLaneRef.current + offset) % lanes.length;
          if (danmakuLaneExpiryRef.current[idx] <= now) {
            chosenIdx = idx;
            break;
          }
        }
        if (chosenIdx === -1) {
          chosenIdx = danmakuNextLaneRef.current;
        }
        danmakuLaneExpiryRef.current[chosenIdx] = now + 2200;
        danmakuNextLaneRef.current = (chosenIdx + 1) % lanes.length;

        const danmaku: DanmakuItem = {
          ...message,
          text: maskedDanmakuText,
          topPercent: lanes[chosenIdx],
        };
        setDanmakuItems((prev) => [...prev, danmaku]);

        // Auto remove danmaku after 7 seconds
        const timerId = setTimeout(() => {
          danmakuTimersRef.current.delete(timerId);
          setDanmakuItems((prev) => prev.filter((item) => item.id !== danmaku.id));
        }, 7000);
        danmakuTimersRef.current.add(timerId);
      }

      // Increment unread count if chat tab not currently open
      setActiveTab((currentTab) => {
        if (currentTab !== 'chat') {
          setUnreadChatCount((cnt) => cnt + 1);
        }
        return currentTab;
      });
    });

    // 3D Cinema Room state & real-time events
    socket.on('cinema3d:room_updated', ({ room, participants }) => {
      if (cinema3dCreateAckTimerRef.current) {
        clearTimeout(cinema3dCreateAckTimerRef.current);
        cinema3dCreateAckTimerRef.current = null;
      }
      setCinema3dRoom(room ?? null);
      setCinema3dParticipants(participants || {});
      setCinema3dRoomFull(null);
      if (!room) {
        setLatestCinema3DAction(null);
      } else if (
        is3DCinemaOpenRef.current &&
        Object.keys(participants || {}).length === 0
      ) {
        // Server just reset/created the room while we are in the 3D tab -> join immediately
        socket.emit('cinema3d:join', { avatar: loadCinema3DAvatar() });
      }
    });

    socket.on('cinema3d:state', (payload) => {
      if (payload && 'room' in payload) {
        setCinema3dRoom(payload.room ?? null);
        if (!payload.room) setCinema3dRoomFull(null);
      }
      setCinema3dParticipants(payload?.participants || {});
    });

    socket.on('cinema3d:room_full', ({ roomType, maxSeats }) => {
      const meta = getCinema3DRoomMeta(roomType);
      setCinema3dRoomFull({ roomName: meta.name, maxSeats });
    });

    socket.on('cinema3d:participant_updated', ({ userId, participant }) => {
      setCinema3dParticipants((prev) => ({ ...prev, [userId]: participant }));
    });

    socket.on('cinema3d:participant_left', ({ userId }) => {
      setCinema3dParticipants((prev) => {
        if (!prev[userId]) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    });

    socket.on('cinema3d:head_look', ({ userId, yaw, pitch }) => {
      setCinema3dParticipants((prev) => {
        const cur = prev[userId];
        if (!cur) return prev;
        return {
          ...prev,
          [userId]: { ...cur, headYaw: yaw, headPitch: pitch },
        };
      });
    });

    socket.on('cinema3d:action_event', (event) => {
      setLatestCinema3DAction(event);
    });

    // Chat message edited by author
    socket.on('chat:edited', ({ messageId, text, editedAt }) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id === messageId) {
            return { ...m, text, editedAt };
          }
          if (m.replyTo && m.replyTo.id === messageId) {
            return {
              ...m,
              replyTo: { ...m.replyTo, text: text.slice(0, 120) },
            };
          }
          return m;
        })
      );
      const maskedDanmakuText = text.replace(/\|\|[\s\S]+?\|\|/g, '[спойлер]');
      setDanmakuItems((prev) =>
        prev.map((item) =>
          item.id === messageId ? { ...item, text: maskedDanmakuText, editedAt } : item
        )
      );
    });

    // Chat message deleted by author
    socket.on('chat:deleted', ({ messageId }) => {
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      setDanmakuItems((prev) => prev.filter((item) => item.id !== messageId));
    });

    // Ready Check updates ("Все на месте? 🍿")
    socket.on('room:ready_check_updated', (readyCheck) => {
      setRoomState((prev) => (prev ? { ...prev, readyCheck } : prev));
    });

    // Pinned host message updates
    socket.on('chat:pinned_updated', (pinnedMessage) => {
      setRoomState((prev) => (prev ? { ...prev, pinnedMessage } : prev));
    });

    // Room-wide video upload progress badge
    socket.on('upload:progress', (progress) => {
      setRoomUploadProgress(progress);
    });

    // Typing indicator
    socket.on('chat:typing', ({ userId, nickname: typerNick, isTyping }) => {
      if (typingTimers[userId]) {
        clearTimeout(typingTimers[userId]);
        delete typingTimers[userId];
      }
      if (!isTyping) {
        setTypingUsers((prev) => {
          if (!prev[userId]) return prev;
          const next = { ...prev };
          delete next[userId];
          return next;
        });
        return;
      }

      setTypingUsers((prev) => ({ ...prev, [userId]: typerNick }));
      typingTimers[userId] = setTimeout(() => {
        delete typingTimers[userId];
        setTypingUsers((prev) => {
          if (!prev[userId]) return prev;
          const next = { ...prev };
          delete next[userId];
          return next;
        });
      }, 3500);
    });

    // Small floating emoji reaction over video (max 5 active per room)
    socket.on('chat:floating_emoji', (item: FloatingEmojiItem) => {
      setFloatingEmojis((prev) => [...prev, item].slice(-5));
      const timerId = setTimeout(() => {
        emojiTimersRef.current.delete(timerId);
        setFloatingEmojis((prev) => prev.filter((f) => f.id !== item.id));
      }, 2500);
      emojiTimersRef.current.add(timerId);
    });

    // Old chat media deleted due to 100 MB FIFO room limit
    socket.on('chat:media_pruned', ({ deletedMediaIds }) => {
      const deletedSet = new Set(deletedMediaIds);
      setMessages((prev) =>
        prev.map((m) =>
          m.media && deletedSet.has(m.media.id)
            ? { ...m, media: { ...m.media, expired: true } }
            : m
        )
      );
    });

    // Server error notification
    socket.on('error:notification', ({ message }) => {
      if (ytCreateTimerRef.current) {
        clearTimeout(ytCreateTimerRef.current);
        ytCreateTimerRef.current = null;
      }
      setIsCreatingYtRoom(false);
      if (message) showAppNotice(message, 'error');
    });

    // Room closed by host or empty (Item 4)
    socket.on('room:closed', ({ reason }) => {
      showAppNotice(reason || 'Комната была закрыта. Все файлы и данные удалены.', 'info');
      handleLeaveRoom();
    });

    return () => {
      if (ytCreateTimerRef.current) {
        clearTimeout(ytCreateTimerRef.current);
        ytCreateTimerRef.current = null;
      }
      if (cinema3dCreateAckTimerRef.current) {
        clearTimeout(cinema3dCreateAckTimerRef.current);
        cinema3dCreateAckTimerRef.current = null;
      }
      setIsCreatingYtRoom(false);
      pingTimeouts.forEach(clearTimeout);
      if (pingInterval) clearInterval(pingInterval);
      Object.values(typingTimers).forEach(clearTimeout);
      clearOverlayTimers();
      socket.disconnect();
      socketRef.current = null;
      setSocketInstance(null);
      setIsConnected(false);
      setOnlineAppUsers([]);
      setSelfLanGroupHash('');
    };
  }, [hasNickname, serverConfig.activeServerUrl, showAppNotice, clearOverlayTimers]);

  // Keep server app presence metadata synced when user switches tab, Host/LAN mode, or nickname
  useEffect(() => {
    if (!isConnected || !socketRef.current) return;
    socketRef.current.emit('app:update_state', {
      activeTab: activeAppTab,
      networkMode: serverConfig.networkMode,
      nickname,
    });
  }, [isConnected, activeAppTab, serverConfig.networkMode, nickname]);

  // Create room flow via HTTP API (with cold-start wake-up countdown & generous timeout)
  const handleCreateRoom = async (nick: string) => {
    if (isCreatingRoom) return;
    setIsCreatingRoom(true);
    setNickname(nick);
    wakeTriggerRef.current?.();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 80000);

    try {
      const res = await fetch(resolveServerUrl('/api/rooms/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: nick }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.roomId) {
        setServerWakePhase('online');
        setAppNotice(null);
        setHostToken(data.hostToken);
        sessionStorage.setItem('watchparty_host_token', data.hostToken);
        setRoomId(data.roomId);
        setActiveAppTab('video');
        window.history.pushState({}, '', `?room=${data.roomId}`);
        if (socketRef.current?.connected) {
          socketRef.current.emit('room:join', {
            roomId: data.roomId,
            nickname: nick,
            hostToken: data.hostToken || undefined,
          });
        }
      } else {
        throw new Error('Room ID missing');
      }
    } catch (err) {
      console.error('Error creating room:', err);
      showAppNotice(
        'Сервер пока не ответил — возможно, он ещё запускается. Попробуйте ещё раз через пару секунд.',
        'error'
      );
    } finally {
      clearTimeout(timeoutId);
      setIsCreatingRoom(false);
    }
  };

  // Execute QR / URL deep-link auto-join once connected with nickname
  useEffect(() => {
    const pending = pendingDeepLinkRef.current;
    const sock = socketRef.current;
    if (!pending || !isConnected || !hasNickname || !sock?.connected) return;

    if (pending.kind === 'chat') {
      if (serverConfig.networkMode !== 'host') {
        setNetworkConnectionMode('host');
        return;
      }
      pendingDeepLinkRef.current = null;
      setActiveAppTab('chat');
      sock.emit('chat_room:join', { code: pending.code });
    } else if (pending.kind === 'beta') {
      pendingDeepLinkRef.current = null;
      setActiveAppTab('beta');
      sock.emit('yt_room:join', { code: pending.code });
    } else if (pending.kind === 'video') {
      pendingDeepLinkRef.current = null;
      setActiveAppTab('video');
      setRoomId(pending.code);
      sock.emit('room:join', {
        roomId: pending.code,
        nickname: nicknameRef.current,
        hostToken: hostTokenRef.current || undefined,
      });
    }
  }, [isConnected, hasNickname, serverConfig.networkMode]);

  // Auto-enter LAN Messenger without code when in LAN mode; exit LAN session if switched back to Host mode
  useEffect(() => {
    const sock = socketRef.current;
    if (!isConnected || !sock) return;

    if (serverConfig.networkMode === 'lan') {
      if (activeAppTab === 'chat' && (!chatRoomSession || !chatRoomSession.isLan)) {
        sock.emit('chat_room:join_lan');
      }
    } else if (chatRoomSession?.isLan) {
      sock.emit('chat_room:leave');
    }
  }, [isConnected, serverConfig.networkMode, activeAppTab, chatRoomSession]);

  // Join room flow (4-digit code or invite URL)
  const handleJoinRoom = (rId: string, nick: string) => {
    setAppNotice(null);
    pendingLanVideoJoinRef.current = false;
    pendingDeepLinkRef.current = null;
    setIsJoiningLanVideo(false);
    setNickname(nick);
    setRoomId(rId);
    setActiveAppTab('video');
    window.history.pushState({}, '', `?room=${rId}`);
    if (!isConnectedRef.current) {
      wakeTriggerRef.current?.();
    }
    if (socketRef.current?.connected) {
      socketRef.current.emit('room:join', {
        roomId: rId,
        nickname: nick,
        hostToken: hostTokenRef.current || undefined,
      });
    }
  };

  // Join shared Wi-Fi video room without code (LAN mode)
  const handleJoinLanVideoRoom = (nick: string) => {
    setAppNotice(null);
    setNickname(nick);
    setActiveAppTab('video');
    pendingLanVideoJoinRef.current = true;
    setIsJoiningLanVideo(true);
    if (!isConnectedRef.current) {
      wakeTriggerRef.current?.();
    }
    if (socketRef.current?.connected) {
      socketRef.current.emit('room:join_lan', {
        nickname: nick,
        hostToken: hostTokenRef.current || undefined,
      });
    }
  };

  const handleCreateChatCodeRoom = useCallback(() => {
    socketRef.current?.emit('chat_room:create');
  }, []);

  const handleJoinChatCodeRoom = useCallback((code: string) => {
    socketRef.current?.emit('chat_room:join', { code });
  }, []);

  const handleLeaveChatRoom = useCallback(() => {
    socketRef.current?.emit('chat_room:leave');
  }, []);

  // YouTube Beta room handlers
  const handleCreateYtRoom = useCallback(() => {
    const sock = socketRef.current;
    if (!sock?.connected) {
      showAppNotice('Нет подключения к серверу. Подождите пару секунд.', 'error');
      return;
    }
    setIsCreatingYtRoom(true);
    if (ytCreateTimerRef.current) clearTimeout(ytCreateTimerRef.current);
    ytCreateTimerRef.current = setTimeout(() => {
      ytCreateTimerRef.current = null;
      setIsCreatingYtRoom(false);
      showAppNotice(
        'Сервер не ответил на создание YouTube-комнаты. Проверьте выбранный сервер в настройках или обновите хост.',
        'error'
      );
    }, 5000);
    sock.emit('yt_room:create');
  }, [showAppNotice]);

  const handleJoinYtRoom = useCallback(
    (code: string) => {
      const sock = socketRef.current;
      if (!sock?.connected) {
        showAppNotice('Нет подключения к серверу. Подождите пару секунд.', 'error');
        return;
      }
      setIsCreatingYtRoom(true);
      if (ytCreateTimerRef.current) clearTimeout(ytCreateTimerRef.current);
      ytCreateTimerRef.current = setTimeout(() => {
        ytCreateTimerRef.current = null;
        setIsCreatingYtRoom(false);
        showAppNotice(
          'Сервер не ответил на вход в YouTube-комнату. Проверьте выбранный сервер в настройках или обновите хост.',
          'error'
        );
      }, 5000);
      sock.emit('yt_room:join', { code });
    },
    [showAppNotice]
  );

  const handleLeaveYtRoom = useCallback(() => {
    if (ytCreateTimerRef.current) {
      clearTimeout(ytCreateTimerRef.current);
      ytCreateTimerRef.current = null;
    }
    setIsCreatingYtRoom(false);
    socketRef.current?.emit('yt_room:leave');
    setYtRoomState(null);
  }, []);

  const handleAddYtTrack = useCallback(
    (
      videoId: string,
      title?: string,
      author?: string,
      playNow?: boolean,
      provider?: 'youtube' | 'rutube',
      thumbnailUrl?: string
    ) => {
      socketRef.current?.emit('yt_room:add_track', {
        videoId,
        title,
        author,
        playNow,
        provider,
        thumbnailUrl,
      });
    },
    []
  );

  const handleChangeYtTrack = useCallback((trackIndex: number) => {
    socketRef.current?.emit('yt_room:change_track', { trackIndex });
  }, []);

  const handleDeleteYtTrack = useCallback((trackId: string) => {
    socketRef.current?.emit('yt_room:delete_track', { trackId });
  }, []);

  const handleYtPlay = useCallback((currentTime: number) => {
    const serverNow = Date.now() + clockOffsetMsRef.current;
    setYtRoomState((prev) =>
      prev
        ? {
            ...prev,
            playbackState: {
              isPlaying: true,
              currentTime,
              lastUpdatedServerTime: serverNow,
            },
          }
        : prev
    );
    socketRef.current?.emit('yt_room:play', { currentTime });
  }, []);

  const handleYtPause = useCallback((currentTime: number) => {
    const serverNow = Date.now() + clockOffsetMsRef.current;
    setYtRoomState((prev) =>
      prev
        ? {
            ...prev,
            playbackState: {
              ...prev.playbackState,
              isPlaying: false,
              currentTime,
              lastUpdatedServerTime: serverNow,
            },
          }
        : prev
    );
    socketRef.current?.emit('yt_room:pause', { currentTime });
  }, []);

  const handleYtSeek = useCallback((targetTime: number) => {
    const serverNow = Date.now() + clockOffsetMsRef.current;
    setYtRoomState((prev) =>
      prev
        ? {
            ...prev,
            playbackState: {
              ...prev.playbackState,
              currentTime: targetTime,
              lastUpdatedServerTime: serverNow,
            },
          }
        : prev
    );
    socketRef.current?.emit('yt_room:seek', { targetTime });
  }, []);

  const handleYtAdState = useCallback((active: boolean, currentTime?: number) => {
    socketRef.current?.emit('yt_room:ad_state', { active, currentTime });
  }, []);

  const handleYtSendChat = useCallback(
    (text: string, replyTo?: ChatReplyRef, stickerId?: string) => {
      socketRef.current?.emit('yt_room:chat_send', { text, replyTo, stickerId });
    },
    []
  );

  const handleYtDeleteChat = useCallback((messageId: string) => {
    socketRef.current?.emit('yt_room:chat_delete', { messageId });
  }, []);

  const handleOpenQrInvite = useCallback((kind: InviteTargetKind, code: string) => {
    if (!code) return;
    setQrModal({ open: true, kind, code });
  }, []);

  // Leave video room flow (keeps global socket alive for Chat & P2P Media Exchange)
  const handleLeaveRoom = () => {
    pendingLanVideoJoinRef.current = false;
    setIsJoiningLanVideo(false);
    clearOverlayTimers();
    clearAllSessionMediaCaches();
    setLocalTrackUrls({});
    setLocalTrackMismatches({});
    setLocalLibrary([]);
    setLocalLibraryLabel(null);
    lastEmittedLocalStateRef.current = '';
    autoStartedP2PIdsRef.current.clear();
    resetP2PSwarm();
    const currentRId = roomIdRef.current;
    if (currentRId) {
      try {
        sessionStorage.removeItem(`watchparty_chat_${currentRId}`);
      } catch {}
    }
    loadedChatRoomRef.current = null;
    seenMessageIdsRef.current.clear();
    if (socketRef.current?.connected) {
      socketRef.current.emit('room:leave');
    }
    setRoomId(null);
    setRoomState(null);
    setMessages([]);
    setDanmakuItems([]);
    setFloatingEmojis([]);
    setRoomUploadProgress(null);
    setActiveTab('chat');
    setCinema3dRoom(null);
    setCinema3dRoomFull(null);
    setCinema3dParticipants({});
    setLatestCinema3DAction(null);
    window.history.pushState({}, '', window.location.pathname);
  };

  // Close room flow (Host purges all room files and users immediately - Item 4)
  const handleCloseRoom = useCallback(() => {
    socketRef.current?.emit('host:close_room');
    handleLeaveRoom();
  }, [clearOverlayTimers]);

  // Switch top-level App Tab (Video Watch, Global Chat, P2P Media Exchange)
  const handleSelectAppTab = useCallback((tab: AppRoomTab) => {
    setActiveAppTab(tab);
    if (tab === 'chat') {
      setGlobalChatUnread(0);
    }
  }, []);

  // Switch tab inside Video Watch room sidebar and reset unread
  const handleSelectTab = (tab: 'chat' | 'playlist' | 'participants' | 'cinema3d') => {
    setActiveTab(tab);
    if (tab === 'chat') {
      setUnreadChatCount(0);
    }
  };

  // Video player event callbacks
  const isHost = Boolean(roomState && socketId && roomState.hostId === socketId);

  const handlePlay = useCallback(
    (currentTime: number) => {
      socketRef.current?.emit('host:play', { currentTime });
    },
    []
  );

  const handlePause = useCallback(
    (currentTime: number) => {
      socketRef.current?.emit('host:pause', { currentTime });
    },
    []
  );

  const handleSeek = useCallback(
    (targetTime: number) => {
      socketRef.current?.emit('host:seek', { targetTime });
    },
    []
  );

  const handleForcePlay = useCallback(() => {
    socketRef.current?.emit('host:force_play');
  }, []);

  const handleBufferingStart = useCallback(() => {
    socketRef.current?.emit('client:buffering_start');
  }, []);

  const handleBufferingEnd = useCallback(() => {
    socketRef.current?.emit('client:buffering_end');
  }, []);

  const handleTrackEnded = useCallback(() => {
    if (!roomState) return;
    if (roomState.currentTrackIndex < roomState.playlist.length - 1) {
      socketRef.current?.emit('host:change_track', {
        trackIndex: roomState.currentTrackIndex + 1,
      });
    }
  }, [roomState]);

  const handleChangeTrack = useCallback((trackIndex: number) => {
    socketRef.current?.emit('host:change_track', { trackIndex });
  }, []);

  const handleReorderPlaylist = useCallback((newOrderIds: string[]) => {
    socketRef.current?.emit('host:reorder_playlist', { newOrderIds });
  }, []);

  const handleRegisterLocalTrack = useCallback(
    (fileId: string, file: File) => {
      const blobUrl = registerLocalTrackFile(fileId, file);
      setLocalTrackUrls((prev) => ({ ...prev, [fileId]: blobUrl }));
      registerP2PSourceFile(fileId, file);
    },
    [registerP2PSourceFile]
  );

  const handleRevokeLocalTrack = useCallback(
    (fileId: string) => {
      revokeLocalTrackUrl(fileId);
      unregisterP2PSourceFile(fileId);
      setLocalTrackUrls((prev) => {
        if (!prev[fileId]) return prev;
        const next = { ...prev };
        delete next[fileId];
        return next;
      });
      setLocalTrackMismatches((prev) => {
        if (!prev[fileId]) return prev;
        const next = { ...prev };
        delete next[fileId];
        return next;
      });
    },
    [unregisterP2PSourceFile]
  );

  const bindFileToTrack = useCallback(
    async (track: PlaylistItem, file: File) => {
      const blobUrl = registerLocalTrackFile(track.id, file, true);
      setLocalTrackUrls((prev) => ({ ...prev, [track.id]: blobUrl }));
      registerP2PSourceFile(track.id, file);

      const fp = await computeFastFileFingerprint(file);
      let mismatchReason: string | null = null;

      if (track.size > 0 && file.size !== track.size) {
        mismatchReason = `Размер файла (${formatBytes(file.size)}) отличается от хоста (${formatBytes(track.size)})`;
      } else if (track.fingerprint && fp !== track.fingerprint) {
        mismatchReason = 'Содержимое файла отличается от версии хоста — возможен сдвиг тайминга';
      }

      setLocalTrackMismatches((prev) => {
        const next = { ...prev };
        if (mismatchReason) {
          next[track.id] = mismatchReason;
        } else {
          delete next[track.id];
        }
        return next;
      });
    },
    [registerP2PSourceFile]
  );

  const ingestLocalLibraryFiles = useCallback(
    (rawFiles: File[], label?: string) => {
      const videoFiles = rawFiles.filter(isVideoLikeFile);
      if (videoFiles.length === 0) {
        showAppNotice('В выбранных файлах не найдено подходящих видеофайлов.', 'info');
        return;
      }

      setLocalLibrary((prev) => {
        const byKey = new Map<string, LocalLibraryFile>();
        for (const item of prev) {
          byKey.set(`${item.name}__${item.size}`, item);
        }
        for (const file of videoFiles) {
          const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || undefined;
          byKey.set(`${file.name}__${file.size}`, {
            file,
            name: file.name,
            size: file.size,
            relativePath: relPath,
          });
        }
        return Array.from(byKey.values());
      });

      if (label) {
        setLocalLibraryLabel(label);
      } else {
        setLocalLibraryLabel(`Выбрано файлов: ${videoFiles.length}`);
      }
    },
    [showAppNotice]
  );

  // Automatically match room playlist items against user's chosen folder/files
  useEffect(() => {
    const playlist = roomState?.playlist;
    if (!playlist || playlist.length === 0 || localLibrary.length === 0) return;

    let cancelled = false;

    const runAutoMatch = async () => {
      const updatesUrls: Record<string, string> = {};
      const updatesMismatches: Record<string, string> = {};
      const clearMismatches: string[] = [];
      let newlyBoundCount = 0;

      for (const track of playlist) {
        if (localTrackUrlsRef.current[track.id]) continue;

        const match = findBestLocalMatch(track, localLibrary);
        if (!match) continue;

        if (!match.entry.fingerprint && match.entry.size === track.size && track.fingerprint) {
          match.entry.fingerprint = await computeFastFileFingerprint(match.entry.file);
        }
        if (cancelled) return;

        const blobUrl = registerLocalTrackFile(track.id, match.entry.file, true);
        updatesUrls[track.id] = blobUrl;
        registerP2PSourceFile(track.id, match.entry.file);
        newlyBoundCount++;

        if (!match.exactMatch || match.entry.size !== track.size) {
          updatesMismatches[track.id] = `Размер (${formatBytes(match.entry.size)}) отличается от хоста (${formatBytes(track.size)})`;
        } else if (track.fingerprint && match.entry.fingerprint && track.fingerprint !== match.entry.fingerprint) {
          updatesMismatches[track.id] = 'Версия файла отличается от копии хоста';
        } else {
          clearMismatches.push(track.id);
        }
      }

      if (cancelled || newlyBoundCount === 0) return;

      setLocalTrackUrls((prev) => ({ ...prev, ...updatesUrls }));
      setLocalTrackMismatches((prev) => {
        const next = { ...prev, ...updatesMismatches };
        for (const id of clearMismatches) delete next[id];
        return next;
      });
      showAppNotice(`Автоматически подключено локальных файлов: ${newlyBoundCount}`, 'info');
    };

    runAutoMatch();
    return () => {
      cancelled = true;
    };
  }, [roomState?.playlist, localLibrary, showAppNotice, registerP2PSourceFile]);

  // Broadcast local file readiness state to room participants (deduplicated to minimize socket traffic)
  useEffect(() => {
    if (!isConnected || !roomState?.playlist) return;

    const playlistIds = new Set(roomState.playlist.map((t) => t.id));
    const readyTrackIds = Object.keys(localTrackUrls)
      .filter((id) => playlistIds.has(id))
      .sort();
    const readySet = new Set(readyTrackIds);
    const mismatchTrackIds = Object.keys(localTrackMismatches)
      .filter((id) => readySet.has(id))
      .sort();

    const serialized = `${readyTrackIds.join(',')}::${mismatchTrackIds.join(',')}`;
    if (serialized === lastEmittedLocalStateRef.current) return;

    lastEmittedLocalStateRef.current = serialized;
    socketRef.current?.emit('client:local_ready_state', {
      readyTrackIds,
      mismatchTrackIds,
    });
  }, [isConnected, roomState?.playlist, localTrackUrls, localTrackMismatches]);

  const handlePickLocalFolder = useCallback(async () => {
    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<any>;
    };

    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'read' });
        const collected: File[] = [];

        const readDirRecursive = async (handle: any, depth: number) => {
          if (depth > 2 || collected.length >= 300) return;
          for await (const entry of handle.values()) {
            if (collected.length >= 300) break;
            if (entry.kind === 'file') {
              const f: File = await entry.getFile();
              if (isVideoLikeFile(f)) collected.push(f);
            } else if (entry.kind === 'directory' && depth < 2) {
              await readDirRecursive(entry, depth + 1);
            }
          }
        };

        await readDirRecursive(dirHandle, 0);
        ingestLocalLibraryFiles(collected, `Папка «${dirHandle.name}»`);
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        // Fallback to <input webkitdirectory> if File System Access API is blocked in iframe/browser
      }
    }

    if (folderInputRef.current) {
      folderInputRef.current.click();
    } else {
      multiFilesInputRef.current?.click();
    }
  }, [ingestLocalLibraryFiles]);

  const handlePickLocalFiles = useCallback(() => {
    multiFilesInputRef.current?.click();
  }, []);

  const handlePickLocalFileForTrack = useCallback((trackId: string) => {
    pendingTargetTrackIdRef.current = trackId;
    singleTrackFileInputRef.current?.click();
  }, []);

  const addZeroServerTracks = useCallback(
    async (filesInput: FileList | File[], mode: 'local' | 'p2p') => {
      const files = Array.from(filesInput).filter((f) => f.size > 0);
      if (files.length === 0) return;

      const prepared: Array<{
        id: string;
        originalName: string;
        size: number;
        mimeType: string;
        fingerprint: string;
      }> = [];

      const newUrls: Record<string, string> = {};
      const prefix = mode === 'p2p' ? 'p2p_' : 'loc_';

      for (const file of files.slice(0, 50)) {
        const id = `${prefix}${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
        const fp = await computeFastFileFingerprint(file);
        const blobUrl = registerLocalTrackFile(id, file, true);
        newUrls[id] = blobUrl;
        registerP2PSourceFile(id, file);
        prepared.push({
          id,
          originalName: file.name,
          size: file.size,
          mimeType: file.type || 'video/mp4',
          fingerprint: fp,
        });
      }

      setLocalTrackUrls((prev) => ({ ...prev, ...newUrls }));
      ingestLocalLibraryFiles(files);
      socketRef.current?.emit('host:add_local_tracks', { tracks: prepared, mode });
    },
    [ingestLocalLibraryFiles, registerP2PSourceFile]
  );

  const handleAddLocalTracks = useCallback(
    (filesInput: FileList | File[]) => addZeroServerTracks(filesInput, 'local'),
    [addZeroServerTracks]
  );

  const handleAddP2PTracks = useCallback(
    (filesInput: FileList | File[]) => addZeroServerTracks(filesInput, 'p2p'),
    [addZeroServerTracks]
  );

  const handleSaveP2PFile = useCallback(
    (trackId: string) => {
      const file = getP2PSourceFile(trackId);
      if (!file) return;
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
    [getP2PSourceFile]
  );

  const handleEmitDrawPoints = useCallback(
    (payload: { strokeId: string; color: string; points: DrawPointInput[] }) => {
      socketRef.current?.emit('draw:points', payload);
    },
    []
  );

  const subscribeRemoteDraw = useCallback(
    (cb: (packet: DrawStrokePacket) => void) => {
      drawSubscribersRef.current.add(cb);
      return () => {
        drawSubscribersRef.current.delete(cb);
      };
    },
    []
  );

  const handleDeleteTrack = useCallback((fileId: string) => {
    handleRevokeLocalTrack(fileId);
    socketRef.current?.emit('host:delete_track', { fileId });
  }, [handleRevokeLocalTrack]);

  const handleLocalMediaMessageSent = useCallback((message: ChatMessage) => {
    if (seenMessageIdsRef.current.has(message.id)) return;
    seenMessageIdsRef.current.add(message.id);
    setMessages((prev) => [...prev, message].slice(-250));
  }, []);

  const handleTransferHost = useCallback((newHostUserId: string) => {
    socketRef.current?.emit('host:transfer_host', { newHostUserId });
  }, []);

  // Clean lifecycle sync for entering/leaving the active 3D Cinema Room
  useEffect(() => {
    if (!is3DCinemaOpen || !cinema3dRoom) return;
    const savedAvatar = loadCinema3DAvatar();
    setCinema3dRoomFull(null);
    if (isConnected && socketRef.current?.connected) {
      socketRef.current.emit('cinema3d:join', { avatar: savedAvatar });
    }
    return () => {
      if (socketRef.current?.connected) {
        socketRef.current.emit('cinema3d:leave');
      }
      setLatestCinema3DAction(null);
      setCinema3dRoomFull(null);
    };
  }, [is3DCinemaOpen, isConnected, roomId, socketId, cinema3dRoom?.roomType]);

  const handleToggle3DMode = useCallback(() => {
    setActiveTab((prev) => (prev === 'cinema3d' ? 'chat' : 'cinema3d'));
  }, []);

  const handleJoin3DRoomFromChat = useCallback(() => {
    setActiveTab('cinema3d');
  }, []);

  const handleCinema3DCreateRoom = useCallback(
    (roomType: Cinema3DRoomType, theme: Cinema3DTheme) => {
      const selfId = socketId || socketRef.current?.id || 'local_self';
      const defaultSeat = roomType === 'cinema' ? 24 : 0;
      const savedAvatar = loadCinema3DAvatar();
      const optimisticSession: Cinema3DRoomSession = {
        roomType,
        theme,
        createdBy: selfId,
        createdByNickname: nicknameRef.current || 'Вы',
        createdAt: Date.now(),
      };

      setCinema3dRoomFull(null);
      setCinema3dRoom(optimisticSession);
      setCinema3dParticipants({
        [selfId]: {
          userId: selfId,
          seatIndex: defaultSeat,
          avatar: savedAvatar,
          headYaw: 0,
          headPitch: 0,
          pose: roomType === 'cabin' ? 'sit_chill' : undefined,
        },
      });

      if (cinema3dCreateAckTimerRef.current) {
        clearTimeout(cinema3dCreateAckTimerRef.current);
        cinema3dCreateAckTimerRef.current = null;
      }

      const sock = socketRef.current;
      if (sock?.connected) {
        sock.emit('cinema3d:create_room', { roomType, theme });
        cinema3dCreateAckTimerRef.current = setTimeout(() => {
          cinema3dCreateAckTimerRef.current = null;
          showAppNotice(
            '3D-комната открыта локально. Чтобы отправлять приглашение в чат и синхронизировать её, обновите сервер.',
            'info'
          );
        }, 1600);
      } else {
        showAppNotice('Нет связи с сервером — 3D-комната открыта локально.', 'info');
      }
    },
    [socketId, showAppNotice]
  );

  const handleCinema3DCloseRoom = useCallback(() => {
    if (cinema3dCreateAckTimerRef.current) {
      clearTimeout(cinema3dCreateAckTimerRef.current);
      cinema3dCreateAckTimerRef.current = null;
    }
    socketRef.current?.emit('cinema3d:close_room');
    setCinema3dRoom(null);
    setCinema3dParticipants({});
    setCinema3dRoomFull(null);
    setLatestCinema3DAction(null);
  }, []);

  const handleCinema3DSetTheme = useCallback((theme: Cinema3DTheme) => {
    setCinema3dRoom((prev) => (prev ? { ...prev, theme } : prev));
    socketRef.current?.emit('cinema3d:set_theme', { theme });
  }, []);

  const handleCinema3DSetPose = useCallback(
    (pose: Cinema3DPoseId) => {
      const selfId = socketId || socketRef.current?.id || 'local_self';
      setCinema3dParticipants((prev) => {
        const existing = prev[selfId] || {
          userId: selfId,
          seatIndex: 0,
          avatar: loadCinema3DAvatar(),
          headYaw: 0,
          headPitch: 0,
        };
        return { ...prev, [selfId]: { ...existing, pose } };
      });
      socketRef.current?.emit('cinema3d:set_pose', { pose });
    },
    [socketId]
  );

  const handleCinema3DSelectSeat = useCallback(
    (seatIndex: number) => {
      if (!cinema3dRoomRef.current || cinema3dRoomFullRef.current) return;
      const selfId = socketId || socketRef.current?.id || 'local_self';
      setCinema3dParticipants((prev) => {
        const existing = prev[selfId] || {
          userId: selfId,
          seatIndex,
          avatar: loadCinema3DAvatar(),
          headYaw: 0,
          headPitch: 0,
          pose: cinema3dRoomRef.current?.roomType === 'cabin' ? 'sit_chill' : undefined,
        };
        return {
          ...prev,
          [selfId]: { ...existing, seatIndex },
        };
      });
      socketRef.current?.emit('cinema3d:select_seat', { seatIndex });
    },
    [socketId]
  );

  const handleCinema3DUpdateAvatar = useCallback(
    (avatar: Cinema3DAvatarConfig) => {
      const selfId = socketId || socketRef.current?.id || 'local_self';
      const defaultSeat = cinema3dRoomRef.current?.roomType === 'cinema' ? 24 : 0;
      setCinema3dParticipants((prev) => {
        const existing = prev[selfId] || {
          userId: selfId,
          seatIndex: defaultSeat,
          avatar,
          headYaw: 0,
          headPitch: 0,
          pose: cinema3dRoomRef.current?.roomType === 'cabin' ? 'sit_chill' : undefined,
        };
        return {
          ...prev,
          [selfId]: { ...existing, avatar },
        };
      });
      if (cinema3dRoomRef.current) {
        socketRef.current?.emit('cinema3d:update_avatar', { avatar });
      }
    },
    [socketId]
  );

  const handleCinema3DHeadLook = useCallback((yaw: number, pitch: number) => {
    socketRef.current?.emit('cinema3d:head_look', { yaw, pitch });
  }, []);

  const handleCinema3DTriggerAction = useCallback(
    (action: Cinema3DActionId, targetUserId?: string) => {
      socketRef.current?.emit('cinema3d:action', { action, targetUserId });
    },
    []
  );

  const handleCinema3DTogglePlay = useCallback(() => {
    if (!videoElement) return;
    const t = videoElement.currentTime || 0;
    if (roomState?.playbackState.isPlaying) {
      socketRef.current?.emit('host:pause', { currentTime: t });
    } else {
      socketRef.current?.emit('host:play', { currentTime: t });
    }
  }, [videoElement, roomState?.playbackState.isPlaying]);

  const handleSendMessage = useCallback(
    (text: string, replyTo?: ChatReplyRef, stickerId?: string) => {
      socketRef.current?.emit('chat:send', { text, replyTo, stickerId });

      // Trigger 3D avatar action automatically from chat keywords while in active 3D room
      if (is3DCinemaOpenRef.current && cinema3dRoomRef.current && text) {
        const detected = detectCinema3DActionFromText(text);
        if (detected) {
          let targetUserId: string | undefined;
          const selfId = socketRef.current?.id || '';
          const map = cinema3dParticipantsRef.current;
          const rt = cinema3dRoomRef.current.roomType;
          if (replyTo?.userId && replyTo.userId !== selfId && map[replyTo.userId]) {
            targetUserId = replyTo.userId;
          } else if (detected === 'kiss' || detected === 'hug') {
            const me = map[selfId];
            const others = Object.values(map).filter((p) => p.userId !== selfId);
            if (me && others.length > 0) {
              const neighbor = others.find((p) => isSameRowNeighbor(me.seatIndex, p.seatIndex, rt));
              targetUserId = (neighbor || others[0]).userId;
            }
          }
          socketRef.current?.emit('cinema3d:action', { action: detected, targetUserId });
        }
      }
    },
    []
  );

  const handleEditMessage = useCallback((messageId: string, text: string) => {
    socketRef.current?.emit('chat:edit', { messageId, text });
  }, []);

  const handleDeleteMessage = useCallback((messageId: string) => {
    socketRef.current?.emit('chat:delete', { messageId });
  }, []);

  const handleTypingChange = useCallback((isTyping: boolean) => {
    socketRef.current?.emit('chat:typing', { isTyping });
  }, []);

  const handleSendFloatingEmoji = useCallback((emoji: string) => {
    socketRef.current?.emit('chat:floating_emoji', { emoji });
  }, []);

  const handleEmitUploadProgress = useCallback(
    (payload: {
      fileId: string;
      fileName: string;
      percent: number;
      status: 'uploading' | 'retrying' | 'error' | 'completed';
    }) => {
      socketRef.current?.emit('upload:progress', payload);
    },
    []
  );

  const handleClearUploadProgress = useCallback((fileId: string) => {
    socketRef.current?.emit('upload:clear', { fileId });
  }, []);

  const handleProgressReport = useCallback(
    (time: number) => {
      socketRef.current?.emit('client:progress', { currentTime: time });
      if (socketId) {
        setRoomState((prev) => {
          if (!prev || !prev.users[socketId]) return prev;
          return {
            ...prev,
            users: {
              ...prev.users,
              [socketId]: {
                ...prev.users[socketId],
                currentTime: time,
              },
            },
          };
        });
      }
    },
    [socketId]
  );

  const handleChangeNickname = useCallback(
    (newNick: string) => {
      const clean = newNick.trim().slice(0, 24);
      if (!clean || clean === nicknameRef.current) return;
      setNickname(clean);
      socketRef.current?.emit('user:change_nickname', { nickname: clean });
    },
    []
  );

  const handleSetUserPrefix = useCallback((targetUserId: string, prefix: string) => {
    socketRef.current?.emit('user:set_prefix', { targetUserId, prefix });
  }, []);

  const handleStartReadyCheck = useCallback(() => {
    socketRef.current?.emit('host:start_ready_check');
  }, []);

  const handleCancelReadyCheck = useCallback(() => {
    socketRef.current?.emit('host:cancel_ready_check');
  }, []);

  const handleConfirmReady = useCallback(() => {
    socketRef.current?.emit('client:ready_confirm');
  }, []);

  const handlePinMessage = useCallback((msg: ChatMessage) => {
    socketRef.current?.emit('host:pin_message', {
      messageId: msg.id,
      text: msg.text,
      nickname: msg.nickname,
      hasMedia: Boolean(msg.media),
      mediaKind: msg.media?.mediaKind,
      isSticker: Boolean(msg.stickerId),
    });
  }, []);

  const handleUnpinMessage = useCallback(() => {
    socketRef.current?.emit('host:unpin_message');
  }, []);

  const handleSendGlobalMessage = useCallback(
    (text: string, replyTo?: ChatReplyRef, stickerId?: string) => {
      socketRef.current?.emit('global_chat:send', { text, replyTo, stickerId });
    },
    []
  );

  const handleDeleteGlobalMessage = useCallback((messageId: string) => {
    socketRef.current?.emit('global_chat:delete', { messageId });
  }, []);

  const handleLocalGlobalMediaSent = useCallback((message: ChatMessage) => {
    if (seenGlobalChatIdsRef.current.has(message.id)) return;
    seenGlobalChatIdsRef.current.add(message.id);
    setGlobalChatMessages((prev) => [...prev, message].slice(-100));
  }, []);

  const handleOpenMechanics = useCallback((tab: MechanicsTabId = 'player') => {
    setMechanicsModal({ open: true, tab });
  }, []);

  const NoticeBanner = appNotice ? (
    <div className="fixed top-[calc(1rem+var(--safe-top))] left-1/2 -translate-x-1/2 z-[100] max-w-md w-[calc(100%-2rem)]">
      <div
        className={`px-3.5 py-2.5 rounded-xl border shadow-2xl backdrop-blur-md flex items-center justify-between gap-2.5 text-xs sm:text-sm font-medium ${
          appNotice.type === 'error'
            ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
            : 'bg-neutral-900/95 border-neutral-700 text-neutral-100'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertCircle
            className={`w-4 h-4 shrink-0 ${
              appNotice.type === 'error' ? 'text-rose-400' : 'text-amber-400'
            }`}
          />
          <span className="break-words">{appNotice.text}</span>
        </div>
        <button
          type="button"
          onClick={() => setAppNotice(null)}
          className="p-1 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white cursor-pointer shrink-0"
          title="Закрыть уведомление"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  ) : null;

  const currentTrack = roomState?.playlist[roomState?.currentTrackIndex ?? 0];
  const userCount = roomState ? Object.keys(roomState.users).length : 1;
  const isPortraitMode = orientation === 'portrait' && isTablet;
  const isInVideoRoom = Boolean(roomId && hasNickname);

  // Tab buttons component for Video Watch room sidebar
  const TabNavButtons = (
    <div className="flex p-1 bg-neutral-900 border-neutral-800 rounded-xl shrink-0">
      <button
        onClick={() => handleSelectTab('chat')}
        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer relative ${
          activeTab === 'chat'
            ? 'bg-neutral-800 text-white shadow'
            : 'text-neutral-400 hover:text-white'
        }`}
      >
        <MessageSquare className="w-3.5 h-3.5" />
        <span>Чат</span>
        {unreadChatCount > 0 && activeTab !== 'chat' && (
          <span className="ml-1 px-1.5 py-0.2 rounded-full bg-rose-600 text-[10px] text-white font-bold tabular-nums animate-pulse">
            {unreadChatCount}
          </span>
        )}
      </button>

      <button
        onClick={() => handleSelectTab('playlist')}
        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
          activeTab === 'playlist'
            ? 'bg-neutral-800 text-white shadow'
            : 'text-neutral-400 hover:text-white'
        }`}
      >
        <Film className="w-3.5 h-3.5" />
        <span>Плейлист</span>
        {roomState?.playlist.length ? (
          <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded-full bg-neutral-700 text-neutral-300 tabular-nums">
            {roomState.playlist.length}
          </span>
        ) : null}
      </button>

      <button
        onClick={() => handleSelectTab('participants')}
        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
          activeTab === 'participants'
            ? 'bg-neutral-800 text-white shadow'
            : 'text-neutral-400 hover:text-white'
        }`}
      >
        <Users className="w-3.5 h-3.5" />
        <span>Люди</span>
        <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded-full bg-neutral-700 text-neutral-300 tabular-nums">
          {userCount}
        </span>
      </button>

      <button
        onClick={() => handleSelectTab('cinema3d')}
        className={`relative py-1.5 px-2.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1 transition cursor-pointer shrink-0 ${
          activeTab === 'cinema3d'
            ? 'bg-fuchsia-600 text-white shadow'
            : 'text-fuchsia-300 hover:text-white hover:bg-neutral-800'
        }`}
        title={cinema3dRoom ? `3D: ${getCinema3DRoomMeta(cinema3dRoom.roomType).shortName}` : '3D-комнаты'}
      >
        <Box className="w-3.5 h-3.5" />
        <span>3D</span>
        {cinema3dRoom && activeTab !== 'cinema3d' && (
          <span className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        )}
      </button>
    </div>
  );

  const isTypingInPortraitChat = isPortraitMode && isKeyboardOpen && activeTab === 'chat';

  // Tab panel content component (keep panels mounted so ongoing video uploads & drafts persist across tab switches)
  const TabContent = isInVideoRoom ? (
    <div className={isTypingInPortraitChat ? 'shrink-0' : 'flex-1 min-h-0 overflow-hidden'}>
      <div className={activeTab === 'chat' ? (isKeyboardOpen ? 'shrink-0' : 'h-full') : 'hidden'}>
        <ChatPanel
          messages={messages}
          users={roomState?.users ?? EMPTY_USERS}
          hostId={roomState?.hostId || ''}
          currentUserId={socketId}
          roomId={roomId!}
          isHost={isHost}
          isKeyboardOpen={isKeyboardOpen}
          showQuickEmojis={showQuickEmojis}
          inlineMediaTrayEnabled={inlineMediaTrayEnabled}
          typingNicknames={Object.values(typingUsers)}
          roomUploadProgress={roomUploadProgress}
          pinnedMessage={roomState?.pinnedMessage || null}
          onSendMessage={handleSendMessage}
          onEditMessage={handleEditMessage}
          onDeleteMessage={handleDeleteMessage}
          onPinMessage={handlePinMessage}
          onUnpinMessage={handleUnpinMessage}
          onTypingChange={handleTypingChange}
          onSendFloatingEmoji={handleSendFloatingEmoji}
          onSeekToTimecode={handleSeek}
          onLocalMediaMessageSent={handleLocalMediaMessageSent}
          onSetUserPrefix={handleSetUserPrefix}
          onOpenMechanics={handleOpenMechanics}
          onJoin3DRoom={handleJoin3DRoomFromChat}
          active3DRoomType={cinema3dRoom?.roomType ?? null}
        />
      </div>

      <div className={activeTab === 'playlist' ? 'h-full' : 'hidden'}>
        <PlaylistPanel
          playlist={roomState?.playlist ?? EMPTY_PLAYLIST}
          currentTrackIndex={roomState?.currentTrackIndex || 0}
          isHost={isHost}
          roomId={roomId!}
          hostToken={hostToken}
          socketId={socketId}
          users={roomState?.users ?? EMPTY_USERS}
          localTrackUrls={localTrackUrls}
          localTrackMismatches={localTrackMismatches}
          localLibraryLabel={localLibraryLabel}
          localLibraryCount={localLibrary.length}
          p2pEnabled={p2pEnabled}
          onToggleP2P={handleToggleP2P}
          p2pDownloads={p2pDownloads}
          onRegisterLocalTrack={handleRegisterLocalTrack}
          onRevokeLocalTrack={handleRevokeLocalTrack}
          onAddLocalTracks={handleAddLocalTracks}
          onAddP2PTracks={handleAddP2PTracks}
          onStartP2PDownload={(track) => {
            autoStartedP2PIdsRef.current.add(track.id);
            startP2PDownload(track);
          }}
          onTogglePauseP2PDownload={togglePauseP2PDownload}
          onCancelP2PDownload={(trackId) => {
            autoStartedP2PIdsRef.current.add(trackId);
            cancelP2PDownload(trackId);
          }}
          onSaveP2PFile={handleSaveP2PFile}
          onPickLocalFolder={handlePickLocalFolder}
          onPickLocalFiles={handlePickLocalFiles}
          onPickLocalFileForTrack={handlePickLocalFileForTrack}
          onChangeTrack={handleChangeTrack}
          onReorder={handleReorderPlaylist}
          onDeleteTrack={handleDeleteTrack}
          onBroadcastUploadProgress={handleEmitUploadProgress}
          onClearUploadProgress={handleClearUploadProgress}
          uploadConcurrency={uploadConcurrency}
        />
      </div>

      <div className={activeTab === 'participants' ? 'h-full' : 'hidden'}>
        <ParticipantsPanel
          users={roomState?.users ?? EMPTY_USERS}
          hostId={roomState?.hostId || ''}
          currentUserId={socketId}
          isHost={isHost}
          roomId={roomId!}
          hostCurrentTime={roomState?.playbackState.currentTime || 0}
          currentTrack={currentTrack}
          localTracks={(roomState?.playlist ?? EMPTY_PLAYLIST).filter(
            (t) => t.sourceMode === 'local' || t.sourceMode === 'p2p'
          )}
          localTrackUrls={localTrackUrls}
          localTrackMismatches={localTrackMismatches}
          onTransferHost={handleTransferHost}
          onSetUserPrefix={handleSetUserPrefix}
        />
      </div>
    </div>
  ) : null;

  const InlineNicknameCard = (
    <div className="flex-1 min-h-0 flex items-center justify-center p-4 pb-[calc(1rem+var(--safe-bottom))]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const clean = nicknameDraft.trim().slice(0, 24);
          if (!clean) return;
          setNickname(clean);
          setNicknameDraft('');
        }}
        className="w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5 text-rose-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Представьтесь</h2>
            <p className="text-xs text-neutral-400">
              {activeAppTab === 'chat'
                ? 'Укажите никнейм, чтобы войти в чат и обмениваться файлами'
                : 'Укажите никнейм для совместного просмотра YouTube'}
            </p>
          </div>
        </div>
        <input
          type="text"
          maxLength={24}
          value={nicknameDraft}
          onChange={(e) => setNicknameDraft(e.target.value)}
          placeholder="Ваш никнейм..."
          className="w-full min-h-[44px] bg-neutral-950 border border-neutral-700 focus:border-rose-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition"
        />
        <button
          type="submit"
          disabled={!nicknameDraft.trim()}
          className="w-full min-h-[44px] py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-sm font-semibold transition cursor-pointer"
        >
          Подключиться
        </button>
      </form>
    </div>
  );

  const isAnimatedTheme = ANIMATED_THEME_IDS.has(uiTheme);

  return (
    <div
      className={`relative isolate h-[100dvh] w-screen ${
        isAnimatedTheme ? 'bg-transparent' : 'bg-neutral-950'
      } text-neutral-100 flex flex-col font-sans antialiased overflow-hidden select-none`}
      style={customViewportHeight ? { height: `${customViewportHeight}px` } : undefined}
    >
      <AnimatedThemeOverlay theme={uiTheme} />
      {NoticeBanner}

      {/* 1. Persistent Header (Navbar) with Top 3 Room Tabs */}
      <Navbar
        roomId={isInVideoRoom ? roomId : null}
        activeAppTab={activeAppTab}
        onSelectAppTab={handleSelectAppTab}
        globalChatUnread={globalChatUnread}
        pendingP2PIncomingCount={globalP2PPendingCount}
        globalOnlineCount={onlineAppUsers.length}
        ytRoomCode={ytRoomState?.code || null}
        ytRoomUserCount={ytRoomState?.users.length || 0}
        onLeaveYtRoom={handleLeaveYtRoom}
        onOpenQrInvite={handleOpenQrInvite}
        isHost={isHost}
        nickname={nickname}
        userCount={userCount}
        isConnected={isConnected}
        uiTheme={uiTheme}
        onChangeUiTheme={setUiTheme}
        newYearBubbleStyle={newYearBubbleStyle}
        onChangeNewYearBubbleStyle={setNewYearBubbleStyle}
        uploadConcurrency={uploadConcurrency}
        onChangeUploadConcurrency={setUploadConcurrency}
        ambilightEnabled={ambilightEnabled}
        onToggleAmbilight={setAmbilightEnabled}
        showQuickEmojis={showQuickEmojis}
        onToggleShowQuickEmojis={setShowQuickEmojis}
        inlineMediaTrayEnabled={inlineMediaTrayEnabled}
        onToggleInlineMediaTray={setInlineMediaTrayEnabled}
        showVideoTabsInNavbar={isPortraitMode}
        activeVideoTab={activeTab}
        onSelectVideoTab={handleSelectTab}
        hasActive3DRoom={Boolean(cinema3dRoom)}
        unreadVideoChatCount={unreadChatCount}
        activeBetaTab={betaSideTab}
        onSelectBetaTab={(tab) => {
          setBetaSideTab(tab);
          if (tab === 'chat') setUnreadBetaChatCount(0);
        }}
        ytPlaylistCount={ytRoomState?.playlist.length || 0}
        unreadBetaChatCount={unreadBetaChatCount}
        videoDrawEnabled={videoDrawEnabled}
        onToggleVideoDraw={setVideoDrawEnabled}
        videoDrawColor={videoDrawColor}
        onChangeVideoDrawColor={setVideoDrawColor}
        chatSoundEnabled={chatSoundEnabled}
        onToggleChatSound={(enabled) => {
          setChatSoundEnabled(enabled);
          if (enabled) playChatNotificationSound(true);
        }}
        serverConfig={serverConfig}
        onServerSwitched={(newUrl) => {
          handleLeaveRoom();
          showAppNotice(
            newUrl
              ? `Сервер переключён на ${newUrl.replace(/^https?:\/\//, '')}.`
              : 'Сервер сброшен на текущий домен сайта.',
            'info'
          );
        }}
        onChangeNickname={handleChangeNickname}
        onLeaveRoom={handleLeaveRoom}
        onCloseRoom={handleCloseRoom}
        onOpenMechanics={handleOpenMechanics}
        onOpenServerTraffic={() => setShowServerTraffic(true)}
      />

      {/* Cold-start server wake-up countdown banner (shown across Video Room loading, Global Chat, and P2P Share) */}
      {!isConnected &&
        serverWakePhase === 'waking' &&
        (isInVideoRoom || activeAppTab !== 'video') && (
          <div className="shrink-0 px-3 py-2 bg-amber-950/60 border-b border-amber-500/30 text-amber-100">
            <div className="max-w-3xl mx-auto flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                  <Server className="w-3.5 h-3.5 text-amber-400 shrink-0 hidden sm:block" />
                  <span className="font-medium truncate">
                    {wakeCountdown.left > 0
                      ? 'Сервер просыпается после сна… примерный отсчёт'
                      : 'Почти готово, ждём ответ сервера…'}
                  </span>
                </div>
                <span className="font-mono font-bold tabular-nums text-amber-300 shrink-0">
                  {wakeCountdown.left > 0
                    ? `~${wakeCountdown.left}с`
                    : `+${wakeCountdown.extra}с`}
                </span>
              </div>
              <div className="h-1 w-full rounded-full bg-amber-950 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-rose-500 transition-[width] duration-700"
                  style={{
                    width: `${Math.min(100, Math.max(4, ((40 - wakeCountdown.left) / 40) * 100))}%`,
                  }}
                />
              </div>
            </div>
          </div>
        )}

      {/* 2. Video Watch Start Menu (when no video room is joined) */}
      {!isInVideoRoom && activeAppTab === 'video' && (
        <JoinModal
          initialRoomId={initialUrlRoomId}
          initialNickname={nickname}
          serverConfig={serverConfig}
          isConnected={isConnected}
          isCreatingRoom={isCreatingRoom || isJoiningLanVideo}
          serverWakePhase={serverWakePhase}
          wakeSecondsLeft={wakeCountdown.left}
          wakeExtraSeconds={wakeCountdown.extra}
          currentUserId={socketId}
          onlineUsers={onlineAppUsers}
          selfLanGroupHash={selfLanGroupHash}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onJoinLanRoom={handleJoinLanVideoRoom}
          onSaveNickname={(nick) => setNickname(nick)}
        />
      )}

      {/* 3. Active Video Watch Room (kept mounted across tab switches while inside a room) */}
      {isInVideoRoom && (
        <main
          ref={portraitMainRef}
          className={
            activeAppTab !== 'video'
              ? 'hidden'
              : is3DCinemaOpen || isPortraitMode
              ? 'flex-1 flex flex-col min-h-0 overflow-hidden'
              : 'flex-1 flex flex-row overflow-hidden py-2 md:py-3 pl-[max(0.5rem,var(--safe-left))] pr-[max(0.5rem,var(--safe-right))] md:pl-[max(0.75rem,var(--safe-left))] md:pr-[max(0.75rem,var(--safe-right))] gap-3 w-full min-h-0'
          }
        >
        {/* Video Player Stage (kept mounted offscreen in 3D tab so VideoTexture keeps decoding) */}
        <section
          className={
            is3DCinemaOpen
              ? 'fixed -left-[9999px] top-0 w-[320px] h-[180px] opacity-0 pointer-events-none overflow-hidden'
              : isPortraitMode
              ? `relative w-full bg-black overflow-hidden transition-[height] duration-150 ${
                  isTypingInPortraitChat
                    ? 'flex-1 min-h-0'
                    : isPortraitVideoCollapsed
                    ? 'shrink-0 h-0'
                    : 'shrink-0'
                }`
              : 'relative flex-1 min-w-0 h-full flex items-center justify-center overflow-hidden'
          }
          style={
            is3DCinemaOpen
              ? undefined
              : isPortraitMode
              ? isTypingInPortraitChat
                ? undefined
                : isPortraitVideoCollapsed
                ? { height: '0px' }
                : { height: `${portraitVideoPercent}%` }
              : undefined
          }
        >
          <div className="w-full h-full flex items-center justify-center">
            <VideoPlayer
              currentTrack={currentTrack}
              playlist={roomState?.playlist ?? EMPTY_PLAYLIST}
              currentTrackIndex={roomState?.currentTrackIndex || 0}
              isHost={isHost}
              clockOffsetMs={clockOffsetMs}
              localFileUrl={currentTrack ? localTrackUrls[currentTrack.id] : undefined}
              localFileMismatch={currentTrack ? localTrackMismatches[currentTrack.id] : undefined}
              p2pEnabled={p2pEnabled}
              onToggleP2P={handleToggleP2P}
              p2pDownload={currentTrack ? p2pDownloads[currentTrack.id] : undefined}
              p2pSeedersCount={
                currentTrack
                  ? Object.values(roomState?.users ?? EMPTY_USERS).filter(
                      (u) => u.id !== socketId && Boolean(u.p2pSeedTrackIds?.includes(currentTrack.id))
                    ).length
                  : 0
              }
              playbackState={roomState?.playbackState ?? DEFAULT_PLAYBACK_STATE}
              bufferingUsers={bufferingUsers}
              danmakuItems={danmakuItems}
              floatingEmojis={floatingEmojis}
              isTheaterMode={isPortraitMode ? undefined : isTheaterMode}
              ambilightEnabled={ambilightEnabled}
              videoDrawEnabled={videoDrawEnabled}
              videoDrawColor={videoDrawColor}
              users={roomState?.users ?? EMPTY_USERS}
              currentUserId={socketId}
              onPlay={handlePlay}
              onPause={handlePause}
              onSeek={handleSeek}
              onForcePlay={handleForcePlay}
              onBufferingStart={handleBufferingStart}
              onBufferingEnd={handleBufferingEnd}
              onTrackEnded={handleTrackEnded}
              onProgressReport={handleProgressReport}
              onTriggerUpload={() => setActiveTab('playlist')}
              onPickLocalFileForCurrentTrack={
                currentTrack ? () => handlePickLocalFileForTrack(currentTrack.id) : undefined
              }
              onPickLocalFolder={handlePickLocalFolder}
              onPickLocalFiles={handlePickLocalFiles}
              onStartP2PDownload={
                currentTrack
                  ? () => {
                      autoStartedP2PIdsRef.current.add(currentTrack.id);
                      startP2PDownload(currentTrack);
                    }
                  : undefined
              }
              onTogglePauseP2PDownload={
                currentTrack ? () => togglePauseP2PDownload(currentTrack.id) : undefined
              }
              onCancelP2PDownload={
                currentTrack
                  ? () => {
                      autoStartedP2PIdsRef.current.add(currentTrack.id);
                      cancelP2PDownload(currentTrack.id);
                    }
                  : undefined
              }
              onEmitDrawPoints={handleEmitDrawPoints}
              subscribeRemoteDraw={subscribeRemoteDraw}
              onDisableVideoDraw={() => setVideoDrawEnabled(false)}
              onToggleTheater={isPortraitMode ? undefined : () => setIsTheaterMode((prev) => !prev)}
              onOpenParticipants={() => handleSelectTab('participants')}
              onVideoElementChange={setVideoElement}
              is3DMode={is3DCinemaOpen}
              onToggle3DMode={handleToggle3DMode}
            />
          </div>
        </section>

        {/* Dedicated full-screen 3D Cinema Room tab (replaces video, drag handle, and ordinary chat!) */}
        {is3DCinemaOpen && (
          <div className="flex-1 min-w-0 min-h-0 w-full h-full relative z-0">
            <React.Suspense
              fallback={
                <div className="w-full h-full flex flex-col items-center justify-center bg-[#050814] text-neutral-300 gap-2 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-fuchsia-400" />
                  <span>Загрузка 3D-кинозала...</span>
                </div>
              }
            >
              <LazyCinema3DRoom
                cinema3dRoom={cinema3dRoom}
                isRoomFull={cinema3dRoomFull}
                currentUserId={socketId}
                users={roomState?.users ?? EMPTY_USERS}
                messages={messages}
                participants={cinema3dParticipants}
                latestActionEvent={latestCinema3DAction}
                videoElement={videoElement}
                isLocalVideoActive={Boolean(
                  currentTrack &&
                    (currentTrack.sourceMode === 'local' ||
                      currentTrack.sourceMode === 'p2p' ||
                      localTrackUrls[currentTrack.id])
                )}
                currentTrack={currentTrack}
                isHost={isHost}
                isPlaying={Boolean(roomState?.playbackState.isPlaying)}
                onTogglePlay={handleCinema3DTogglePlay}
                onClose={handleToggle3DMode}
                onCreateRoom={handleCinema3DCreateRoom}
                onCloseRoom={handleCinema3DCloseRoom}
                onSetTheme={handleCinema3DSetTheme}
                onSetPose={handleCinema3DSetPose}
                onSelectSeat={handleCinema3DSelectSeat}
                onUpdateAvatar={handleCinema3DUpdateAvatar}
                onHeadLook={handleCinema3DHeadLook}
                onTriggerAction={handleCinema3DTriggerAction}
                onSendMessage={handleSendMessage}
              />
            </React.Suspense>
          </div>
        )}

        {/* Minimal portrait drag handle strip (hidden in 3D tab) */}
        {!is3DCinemaOpen && isPortraitMode && !isKeyboardOpen && (
          <div
            onPointerDown={() => {
              isResizingChatRef.current = true;
            }}
            onClick={() => {
              if (isPortraitVideoCollapsed) {
                setIsPortraitVideoCollapsed(false);
                if (portraitVideoPercent < 18) setPortraitVideoPercent(30);
              }
            }}
            className="h-4 bg-neutral-950/90 border-y border-neutral-800/70 flex items-center justify-center shrink-0 touch-none cursor-row-resize select-none"
            title={
              isPortraitVideoCollapsed
                ? 'Нажмите или потяните вниз, чтобы показать видео'
                : 'Потяните вверх или вниз, чтобы изменить размер экрана'
            }
          >
            <div
              className={`w-10 h-1 rounded-full transition-colors ${
                isPortraitVideoCollapsed ? 'bg-rose-500/80' : 'bg-neutral-600/80'
              }`}
            />
          </div>
        )}

        {/* Portrait tab navigation moved to top Navbar as icon-only buttons */}

        {/* Sidebar / Bottom Chat+Playlist+Participants Container (hidden completely in 3D tab!) */}
        <aside
          className={
            is3DCinemaOpen
              ? 'hidden'
              : isPortraitMode
              ? isTypingInPortraitChat
                ? 'shrink-0 p-1.5 flex flex-col'
                : 'flex-1 min-h-0 p-1.5 flex flex-col overflow-hidden'
              : isTheaterMode
              ? 'hidden'
              : 'w-[340px] md:w-[380px] lg:w-[400px] xl:w-[440px] flex flex-col shrink-0 h-full min-h-0 gap-2 transition-all duration-300'
          }
        >
          {!isPortraitMode && TabNavButtons}
          {TabContent}
        </aside>
        </main>
      )}

      {/* 4. Unified Messenger Room (Chat + Media + Any File Transfers) */}
      {activeAppTab === 'chat' &&
        (hasNickname ? (
          <MessengerRoom
            messages={globalChatMessages}
            onlineUsers={chatRoomUsers}
            currentUserId={socketId}
            selfLanGroupHash={selfLanGroupHash}
            networkMode={serverConfig.networkMode}
            isConnected={isConnected}
            p2pEnabled={p2pEnabled}
            onToggleP2P={handleToggleP2P}
            chatRoomSession={chatRoomSession}
            onCreateCodeRoom={handleCreateChatCodeRoom}
            onJoinCodeRoom={handleJoinChatCodeRoom}
            onLeaveChatRoom={handleLeaveChatRoom}
            onSendMessage={handleSendGlobalMessage}
            onDeleteMessage={handleDeleteGlobalMessage}
            onLocalMediaMessageSent={handleLocalGlobalMediaSent}
            outgoingTransfers={globalP2POutgoing}
            incomingTransfers={globalP2PIncoming}
            onSendFiles={sendGlobalP2PFiles}
            onAcceptIncoming={acceptGlobalP2PIncoming}
            onDeclineIncoming={declineGlobalP2PIncoming}
            onCancelOutgoing={cancelGlobalP2POutgoing}
            onDismissIncoming={dismissGlobalP2PIncoming}
            onDismissOutgoing={dismissGlobalP2POutgoing}
            onOpenQrInvite={(code) => handleOpenQrInvite('chat', code)}
            inlineMediaTrayEnabled={inlineMediaTrayEnabled}
          />
        ) : (
          InlineNicknameCard
        ))}

      {/* 5. Beta Mode: YouTube Watch Together */}
      {activeAppTab === 'beta' &&
        (hasNickname ? (
          <BetaRoom
            ytRoomState={ytRoomState}
            currentUserId={socketId}
            selfLanGroupHash={selfLanGroupHash}
            isConnected={isConnected}
            clockOffsetMs={clockOffsetMs}
            isLanModeActive={serverConfig.networkMode === 'lan'}
            isCreatingRoom={isCreatingYtRoom}
            sideTab={betaSideTab}
            onCreateRoom={handleCreateYtRoom}
            onJoinRoom={handleJoinYtRoom}
            onAddTrack={handleAddYtTrack}
            onChangeTrack={handleChangeYtTrack}
            onDeleteTrack={handleDeleteYtTrack}
            onPlay={handleYtPlay}
            onPause={handleYtPause}
            onSeek={handleYtSeek}
            onAdStateChange={handleYtAdState}
            onSendChat={handleYtSendChat}
            onDeleteChat={handleYtDeleteChat}
          />
        ) : (
          InlineNicknameCard
        ))}

      <QrInviteModal
        isOpen={qrModal.open}
        kind={qrModal.kind}
        code={qrModal.code}
        onClose={() => setQrModal((prev) => ({ ...prev, open: false }))}
      />

      <SiteMechanicsModal
        isOpen={mechanicsModal.open}
        initialTab={mechanicsModal.tab}
        onClose={() => setMechanicsModal((prev) => ({ ...prev, open: false }))}
      />

      <ServerTrafficModal
        isOpen={showServerTraffic}
        onClose={() => setShowServerTraffic(false)}
        activeServerUrl={serverConfig.activeServerUrl}
      />

      {/* Hidden inputs for cross-browser local folder / multi-file / single-track binding */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            const firstRel = (e.target.files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
            const folderName = firstRel?.split('/')[0];
            ingestLocalLibraryFiles(
              Array.from(e.target.files),
              folderName ? `Папка «${folderName}»` : undefined
            );
          }
          if (folderInputRef.current) folderInputRef.current.value = '';
        }}
        className="hidden"
      />
      <input
        ref={multiFilesInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.ogg,.mov,.mkv,.avi"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            ingestLocalLibraryFiles(Array.from(e.target.files));
          }
          if (multiFilesInputRef.current) multiFilesInputRef.current.value = '';
        }}
        className="hidden"
      />
      <input
        ref={singleTrackFileInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.ogg,.mov,.mkv,.avi"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const targetId = pendingTargetTrackIdRef.current;
          pendingTargetTrackIdRef.current = null;
          if (file && targetId) {
            const targetTrack = roomState?.playlist.find((p) => p.id === targetId);
            if (targetTrack) {
              void bindFileToTrack(targetTrack, file);
            }
          }
          if (singleTrackFileInputRef.current) singleTrackFileInputRef.current.value = '';
        }}
        className="hidden"
      />
    </div>
  );
}
