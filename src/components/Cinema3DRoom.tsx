import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Armchair,
  ArrowLeft,
  ArrowRight,
  BedDouble,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Crosshair,
  Eye,
  EyeOff,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  Send,
  Settings2,
  Smile,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
  Reply,
  AlertTriangle,
  Repeat,
} from 'lucide-react';
import type { ChatMessage, ChatReplyRef, PlaylistItem, User } from '../types/watchparty.ts';
import {
  CINEMA_3D_ACTIONS,
  CINEMA_3D_POSES,
  CINEMA_3D_THEME_LABELS,
  getAdjacentSeats,
  getCinema3DRoomMeta,
  isSameRowNeighbor,
  type Cinema3DActionEvent,
  type Cinema3DActionId,
  type Cinema3DAvatarConfig,
  type Cinema3DCameraMode,
  type Cinema3DParticipant,
  type Cinema3DFps,
  type Cinema3DPoseId,
  type Cinema3DQuality,
  type Cinema3DRoomSession,
  type Cinema3DRoomType,
  type Cinema3DTheme,
} from '../types/cinema3d.ts';
import {
  loadCinema3DAvatar,
  loadCinema3DCameraMode,
  loadCinema3DFov,
  loadCinema3DFps,
  loadCinema3DQuality,
  loadCinema3DShowNames,
  saveCinema3DAvatar,
  saveCinema3DCameraMode,
  saveCinema3DFov,
  saveCinema3DFps,
  saveCinema3DQuality,
  saveCinema3DShowNames,
} from '../utils/cinema3dStore.ts';
import {
  formatUnifiedSeatLabel,
  getRoomLayout,
  getUnifiedSeatTransform,
} from '../cinema3d/roomLayouts.ts';
import { buildRobloxAvatar, drawSpeechBubbleTexture, type AvatarRig } from '../cinema3d/avatarBuilder.ts';
import type { BuiltCinemaRoom } from '../cinema3d/roomBuilder.ts';
import { buildAnyCinema3DRoom } from '../cinema3d/extraRooms.ts';
import { Cinema3DAnimationController } from '../cinema3d/animations.ts';
import { CinemaSeatMap } from './CinemaSeatMap.tsx';
import { AvatarStudio3D } from './AvatarStudio3D.tsx';
import { Cinema3DLobby } from './Cinema3DLobby.tsx';

interface Cinema3DRoomProps {
  cinema3dRoom: Cinema3DRoomSession | null;
  isRoomFull: { roomName: string; maxSeats: number } | null;
  currentUserId: string;
  users: Record<string, User>;
  messages: ChatMessage[];
  participants: Record<string, Cinema3DParticipant>;
  latestActionEvent: Cinema3DActionEvent | null;
  videoElement: HTMLVideoElement | null;
  isLocalVideoActive: boolean;
  currentTrack: PlaylistItem | undefined;
  isHost: boolean;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onClose: () => void;
  onCreateRoom: (roomType: Cinema3DRoomType, theme: Cinema3DTheme) => void;
  onCloseRoom: () => void;
  onSetTheme: (theme: Cinema3DTheme) => void;
  onSetPose: (pose: Cinema3DPoseId) => void;
  onSelectSeat: (seatIndex: number) => void;
  onUpdateAvatar: (avatar: Cinema3DAvatarConfig) => void;
  onHeadLook: (yaw: number, pitch: number) => void;
  onTriggerAction: (action: Cinema3DActionId, targetUserId?: string) => void;
  onSendMessage: (text: string, replyTo?: ChatReplyRef) => void;
}

type ActivePanel = 'none' | 'poses' | 'actions' | 'settings' | 'chat';

interface ToastMessage {
  id: string;
  userId: string;
  nickname: string;
  text: string;
  expiresAt: number;
}

interface ActionBanner {
  id: string;
  text: string;
  accent: 'pink' | 'amber' | 'sky';
  expiresAt: number;
}

const QUALITY_OPTIONS: Array<{ id: Cinema3DQuality; label: string; desc: string }> = [
  { id: 'low', label: 'Низко', desc: 'Без теней и частиц, DPR 1.0' },
  { id: 'high', label: 'Высоко', desc: 'Тени, частицы, свет экрана, DPR до 2.0' },
];

const SOLID_PANEL_STYLE: React.CSSProperties = {
  backgroundColor: 'rgba(11, 14, 24, 0.94)',
  borderColor: 'rgba(148, 163, 184, 0.24)',
};

function avatarKeyOf(p: Cinema3DParticipant, user: User | undefined, isSelf: boolean): string {
  const a = p.avatar;
  return [
    a.gender,
    a.skinTone,
    a.hairStyle,
    a.hairColor,
    a.outfitStyle,
    a.topColor,
    a.pantsColor,
    a.accessory,
    user?.nickname || 'Гость',
    user?.prefix || '',
    isSelf ? '1' : '0',
  ].join('|');
}

export const Cinema3DRoom: React.FC<Cinema3DRoomProps> = (props) => {
  const { cinema3dRoom, isRoomFull, isHost, onCreateRoom, onClose } = props;
  const [showHostSwitch, setShowHostSwitch] = useState(false);

  useEffect(() => {
    if (!cinema3dRoom) setShowHostSwitch(false);
  }, [cinema3dRoom]);

  if (!cinema3dRoom || isRoomFull || showHostSwitch) {
    return (
      <Cinema3DLobby
        isHost={isHost}
        isRoomFull={showHostSwitch ? null : isRoomFull}
        onCreateRoom={(roomType, theme) => {
          setShowHostSwitch(false);
          onCreateRoom(roomType, theme);
        }}
        onClose={showHostSwitch && cinema3dRoom ? () => setShowHostSwitch(false) : onClose}
      />
    );
  }

  return (
    <Cinema3DSceneInner
      key={`${cinema3dRoom.roomType}:${cinema3dRoom.createdAt}`}
      {...props}
      activeRoom={cinema3dRoom}
      onOpenRoomSwitcher={() => setShowHostSwitch(true)}
    />
  );
};

interface Cinema3DSceneInnerProps extends Cinema3DRoomProps {
  activeRoom: Cinema3DRoomSession;
  onOpenRoomSwitcher: () => void;
}

const Cinema3DSceneInner: React.FC<Cinema3DSceneInnerProps> = ({
  activeRoom,
  currentUserId,
  users,
  messages,
  participants,
  latestActionEvent,
  videoElement,
  isLocalVideoActive,
  currentTrack,
  isHost,
  isPlaying,
  onTogglePlay,
  onClose,
  onCloseRoom,
  onSetTheme,
  onSetPose,
  onOpenRoomSwitcher,
  onSelectSeat,
  onUpdateAvatar,
  onHeadLook,
  onTriggerAction,
  onSendMessage,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const roomType = activeRoom.roomType;
  const theme = activeRoom.theme;
  const roomMeta = useMemo(() => getCinema3DRoomMeta(roomType), [roomType]);
  const layout = useMemo(() => getRoomLayout(roomType), [roomType]);
  const defaultSeatIndex = roomType === 'cinema' ? 24 : 0;

  // Persisted UI state
  const [quality, setQuality] = useState<Cinema3DQuality>(() => loadCinema3DQuality());
  const [fps, setFps] = useState<Cinema3DFps>(() => loadCinema3DFps());
  const [cameraMode, setCameraMode] = useState<Cinema3DCameraMode>(() => loadCinema3DCameraMode());
  const [fov, setFov] = useState<number>(() => loadCinema3DFov());
  const [showNames, setShowNames] = useState<boolean>(() => loadCinema3DShowNames());
  const [avatarDraft, setAvatarDraft] = useState<Cinema3DAvatarConfig>(() => loadCinema3DAvatar());

  // Overlay UI state
  const [activePanel, setActivePanel] = useState<ActivePanel>('none');
  const [poseTab, setPoseTab] = useState<'solo' | 'pair'>('solo');
  const [localPoseOverride, setLocalPoseOverride] = useState<Cinema3DPoseId | null>(null);
  const [showSeatMap, setShowSeatMap] = useState(false);
  const [showAvatarStudio, setShowAvatarStudio] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [actionBanner, setActionBanner] = useState<ActionBanner | null>(null);
  const [seatNotice, setSeatNotice] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [chatText, setChatText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatReplyRef | null>(null);
  const [pendingTargetAction, setPendingTargetAction] = useState<'hug' | 'kiss' | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Guarantee self participant ALWAYS exists locally so seat & avatar are always visible
  const effectiveUserId = currentUserId || 'local_self';
  const effectiveParticipants = useMemo<Record<string, Cinema3DParticipant>>(() => {
    const existingSelf = participants[effectiveUserId];
    if (existingSelf) {
      if (localPoseOverride && existingSelf.pose !== localPoseOverride) {
        return participants;
      }
      return participants;
    }
    return {
      ...participants,
      [effectiveUserId]: {
        userId: effectiveUserId,
        seatIndex: defaultSeatIndex,
        avatar: avatarDraft,
        headYaw: 0,
        headPitch: 0,
        pose: roomType === 'cabin' ? localPoseOverride || 'sit_chill' : undefined,
      },
    };
  }, [participants, effectiveUserId, avatarDraft, defaultSeatIndex, roomType, localPoseOverride]);

  const occupantCount = Object.keys(effectiveParticipants).length;
  const selfPose: Cinema3DPoseId =
    effectiveParticipants[effectiveUserId]?.pose || localPoseOverride || 'sit_chill';

  // Refs for WebGL loop (prevents scene teardown on React renders)
  const roomTypeRef = useRef(roomType);
  roomTypeRef.current = roomType;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const fpsRef = useRef(fps);
  fpsRef.current = fps;
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;
  const fovRef = useRef(fov);
  fovRef.current = fov;
  const showNamesRef = useRef(showNames);
  showNamesRef.current = showNames;
  const currentUserIdRef = useRef(effectiveUserId);
  currentUserIdRef.current = effectiveUserId;
  const participantsRef = useRef(effectiveParticipants);
  participantsRef.current = effectiveParticipants;
  const usersRef = useRef(users);
  usersRef.current = users;
  const videoElRef = useRef(videoElement);
  videoElRef.current = videoElement;
  const isLocalVideoRef = useRef(isLocalVideoActive);
  isLocalVideoRef.current = isLocalVideoActive;

  const onSelectSeatRef = useRef(onSelectSeat);
  onSelectSeatRef.current = onSelectSeat;
  const onHeadLookRef = useRef(onHeadLook);
  onHeadLookRef.current = onHeadLook;

  const threeStateRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    room: BuiltCinemaRoom | null;
    animController: Cinema3DAnimationController;
    rigs: Map<string, { rig: AvatarRig; key: string }>;
    headAngles: Map<string, { yaw: number; pitch: number }>;
    seatByUser: Map<string, number>;
    maxAnisotropy: number;
    isSoftwareGl: boolean;
    videoTexture: THREE.VideoTexture | null;
    videoTexSourceEl: HTMLVideoElement | null;
    lookYaw: number;
    lookPitch: number;
    targetYaw: number;
    targetPitch: number;
    orbitYaw: number;
    orbitPitch: number;
    targetOrbitYaw: number;
    targetOrbitPitch: number;
    lastSentYaw: number;
    lastSentPitch: number;
    lastSentLookAt: number;
    rebuildRoom: (nextTheme: Cinema3DTheme, nextQuality: Cinema3DQuality) => void;
    syncAvatars: () => void;
    updateVideoTextureBinding: () => void;
  } | null>(null);

  const selfParticipant = effectiveParticipants[effectiveUserId];
  const selfSeatIndex = selfParticipant.seatIndex;

  const adjacentSeats = useMemo(
    () => getAdjacentSeats(selfSeatIndex, roomType),
    [selfSeatIndex, roomType]
  );

  const { leftNeighbor, rightNeighbor, farParticipants } = useMemo(() => {
    const others = Object.values(effectiveParticipants).filter((p) => p.userId !== effectiveUserId);
    const left =
      adjacentSeats.leftSeatIndex !== null
        ? others.find((p) => p.seatIndex === adjacentSeats.leftSeatIndex) || null
        : null;
    const right =
      adjacentSeats.rightSeatIndex !== null
        ? others.find((p) => p.seatIndex === adjacentSeats.rightSeatIndex) || null
        : null;
    const far = others
      .filter((p) => p !== left && p !== right)
      .sort((a, b) => a.seatIndex - b.seatIndex);
    return { leftNeighbor: left, rightNeighbor: right, farParticipants: far };
  }, [effectiveParticipants, effectiveUserId, adjacentSeats]);

  const neighborCount = (leftNeighbor ? 1 : 0) + (rightNeighbor ? 1 : 0);

  const handleSetTheme = (next: Cinema3DTheme) => {
    if (!isHost) return;
    onSetTheme(next);
  };
  const handleSelectPose = (pose: Cinema3DPoseId) => {
    setLocalPoseOverride(pose);
    onSetPose(pose);
  };
  const handleSetQuality = (next: Cinema3DQuality) => {
    setQuality(next);
    saveCinema3DQuality(next);
  };
  const handleSetFps = (next: Cinema3DFps) => {
    setFps(next);
    saveCinema3DFps(next);
  };
  const handleSetCameraMode = (next: Cinema3DCameraMode) => {
    setCameraMode(next);
    saveCinema3DCameraMode(next);
  };
  const handleSetFov = (next: number) => {
    const clamped = Math.max(45, Math.min(95, Math.round(next)));
    setFov(clamped);
    saveCinema3DFov(clamped);
  };
  const handleToggleNames = () => {
    setShowNames((prev) => {
      const next = !prev;
      saveCinema3DShowNames(next);
      return next;
    });
  };

  const handleFocusScreen = () => {
    const st = threeStateRef.current;
    if (!st) return;
    st.targetYaw = 0;
    st.targetPitch = 0;
    st.targetOrbitYaw = 0;
    st.targetOrbitPitch = 0.24;
    onHeadLookRef.current(0, 0);
  };

  const handleAvatarChange = (next: Cinema3DAvatarConfig) => {
    setAvatarDraft(next);
    saveCinema3DAvatar(next);
    onUpdateAvatar(next);
  };

  const showSeatNotice = useCallback((msg: string) => {
    setSeatNotice(msg);
    window.setTimeout(() => {
      setSeatNotice((cur) => (cur === msg ? null : cur));
    }, 2400);
  }, []);

  // Track incoming chat messages -> overhead 3D speech bubbles + side toasts + unread counter
  const lastSeenMsgIdRef = useRef<string | null>(
    messages.length > 0 ? messages[messages.length - 1].id : null
  );
  useEffect(() => {
    if (messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (latest.id === lastSeenMsgIdRef.current) return;
    lastSeenMsgIdRef.current = latest.id;

    if (latest.type === 'system') return;

    const bubbleText = latest.text
      ? latest.text.replace(/\|\|[\s\S]+?\|\|/g, '[спойлер]')
      : latest.stickerId
      ? '😊 Стикер'
      : latest.media
      ? '📎 Медиафайл'
      : '';

    const st = threeStateRef.current;
    if (st && bubbleText) {
      const entry = st.rigs.get(latest.userId);
      if (entry) {
        const oldMap = entry.rig.speechSprite.material.map;
        const nextTex = drawSpeechBubbleTexture(bubbleText);
        entry.rig.speechSprite.material.map = nextTex;
        entry.rig.speechSprite.material.needsUpdate = true;
        entry.rig.speechSprite.visible = true;
        entry.rig.speechHideAt = performance.now() + 5000;
        if (oldMap) oldMap.dispose();
      }
    }

    if (activePanel !== 'chat' && bubbleText) {
      const toast: ToastMessage = {
        id: latest.id,
        userId: latest.userId,
        nickname: latest.nickname,
        text: bubbleText.slice(0, 72),
        expiresAt: Date.now() + 7000,
      };
      setToasts((prev) => [...prev.slice(-2), toast]);
      if (latest.userId !== currentUserId) {
        setUnreadCount((c) => Math.min(99, c + 1));
      }
    }
  }, [messages, activePanel, currentUserId]);

  useEffect(() => {
    if (toasts.length === 0 && !actionBanner) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setToasts((prev) => {
        const filtered = prev.filter((t) => t.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
      setActionBanner((cur) => (cur && cur.expiresAt <= now ? null : cur));
    }, 500);
    return () => window.clearInterval(id);
  }, [toasts.length, actionBanner]);

  useEffect(() => {
    if (activePanel === 'chat') {
      setUnreadCount(0);
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activePanel, messages.length]);

  const lastActionIdRef = useRef<string | null>(null);
  const lastLocalActionRef = useRef<{ action: Cinema3DActionId; targetUserId?: string; at: number } | null>(null);
  useEffect(() => {
    if (!latestActionEvent || latestActionEvent.id === lastActionIdRef.current) return;
    lastActionIdRef.current = latestActionEvent.id;

    // Skip duplicate animation if we already triggered this exact self-action optimistically
    const isSelfEcho =
      latestActionEvent.fromUserId === currentUserId &&
      lastLocalActionRef.current &&
      lastLocalActionRef.current.action === latestActionEvent.action &&
      lastLocalActionRef.current.targetUserId === latestActionEvent.targetUserId &&
      Date.now() - lastLocalActionRef.current.at < 1500;

    const st = threeStateRef.current;
    if (st && !isSelfEcho) {
      const rigMap = new Map<string, AvatarRig>();
      st.rigs.forEach((v, k) => rigMap.set(k, v.rig));
      st.animController.triggerEvent(latestActionEvent, rigMap, st.seatByUser);
    }

    const meta = CINEMA_3D_ACTIONS.find((a) => a.id === latestActionEvent.action);
    const emoji = meta?.emoji || '✨';
    const isTargetMe = latestActionEvent.targetUserId === currentUserId;
    const isFromMe = latestActionEvent.fromUserId === currentUserId;

    let text = '';
    let accent: ActionBanner['accent'] = 'sky';
    if (latestActionEvent.action === 'kiss') {
      accent = 'pink';
      if (isTargetMe) {
        text = latestActionEvent.isNeighbor
          ? `💋 ${latestActionEvent.fromNickname} поцеловал(а) вас!`
          : `💋 Вас поцеловали! (${latestActionEvent.fromNickname} отправил(а) воздушный поцелуй)`;
      } else if (latestActionEvent.targetNickname) {
        text = latestActionEvent.isNeighbor
          ? `💋 ${latestActionEvent.fromNickname} целует ${latestActionEvent.targetNickname}`
          : `💋 ${latestActionEvent.fromNickname} отправил(а) воздушный поцелуй для ${latestActionEvent.targetNickname}`;
      } else if (!isFromMe) {
        text = `💋 ${latestActionEvent.fromNickname} отправил(а) воздушный поцелуй`;
      }
    } else if (latestActionEvent.action === 'hug') {
      accent = 'amber';
      if (isTargetMe) {
        text = `🤗 ${latestActionEvent.fromNickname} обнял(а) вас!`;
      } else if (latestActionEvent.targetNickname) {
        text = `🤗 ${latestActionEvent.fromNickname} обнимает ${latestActionEvent.targetNickname}`;
      }
    } else if (meta && !isFromMe) {
      text = `${emoji} ${latestActionEvent.fromNickname}: ${meta.label.toLowerCase()}`;
    }

    if (text) {
      setActionBanner({
        id: latestActionEvent.id,
        text,
        accent,
        expiresAt: Date.now() + (isTargetMe && latestActionEvent.action === 'kiss' ? 4500 : 3200),
      });
    }
  }, [latestActionEvent, currentUserId]);

  // Initialize Three.js WebGL scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setContextLost(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const gl = renderer.getContext();
    let isSoftwareGl = false;
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererStr = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
      isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
    } catch {
      isSoftwareGl = false;
    }

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    const scene = new THREE.Scene();
    const initBg =
      roomTypeRef.current === 'cabin'
        ? themeRef.current === 'newyear' ? '#1c120d' : '#0b0e18'
        : themeRef.current === 'newyear'
        ? '#120d16'
        : '#040712';
    scene.background = new THREE.Color(initBg);
    scene.fog = new THREE.FogExp2(initBg, roomTypeRef.current === 'cabin' ? 0.01 : 0.013);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.45;

    const camera = new THREE.PerspectiveCamera(
      fovRef.current,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      95
    );
    camera.rotation.order = 'YXZ';

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const animController = new Cinema3DAnimationController(scene);
    const rigs = new Map<string, { rig: AvatarRig; key: string }>();
    const headAngles = new Map<string, { yaw: number; pitch: number }>();
    const seatByUser = new Map<string, number>();

    const applyRendererQuality = (q: Cinema3DQuality) => {
      const deviceDpr = window.devicePixelRatio || 1;
      const targetDpr =
        q === 'high' ? Math.min(deviceDpr, 2.0) : Math.min(deviceDpr, 1.0);
      renderer.setPixelRatio(targetDpr);
      renderer.setSize(
        Math.max(1, container.clientWidth),
        Math.max(1, container.clientHeight),
        false
      );
      const enableShadows = q === 'high' && !isSoftwareGl;
      renderer.shadowMap.enabled = enableShadows;
      renderer.shadowMap.type = THREE.PCFShadowMap;
    };

    const state = {
      scene,
      camera,
      renderer,
      room: null as BuiltCinemaRoom | null,
      animController,
      rigs,
      headAngles,
      seatByUser,
      maxAnisotropy,
      isSoftwareGl,
      videoTexture: null as THREE.VideoTexture | null,
      videoTexSourceEl: null as HTMLVideoElement | null,
      lookYaw: 0,
      lookPitch: 0,
      targetYaw: 0,
      targetPitch: 0,
      orbitYaw: 0.28,
      orbitPitch: 0.24,
      targetOrbitYaw: 0.28,
      targetOrbitPitch: 0.24,
      lastSentYaw: 0,
      lastSentPitch: 0,
      lastSentLookAt: 0,
      rebuildRoom: (nextTheme: Cinema3DTheme, nextQuality: Cinema3DQuality) => {
        if (state.room) {
          scene.remove(state.room.root);
          state.room.dispose();
        }
        applyRendererQuality(nextQuality);
        const rt = roomTypeRef.current;
        const bgHex =
          rt === 'cabin'
            ? nextTheme === 'newyear' ? '#1a110c' : '#0b0e1a'
            : rt === 'campfire'
            ? nextTheme === 'newyear' ? '#0e1726' : '#060a14'
            : rt === 'rooftop'
            ? nextTheme === 'newyear' ? '#0f162c' : '#050918'
            : nextTheme === 'newyear'
            ? '#120d16'
            : '#040712';
        scene.background = new THREE.Color(bgHex);
        scene.fog = new THREE.FogExp2(
          bgHex,
          rt === 'cabin' ? 0.009 : nextTheme === 'newyear' ? 0.012 : 0.008
        );
        const castShadows = nextQuality === 'high' && !isSoftwareGl;
        state.room = buildAnyCinema3DRoom(rt, nextTheme, maxAnisotropy, castShadows);
        scene.add(state.room.root);

        const me = participantsRef.current[currentUserIdRef.current];
        state.room.setSeatHighlight(me ? me.seatIndex : rt === 'cinema' ? 24 : 0);
        state.updateVideoTextureBinding();
      },
      updateVideoTextureBinding: () => {
        if (!state.room) return;
        const vid = videoElRef.current;
        const active = isLocalVideoRef.current && Boolean(vid);
        if (active && vid) {
          if (!state.videoTexture || state.videoTexSourceEl !== vid) {
            if (state.videoTexture) state.videoTexture.dispose();
            const vt = new THREE.VideoTexture(vid);
            vt.colorSpace = THREE.SRGBColorSpace;
            vt.minFilter = THREE.LinearFilter;
            vt.magFilter = THREE.LinearFilter;
            vt.generateMipmaps = false;
            state.videoTexture = vt;
            state.videoTexSourceEl = vid;
          }
          const aspect =
            vid.videoWidth > 0 && vid.videoHeight > 0
              ? vid.videoWidth / vid.videoHeight
              : 16 / 9;
          state.room.setVideoTexture(state.videoTexture, aspect);
        } else {
          if (state.videoTexture) {
            state.videoTexture.dispose();
            state.videoTexture = null;
            state.videoTexSourceEl = null;
          }
          state.room.setVideoTexture(null);
        }
      },
      syncAvatars: () => {
        const curParticipants = participantsRef.current;
        const curUsers = usersRef.current;
        const selfId = currentUserIdRef.current;
        const castShadows = qualityRef.current === 'high' && !isSoftwareGl;

        Array.from(rigs.keys()).forEach((uid) => {
          if (!curParticipants[uid]) {
            const existing = rigs.get(uid);
            if (existing) {
              scene.remove(existing.rig.root);
              existing.rig.dispose();
              rigs.delete(uid);
            }
            headAngles.delete(uid);
            seatByUser.delete(uid);
          }
        });

        Object.values(curParticipants).forEach((p) => {
          const isSelf = p.userId === selfId;
          const user = curUsers[p.userId];
          const key = `${avatarKeyOf(p, user, isSelf)}|sh:${castShadows ? 1 : 0}`;
          const existing = rigs.get(p.userId);
          let rig: AvatarRig;

          if (!existing || existing.key !== key) {
            if (existing) {
              scene.remove(existing.rig.root);
              existing.rig.dispose();
            }
            rig = buildRobloxAvatar(
              p.avatar,
              user?.nickname || 'Вы',
              user?.prefix,
              isSelf,
              castShadows,
              roomTypeRef.current === 'cabin' ? 'lounging' : 'seated'
            );
            scene.add(rig.root);
            rigs.set(p.userId, { rig, key });
          } else {
            rig = existing.rig;
          }

          const s = getUnifiedSeatTransform(roomTypeRef.current, p.seatIndex);
          rig.root.position.set(s.x, s.floorY, s.z);
          rig.root.rotation.set(0, s.rotationY, 0);
          seatByUser.set(p.userId, p.seatIndex);

          if (!isSelf) {
            headAngles.set(p.userId, { yaw: p.headYaw || 0, pitch: p.headPitch || 0 });
          }
        });

        if (state.room) {
          const me = curParticipants[selfId];
          state.room.setSeatHighlight(me ? me.seatIndex : roomTypeRef.current === 'cinema' ? 24 : 0);
        }
      },
    };

    threeStateRef.current = state;
    state.rebuildRoom(themeRef.current, qualityRef.current);
    state.syncAvatars();

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let dragging = false;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let lastPointerX = 0;
    let lastPointerY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragging = true;
      pointerStartX = e.clientX;
      pointerStartY = e.clientY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      renderer.domElement.setPointerCapture?.(e.pointerId);
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;

      const sens = cameraModeRef.current === 'first' ? 0.0045 : 0.0075;
      if (cameraModeRef.current === 'first') {
        state.targetYaw = THREE.MathUtils.clamp(state.targetYaw - dx * sens, -1.45, 1.45);
        state.targetPitch = THREE.MathUtils.clamp(state.targetPitch - dy * sens, -0.75, 0.85);
      } else {
        // Full 360° orbit in 3rd-person so user can view their character from front, sides & behind!
        state.targetOrbitYaw = state.targetOrbitYaw - dx * sens;
        state.targetOrbitPitch = THREE.MathUtils.clamp(state.targetOrbitPitch + dy * sens, 0.04, 0.85);
        state.targetYaw = THREE.MathUtils.clamp(Math.sin(state.targetOrbitYaw) * 0.6, -1.1, 1.1);
        state.targetPitch = THREE.MathUtils.clamp(-state.targetOrbitPitch * 0.25, -0.45, 0.45);
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const dist = Math.hypot(e.clientX - pointerStartX, e.clientY - pointerStartY);
      if (dist < 8 && state.room) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(state.room.seatHitBoxes, false);
        if (hits.length > 0) {
          const seatIdx = hits[0].object.userData.seatIndex;
          if (typeof seatIdx === 'number') {
            const occupant = Object.values(participantsRef.current).find(
              (p) => p.seatIndex === seatIdx
            );
            if (!occupant) {
              onSelectSeatRef.current(seatIdx);
            } else if (occupant.userId !== currentUserIdRef.current) {
              const nick = usersRef.current[occupant.userId]?.nickname || 'участником';
              showSeatNotice(`Место занято (${nick})`);
            }
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointercancel', handlePointerUp);

    const resizeNow = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    const resizeObserver = new ResizeObserver(resizeNow);
    resizeObserver.observe(container);
    requestAnimationFrame(resizeNow);

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 8;
    sampleCanvas.height = 8;
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    let lastSampleAt = 0;

    const _camPos = new THREE.Vector3();
    const _lookTarget = new THREE.Vector3();
    const _fwd = new THREE.Vector3();
    const _up = new THREE.Vector3(0, 1, 0);
    const _bounceColor = new THREE.Color();

    let rafId: number | null = null;
    let lastFrameAt = performance.now();
    let lastVideoAspect = 16 / 9;
    const startedAt = lastFrameAt;
    let disposed = false;

    const tick = (now: number) => {
      if (disposed || document.hidden) {
        rafId = null;
        return;
      }

      const q = qualityRef.current;
      const targetFps = fpsRef.current;
      const targetInterval = 1000 / targetFps;

      const elapsedSinceLast = now - lastFrameAt;
      if (elapsedSinceLast < targetInterval * 0.92) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.004, elapsedSinceLast / 1000));
      const elapsed = (now - startedAt) / 1000;
      lastFrameAt = now;

      if (Math.abs(camera.fov - fovRef.current) > 0.05) {
        camera.fov = fovRef.current;
        camera.updateProjectionMatrix();
      }

      state.lookYaw = THREE.MathUtils.damp(state.lookYaw, state.targetYaw, 10, dt);
      state.lookPitch = THREE.MathUtils.damp(state.lookPitch, state.targetPitch, 10, dt);
      state.orbitYaw = THREE.MathUtils.damp(state.orbitYaw, state.targetOrbitYaw, 10, dt);
      state.orbitPitch = THREE.MathUtils.damp(state.orbitPitch, state.targetOrbitPitch, 10, dt);

      if (
        now - state.lastSentLookAt > 120 &&
        (Math.abs(state.lookYaw - state.lastSentYaw) > 0.03 ||
          Math.abs(state.lookPitch - state.lastSentPitch) > 0.03)
      ) {
        state.lastSentLookAt = now;
        state.lastSentYaw = state.lookYaw;
        state.lastSentPitch = state.lookPitch;
        onHeadLookRef.current(
          Number(state.lookYaw.toFixed(3)),
          Number(state.lookPitch.toFixed(3))
        );
      }

      const selfId = currentUserIdRef.current;
      headAngles.set(selfId, { yaw: state.lookYaw, pitch: state.lookPitch });

      const curLayout = layoutRef.current;
      const selfP = participantsRef.current[selfId];
      const seat = getUnifiedSeatTransform(
        curLayout.roomType,
        selfP ? selfP.seatIndex : curLayout.roomType === 'cinema' ? 24 : 0
      );
      const isFirst = cameraModeRef.current === 'first';
      const scr = curLayout.screen;
      const camCfg = curLayout.camera;

      const selfEntry = rigs.get(selfId);
      if (selfEntry) {
        selfEntry.rig.headMeshGroup.visible = !isFirst;
        selfEntry.rig.nameSprite.visible = !isFirst && showNamesRef.current;
      }
      rigs.forEach((entry, uid) => {
        if (uid !== selfId) {
          entry.rig.nameSprite.visible = showNamesRef.current;
        }
      });

      if (isFirst) {
        _fwd.set(0, 0, -1).applyAxisAngle(_up, seat.rotationY);
        _camPos.set(
          seat.x + _fwd.x * camCfg.firstEyeForward,
          seat.floorY + camCfg.firstEyeOffsetY,
          seat.z + _fwd.z * camCfg.firstEyeForward
        );
        camera.position.copy(_camPos);

        const distToScreen = Math.hypot(scr.centerX - _camPos.x, scr.centerZ - _camPos.z);
        const basePitch = Math.atan2(scr.centerY - _camPos.y, distToScreen);
        camera.rotation.set(
          THREE.MathUtils.clamp(basePitch + state.lookPitch, -1.0, 1.0),
          seat.rotationY + state.lookYaw,
          0
        );
      } else {
        // Clear elevated 360° orbit camera framing the user's own avatar AND the room screen/TV
        const radius = camCfg.thirdRadius;
        const yawWorld = seat.rotationY + state.orbitYaw;
        const elevY = seat.floorY + camCfg.thirdBaseY + Math.sin(state.orbitPitch) * camCfg.thirdElevScale;
        const horiz = Math.cos(state.orbitPitch) * radius;
        _camPos.set(
          seat.x + Math.sin(yawWorld) * horiz,
          elevY,
          seat.z + Math.cos(yawWorld) * horiz
        );
        camera.position.copy(_camPos);
        _lookTarget.set(seat.x, seat.floorY + camCfg.thirdLookY, seat.z);
        const behindFactor = Math.max(0, Math.cos(state.orbitYaw));
        _lookTarget.lerp(
          new THREE.Vector3(scr.centerX, scr.centerY - 0.55, scr.centerZ),
          behindFactor * camCfg.screenTiltFactor
        );
        camera.lookAt(_lookTarget);
      }

      const vid = videoElRef.current;
      if (state.videoTexture && vid && vid.videoWidth > 0 && vid.videoHeight > 0 && state.room) {
        const aspect = vid.videoWidth / vid.videoHeight;
        if (Math.abs(aspect - lastVideoAspect) > 0.02) {
          lastVideoAspect = aspect;
          state.room.setVideoTexture(state.videoTexture, aspect);
        }
      }

      if (
        q !== 'low' &&
        sampleCtx &&
        state.room &&
        state.videoTexture &&
        vid &&
        vid.readyState >= 2 &&
        now - lastSampleAt > (q === 'high' ? 200 : 280)
      ) {
        lastSampleAt = now;
        try {
          sampleCtx.drawImage(vid, 0, 0, 8, 8);
          const data = sampleCtx.getImageData(0, 0, 8, 8).data;
          let r = 0;
          let g = 0;
          let b = 0;
          for (let i = 0; i < data.length; i += 4) {
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
          }
          const cnt = data.length / 4;
          r = r / cnt / 255;
          g = g / cnt / 255;
          b = b / cnt / 255;
          const lum = r * 0.299 + g * 0.587 + b * 0.114;
          _bounceColor.setRGB(Math.max(0.18, r), Math.max(0.18, g), Math.max(0.22, b));
          state.room.screenBounceLight.color.lerp(_bounceColor, 0.35);
          state.room.screenBounceLight.intensity = 1.2 + lum * 2.6;
        } catch {}
      }

      const rigMap = new Map<string, AvatarRig>();
      rigs.forEach((v, k) => rigMap.set(k, v.rig));
      let bedContext:
        | { posesByUser: Map<string, string | undefined>; seatByUser: Map<string, number> }
        | undefined;
      if (roomTypeRef.current === 'cabin') {
        const posesByUser = new Map<string, string | undefined>();
        Object.values(participantsRef.current).forEach((p) => {
          posesByUser.set(p.userId, p.pose || 'sit_chill');
        });
        bedContext = { posesByUser, seatByUser };
      }
      animController.update(dt, elapsed, rigMap, headAngles, bedContext);
      state.room?.updateAmbient(elapsed, dt, q);

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else if (rafId === null && !disposed) {
        lastFrameAt = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibility);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointercancel', handlePointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      animController.dispose();
      rigs.forEach((v) => {
        scene.remove(v.rig.root);
        v.rig.dispose();
      });
      rigs.clear();
      if (state.videoTexture) state.videoTexture.dispose();
      if (state.room) state.room.dispose();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      threeStateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    threeStateRef.current?.rebuildRoom(theme, quality);
  }, [theme, quality]);

  useEffect(() => {
    threeStateRef.current?.syncAvatars();
  }, [effectiveParticipants, users, effectiveUserId]);

  useEffect(() => {
    threeStateRef.current?.updateVideoTextureBinding();
  }, [videoElement, isLocalVideoActive, currentTrack?.id]);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed) return;
    onSendMessage(trimmed, replyTo || undefined);
    setChatText('');
    setReplyTo(null);
  };

  const handleReplyFromToast = (t: ToastMessage) => {
    setReplyTo({
      id: t.id,
      userId: t.userId,
      nickname: t.nickname,
      text: t.text,
    });
    setToasts((prev) => prev.filter((item) => item.id !== t.id));
    setActivePanel('chat');
  };

  const executeAction = (
    action: Cinema3DActionId,
    targetUserId?: string,
    sideLabel?: 'слева' | 'справа'
  ) => {
    const meta = CINEMA_3D_ACTIONS.find((a) => a.id === action);

    // Trigger immediately on local avatar so animations always work right away (even solo!)
    const selfP = effectiveParticipants[effectiveUserId];
    const targetP = targetUserId ? effectiveParticipants[targetUserId] : undefined;
    const isNeighbor = Boolean(
      selfP && targetP && isSameRowNeighbor(selfP.seatIndex, targetP.seatIndex, roomType)
    );
    const targetNick = targetP ? users[targetP.userId]?.nickname || 'Гость' : undefined;
    const localEvent: Cinema3DActionEvent = {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      fromUserId: effectiveUserId,
      fromNickname: users[currentUserId]?.nickname || 'Вы',
      targetUserId: targetP?.userId,
      targetNickname: targetNick,
      action,
      isNeighbor,
      timestamp: Date.now(),
    };
    lastLocalActionRef.current = { action, targetUserId: targetP?.userId, at: Date.now() };
    const st = threeStateRef.current;
    if (st) {
      const rigMap = new Map<string, AvatarRig>();
      st.rigs.forEach((v, k) => rigMap.set(k, v.rig));
      st.animController.triggerEvent(localEvent, rigMap, st.seatByUser);
    }

    if (meta) {
      let bannerText = `${meta.emoji} ${meta.label}`;
      if (targetNick) {
        if (action === 'hug') {
          bannerText = isNeighbor
            ? `🤗 Вы обняли ${targetNick}${sideLabel ? ` (${sideLabel})` : ''}`
            : `🤗 Вы отправили объятия для ${targetNick}`;
        } else if (action === 'kiss') {
          bannerText = isNeighbor
            ? `💋 Вы поцеловали ${targetNick}${sideLabel ? ` (${sideLabel})` : ''}`
            : `💋 Вы отправили воздушный поцелуй для ${targetNick}`;
        }
      }
      setActionBanner({
        id: localEvent.id,
        text: bannerText,
        accent: action === 'kiss' ? 'pink' : action === 'hug' ? 'amber' : 'sky',
        expiresAt: Date.now() + 2600,
      });
    }

    // Close picker & actions drawer so user immediately sees their character performing the animation!
    setPendingTargetAction(null);
    setActivePanel('none');
    onTriggerAction(action, targetP?.userId);
  };

  const handleTriggerQuickAction = (action: Cinema3DActionId) => {
    if (action === 'hug' || action === 'kiss') {
      setPendingTargetAction(action);
      return;
    }
    executeAction(action);
  };

  const occupantBySeat = useMemo(() => {
    const map = new Map<number, { userId: string; nickname: string }>();
    Object.values(effectiveParticipants).forEach((p) => {
      map.set(p.seatIndex, {
        userId: p.userId,
        nickname: users[p.userId]?.nickname || 'Вы',
      });
    });
    return map;
  }, [effectiveParticipants, users]);

  const togglePanel = (panel: ActivePanel) => {
    setPendingTargetAction(null);
    setActivePanel((cur) => (cur === panel ? 'none' : panel));
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#050814] select-none z-0">
      {/* Isolated full-viewport WebGL canvas */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full touch-none" />

      {/* Fallback when WebGL context is lost */}
      {contextLost && (
        <div
          className="absolute inset-0 z-40 flex flex-col items-center justify-center p-6 text-center"
          style={{ backgroundColor: 'rgba(6, 9, 20, 0.96)' }}
        >
          <AlertTriangle className="w-10 h-10 text-amber-400 mb-3" />
          <p className="text-sm font-semibold text-white">3D-контекст WebGL был сброшен</p>
          <p className="text-xs text-neutral-400 mt-1 max-w-xs">
            Попробуйте закрыть и снова открыть 3D-зал или выберите «Низкое» качество графики.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="mt-4 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
          >
            Вернуться к видео
          </button>
        </div>
      )}

      {/* Top-Left minimal status & playback badge */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-6.5rem)] pointer-events-none">
        <button
          type="button"
          onClick={() => setShowSeatMap(true)}
          className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium text-neutral-100 hover:border-rose-400/60 transition cursor-pointer"
          style={SOLID_PANEL_STYLE}
          title="Нажмите, чтобы выбрать место"
        >
          <span className="px-1.5 py-0.5 rounded bg-fuchsia-600 text-[9px] font-bold uppercase tracking-wide text-white">
            {roomMeta.emoji}
          </span>
          <span className="truncate">{formatUnifiedSeatLabel(roomType, selfSeatIndex)}</span>
        </button>

        {isLocalVideoActive && videoElement && (
          <button
            type="button"
            onClick={onTogglePlay}
            className="pointer-events-auto flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold text-white hover:bg-neutral-800 cursor-pointer"
            style={SOLID_PANEL_STYLE}
            title={isHost ? 'Пауза / Воспроизведение' : 'Пауза / Воспроизведение (синхронизация)'}
          >
            {isPlaying ? <Pause className="w-3 h-3 text-amber-300" /> : <Play className="w-3 h-3 text-emerald-400" />}
            <span className="hidden sm:inline">{isPlaying ? 'Пауза' : 'Пуск'}</span>
          </button>
        )}

        {!isLocalVideoActive && (
          <div
            className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] text-amber-200"
            style={{ backgroundColor: 'rgba(69, 26, 3, 0.92)', borderColor: 'rgba(245, 158, 11, 0.45)' }}
          >
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="truncate max-w-[240px]">3D-экран работает только с локальными файлами</span>
          </div>
        )}
      </div>

      {/* Top-Right exit button */}
      <button
        type="button"
        onClick={onClose}
        className="absolute top-3 right-3 z-20 flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-semibold text-white hover:bg-rose-600 transition cursor-pointer"
        style={SOLID_PANEL_STYLE}
        title="Выйти из 3D-зала"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">К видео</span>
      </button>

      {/* Action Banner */}
      {actionBanner && (
        <div
          className="absolute top-14 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-2xl border text-xs sm:text-sm font-semibold text-white shadow-xl text-center max-w-[90%]"
          style={{
            backgroundColor:
              actionBanner.accent === 'pink'
                ? 'rgba(136, 19, 55, 0.95)'
                : actionBanner.accent === 'amber'
                ? 'rgba(120, 53, 15, 0.95)'
                : 'rgba(12, 74, 110, 0.95)',
            borderColor:
              actionBanner.accent === 'pink'
                ? 'rgba(251, 113, 133, 0.65)'
                : actionBanner.accent === 'amber'
                ? 'rgba(251, 191, 36, 0.65)'
                : 'rgba(56, 189, 248, 0.65)',
          }}
        >
          {actionBanner.text}
        </div>
      )}

      {/* Seat occupied notice */}
      {seatNotice && (
        <div
          className="absolute top-24 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full border text-[11px] font-medium text-amber-200"
          style={{ backgroundColor: 'rgba(24, 16, 10, 0.95)', borderColor: 'rgba(245, 158, 11, 0.45)' }}
        >
          {seatNotice}
        </div>
      )}

      {/* Floating side message toasts (click to quick-reply) */}
      {activePanel !== 'chat' && toasts.length > 0 && (
        <div className="absolute right-3 bottom-20 z-20 flex flex-col items-end gap-1.5 max-w-[240px] sm:max-w-[280px]">
          {toasts.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleReplyFromToast(t)}
              className="text-left w-full px-2.5 py-1.5 rounded-xl border text-[11px] text-neutral-100 hover:border-sky-400/60 transition cursor-pointer shadow-lg"
              style={SOLID_PANEL_STYLE}
              title="Нажмите, чтобы ответить"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sky-300 truncate">{t.nickname}</span>
                <Reply className="w-3 h-3 text-neutral-400 shrink-0" />
              </div>
              <p className="text-neutral-200 line-clamp-2 break-words mt-0.5">{t.text}</p>
            </button>
          ))}
        </div>
      )}

      {/* Compact Pop-Up Drawer (Actions, Settings, Chat) */}
      {activePanel !== 'none' && (
        <div
          className="absolute left-3 right-3 sm:left-auto sm:right-3 bottom-18 z-30 sm:w-[350px] max-h-[62%] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
          style={SOLID_PANEL_STYLE}
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              {activePanel === 'actions' && pendingTargetAction && (
                <button
                  type="button"
                  onClick={() => setPendingTargetAction(null)}
                  className="p-0.5 rounded-lg text-neutral-300 hover:text-white hover:bg-white/10 cursor-pointer"
                  title="Назад к действиям"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              <span className="text-xs font-bold text-white truncate">
                {activePanel === 'poses' && 'Позы на кровати'}
                {activePanel === 'actions' && !pendingTargetAction && 'Действия и эмоции'}
                {activePanel === 'actions' &&
                  pendingTargetAction === 'hug' &&
                  '🤗 Кого обнять?'}
                {activePanel === 'actions' &&
                  pendingTargetAction === 'kiss' &&
                  '💋 Кого поцеловать?'}
                {activePanel === 'settings' && `${roomMeta.emoji} ${roomMeta.shortName}`}
                {activePanel === 'chat' && 'Чат комнаты'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingTargetAction(null);
                setActivePanel('none');
              }}
              className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3 overflow-y-auto flex-1 text-xs text-neutral-200">
            {activePanel === 'poses' && roomType === 'cabin' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setPoseTab('solo')}
                    className={`py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                      poseTab === 'solo'
                        ? 'bg-rose-600 text-white shadow'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    Раздельные
                  </button>
                  <button
                    type="button"
                    onClick={() => setPoseTab('pair')}
                    className={`py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1 ${
                      poseTab === 'pair'
                        ? 'bg-rose-600 text-white shadow'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    Парные
                    <span className="text-[9px] px-1 rounded bg-black/30">{occupantCount}/2</span>
                  </button>
                </div>

                {poseTab === 'pair' && occupantCount < 2 && (
                  <div className="px-2.5 py-2 rounded-xl bg-amber-950/60 border border-amber-500/35 text-[10px] text-amber-200 leading-relaxed">
                    Парные позы синхронизируются для двоих. Пригласите партнёра на кровать, чтобы включить их.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  {CINEMA_3D_POSES.filter((p) => p.mode === poseTab).map((p) => {
                    const isCurrent = selfPose === p.id;
                    const disabled = p.mode === 'pair' && occupantCount < 2;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => handleSelectPose(p.id)}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition ${
                          disabled
                            ? 'bg-slate-900/40 border-slate-800 text-neutral-500 cursor-not-allowed'
                            : isCurrent
                            ? 'bg-rose-700/80 border-rose-300/70 text-white cursor-pointer shadow'
                            : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-neutral-100 cursor-pointer'
                        }`}
                      >
                        <span className="text-base leading-none shrink-0">{p.emoji}</span>
                        <span className="text-[11px] font-medium truncate">{p.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activePanel === 'actions' && pendingTargetAction && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                  Выберите игрока слева или справа
                </div>

                {/* Visual 3-column cinema row: Left | You | Right */}
                <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-stretch">
                  {/* LEFT seat */}
                  <button
                    type="button"
                    disabled={!leftNeighbor}
                    onClick={() =>
                      leftNeighbor && executeAction(pendingTargetAction, leftNeighbor.userId, 'слева')
                    }
                    className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition min-h-[96px] ${
                      leftNeighbor
                        ? pendingTargetAction === 'kiss'
                          ? 'bg-rose-950/70 hover:bg-rose-900/80 border-rose-400/60 text-white cursor-pointer'
                          : 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-400/60 text-white cursor-pointer'
                        : 'bg-slate-900/60 border-slate-800 text-neutral-500 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
                      <ArrowLeft className="w-3 h-3" />
                      <span>Слева</span>
                    </div>
                    <Armchair className="w-5 h-5 my-1 opacity-90" />
                    {leftNeighbor ? (
                      <>
                        <span className="text-[11px] font-bold truncate max-w-full">
                          {users[leftNeighbor.userId]?.nickname || 'Гость'}
                        </span>
                        <span className="text-[9px] opacity-75 mt-0.5">
                          {adjacentSeats.leftAcrossAisle
                            ? 'Через проход'
                            : formatUnifiedSeatLabel(roomType, leftNeighbor.seatIndex)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[10px] font-medium">
                        {adjacentSeats.leftSeatIndex === null ? 'Край' : 'Пусто'}
                      </span>
                    )}
                  </button>

                  {/* YOU marker */}
                  <div className="flex flex-col items-center justify-center px-2 py-2 rounded-xl bg-slate-900 border border-slate-700/80 text-center">
                    <span className="text-[9px] uppercase font-bold text-sky-400">Вы</span>
                    <span className="text-[10px] text-neutral-300 font-semibold mt-1">
                      {roomType === 'cabin'
                        ? selfSeatIndex === 0
                          ? 'Лев.'
                          : 'Пр.'
                        : roomType === 'rooftop'
                        ? `П.${(selfSeatIndex % 6) + 1}`
                        : roomType === 'campfire'
                        ? `№${selfSeatIndex + 1}`
                        : `М.${(selfSeatIndex % 10) + 1}`}
                    </span>
                  </div>

                  {/* RIGHT seat */}
                  <button
                    type="button"
                    disabled={!rightNeighbor}
                    onClick={() =>
                      rightNeighbor && executeAction(pendingTargetAction, rightNeighbor.userId, 'справа')
                    }
                    className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition min-h-[96px] ${
                      rightNeighbor
                        ? pendingTargetAction === 'kiss'
                          ? 'bg-rose-950/70 hover:bg-rose-900/80 border-rose-400/60 text-white cursor-pointer'
                          : 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-400/60 text-white cursor-pointer'
                        : 'bg-slate-900/60 border-slate-800 text-neutral-500 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
                      <span>Справа</span>
                      <ArrowRight className="w-3 h-3" />
                    </div>
                    <Armchair className="w-5 h-5 my-1 opacity-90" />
                    {rightNeighbor ? (
                      <>
                        <span className="text-[11px] font-bold truncate max-w-full">
                          {users[rightNeighbor.userId]?.nickname || 'Гость'}
                        </span>
                        <span className="text-[9px] opacity-75 mt-0.5">
                          {adjacentSeats.rightAcrossAisle
                            ? 'Через проход'
                            : formatUnifiedSeatLabel(roomType, rightNeighbor.seatIndex)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[10px] font-medium">
                        {adjacentSeats.rightSeatIndex === null ? 'Край' : 'Пусто'}
                      </span>
                    )}
                  </button>
                </div>

                {!leftNeighbor && !rightNeighbor && (
                  <p className="text-[10px] text-neutral-400 text-center leading-relaxed">
                    На соседних местах слева и справа пока никого нет.
                  </p>
                )}

                {farParticipants.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-white/10">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      {pendingTargetAction === 'kiss'
                        ? 'Другие участники (воздушный поцелуй)'
                        : 'Другие участники (на расстоянии)'}
                    </div>
                    <div className="space-y-1 max-h-[120px] overflow-y-auto pr-0.5">
                      {farParticipants.map((p) => {
                        const nick = users[p.userId]?.nickname || 'Гость';
                        return (
                          <button
                            key={p.userId}
                            type="button"
                            onClick={() => executeAction(pendingTargetAction, p.userId)}
                            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-left transition cursor-pointer"
                          >
                            <span className="font-semibold text-neutral-100 truncate">{nick}</span>
                            <span className="text-[10px] text-neutral-400 shrink-0 ml-2">
                              {formatUnifiedSeatLabel(roomType, p.seatIndex)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => executeAction(pendingTargetAction)}
                  className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-neutral-200 transition cursor-pointer"
                >
                  {pendingTargetAction === 'kiss'
                    ? '💋 Воздушный поцелуй в зал'
                    : '🤗 Обнять без цели'}
                </button>
              </div>
            )}

            {activePanel === 'actions' && !pendingTargetAction && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  {CINEMA_3D_ACTIONS.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => handleTriggerQuickAction(act.id)}
                      className="flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-left transition cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-base leading-none shrink-0">{act.emoji}</span>
                        <span className="text-[11px] font-medium text-neutral-100 truncate">
                          {act.label}
                        </span>
                      </div>
                      {act.needsTarget && neighborCount > 0 && (
                        <span className="px-1 py-0.5 rounded bg-rose-600/80 text-[9px] font-bold text-white shrink-0">
                          {neighborCount}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-neutral-400 leading-relaxed">
                  Нажмите «Обнять» или «Поцеловать», чтобы выбрать игрока слева или справа. Также работает из чата: «поцеловать», «обнять», «помахать», «похлопать» и др.
                </p>
              </div>
            )}

            {activePanel === 'settings' && (
              <div className="space-y-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-1.5">
                    Атмосфера ({roomMeta.shortName}) {!isHost && '· меняет хост'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {roomMeta.themes.map((t) => {
                      const info = CINEMA_3D_THEME_LABELS[t];
                      const active = theme === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          disabled={!isHost}
                          onClick={() => handleSetTheme(t)}
                          className={`py-2 px-2 rounded-xl border font-semibold transition ${
                            !isHost ? 'cursor-not-allowed opacity-75' : 'cursor-pointer'
                          } ${
                            active
                              ? t === 'newyear'
                                ? 'bg-rose-700 border-amber-300/70 text-white'
                                : 'bg-indigo-700 border-sky-300/70 text-white'
                              : 'bg-slate-900 border-slate-700 text-neutral-300'
                          }`}
                        >
                          {info.emoji} {info.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-1.5">
                    Качество графики
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSetQuality(opt.id)}
                        className={`text-left px-2.5 py-2 rounded-xl border cursor-pointer ${
                          quality === opt.id
                            ? 'bg-sky-700 border-sky-400 text-white'
                            : 'bg-slate-900 border-slate-700 text-neutral-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="font-semibold text-[11px]">{opt.label}</div>
                        <div className="text-[9px] opacity-80 leading-tight mt-0.5">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-1.5">
                    Частота кадров (FPS)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([30, 60] as Cinema3DFps[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => handleSetFps(f)}
                        className={`py-2 rounded-xl border font-bold text-xs cursor-pointer ${
                          fps === f
                            ? 'bg-emerald-700 border-emerald-400 text-white'
                            : 'bg-slate-900 border-slate-700 text-neutral-300 hover:bg-slate-800'
                        }`}
                      >
                        {f} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-1">
                    <span>Угол обзора (FOV)</span>
                    <span className="font-mono text-white">{fov}°</span>
                  </div>
                  <input
                    type="range"
                    min={45}
                    max={95}
                    value={fov}
                    onChange={(e) => handleSetFov(Number(e.target.value))}
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleToggleNames}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-neutral-200 hover:bg-slate-800 cursor-pointer"
                >
                  <span>Ники над головой</span>
                  {showNames ? (
                    <Eye className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <EyeOff className="w-4 h-4 text-neutral-500" />
                  )}
                </button>

                {isHost && (
                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      Управление хоста
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePanel('none');
                        onOpenRoomSwitcher();
                      }}
                      className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-fuchsia-950/70 hover:bg-fuchsia-900/80 border border-fuchsia-400/50 text-fuchsia-100 text-[11px] font-semibold cursor-pointer"
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      <span>Сменить 3D-комнату</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePanel('none');
                        onCloseRoom();
                      }}
                      className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-rose-950/70 hover:bg-rose-900/80 border border-rose-500/50 text-rose-200 text-[11px] font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Закрыть 3D для всех</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {activePanel === 'chat' && (
              <div className="flex flex-col h-full min-h-[220px] max-h-[340px]">
                <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 mb-2">
                  {messages.slice(-50).map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl px-2.5 py-1.5 border text-[11px] ${
                        m.type === 'system'
                          ? 'bg-slate-900/70 border-slate-800 text-neutral-400 text-center italic'
                          : m.userId === currentUserId
                          ? 'bg-rose-950/70 border-rose-500/35 text-neutral-100'
                          : 'bg-slate-900 border-slate-700/80 text-neutral-100'
                      }`}
                    >
                      {m.type !== 'system' && (
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="font-semibold text-sky-300 truncate">{m.nickname}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTo({
                                id: m.id,
                                userId: m.userId,
                                nickname: m.nickname,
                                text: (m.text || '').slice(0, 60),
                              })
                            }
                            className="text-neutral-400 hover:text-white cursor-pointer"
                            title="Ответить"
                          >
                            <Reply className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                      {m.replyTo && (
                        <div className="text-[10px] text-neutral-400 border-l-2 border-sky-500/60 pl-1.5 mb-0.5 truncate">
                          {m.replyTo.nickname}: {m.replyTo.text}
                        </div>
                      )}
                      <div className="break-words">
                        {m.text || (m.stickerId ? 'Стикер' : 'Медиа')}
                      </div>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>

                {replyTo && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1 mb-1 rounded-lg bg-sky-950/80 border border-sky-500/40 text-[10px] text-sky-200">
                    <span className="truncate">Ответ для {replyTo.nickname}: {replyTo.text}</span>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="text-neutral-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                <form onSubmit={handleSendChat} className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="Сообщение или действие (поцеловать...)"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder-neutral-500 outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    className="p-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white shrink-0 cursor-pointer"
                    title="Отправить"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Room-Aware Seat Map Modal */}
      {showSeatMap && (
        <CinemaSeatMap
          roomType={roomType}
          currentUserId={effectiveUserId}
          occupantBySeat={occupantBySeat}
          onSelectSeat={(idx) => onSelectSeat(idx)}
          onSeatTaken={(nick) => showSeatNotice(`Место занято (${nick})`)}
          onClose={() => setShowSeatMap(false)}
        />
      )}

      {/* Dedicated Full-Screen 3D Wardrobe / Avatar Studio */}
      {showAvatarStudio && (
        <AvatarStudio3D
          initialAvatar={avatarDraft}
          nickname={users[currentUserId]?.nickname || 'Вы'}
          prefix={users[currentUserId]?.prefix}
          onChange={handleAvatarChange}
          onClose={() => setShowAvatarStudio(false)}
        />
      )}

      {/* Collapsible Compact Bottom Control Dock (no ugly horizontal scrollbar!) */}
      <div
        className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-1.5 py-1 rounded-2xl border max-w-[calc(100%-1rem)]"
        style={SOLID_PANEL_STYLE}
      >
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="p-1.5 rounded-xl text-neutral-300 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          title={dockCollapsed ? 'Показать панель 3D' : 'Свернуть панель 3D'}
        >
          {dockCollapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {!dockCollapsed && (
          <>
            <button
              type="button"
              onClick={() => handleSetCameraMode(cameraMode === 'first' ? 'third' : 'first')}
              className="px-2 py-1.5 rounded-xl text-[11px] font-semibold text-white bg-slate-800 hover:bg-slate-700 border border-slate-600 shrink-0 cursor-pointer"
              title="Переключить вид от 1-го / 3-го лица"
            >
              {cameraMode === 'first' ? '1-е' : '3-е'}
            </button>

            <button
              type="button"
              onClick={handleFocusScreen}
              className="p-1.5 rounded-xl text-sky-300 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
              title="Фокус на экран"
            >
              <Crosshair className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowSeatMap(true)}
              className="p-1.5 rounded-xl text-neutral-200 hover:bg-rose-600 hover:text-white shrink-0 cursor-pointer"
              title="Выбор места (стулья)"
            >
              <Armchair className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowAvatarStudio(true)}
              className="p-1.5 rounded-xl text-neutral-200 hover:bg-violet-600 hover:text-white shrink-0 cursor-pointer"
              title="Примерочная персонажа 3D"
            >
              <UserIcon className="w-4 h-4" />
            </button>

            {roomType === 'cabin' && (
              <button
                type="button"
                onClick={() => togglePanel('poses')}
                className={`p-1.5 rounded-xl shrink-0 cursor-pointer ${
                  activePanel === 'poses' ? 'bg-rose-600 text-white' : 'text-rose-300 hover:bg-white/10'
                }`}
                title="Позы на кровати (парные и раздельные)"
              >
                <BedDouble className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => togglePanel('actions')}
              className={`p-1.5 rounded-xl shrink-0 cursor-pointer ${
                activePanel === 'actions' ? 'bg-amber-600 text-white' : 'text-neutral-200 hover:bg-white/10'
              }`}
              title="Действия (поцеловать, обнять...)"
            >
              <Smile className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => togglePanel('settings')}
              className={`p-1.5 rounded-xl shrink-0 cursor-pointer ${
                activePanel === 'settings' ? 'bg-sky-600 text-white' : 'text-neutral-200 hover:bg-white/10'
              }`}
              title="Атмосфера, графика и FOV"
            >
              <Settings2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => togglePanel('chat')}
              className={`relative p-1.5 rounded-xl shrink-0 cursor-pointer ${
                activePanel === 'chat' ? 'bg-emerald-600 text-white' : 'text-neutral-200 hover:bg-white/10'
              }`}
              title="Открыть чат"
            >
              <MessageSquare className="w-4 h-4" />
              {unreadCount > 0 && activePanel !== 'chat' && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-rose-500 text-[9px] font-bold text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {isHost && roomMeta.themes.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const next = roomMeta.themes.find((t) => t !== theme) || roomMeta.defaultTheme;
                  handleSetTheme(next);
                }}
                className="p-1.5 rounded-xl text-amber-300 hover:bg-white/10 shrink-0 cursor-pointer hidden sm:flex"
                title={`Сменить атмосферу (сейчас: ${CINEMA_3D_THEME_LABELS[theme].label})`}
              >
                <Sparkles className="w-4 h-4" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
