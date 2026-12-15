import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Zap,
  Clock,
  MessageSquare,
  Loader2,
  Film,
  AlertCircle,
  RotateCcw,
  UploadCloud,
  PanelRightClose,
  PanelRightOpen,
  Check,
  X,
  FolderOpen,
  HardDrive,
  AlertTriangle,
  Pencil,
  Share2,
  Download,
  SkipForward,
} from 'lucide-react';
import type {
  PlaylistItem,
  RoomPlaybackState,
  DanmakuItem,
  FloatingEmojiItem,
  ReadyCheckState,
  User,
  DrawPointInput,
  DrawStrokePacket,
} from '../types/watchparty.ts';
import type { P2PDownloadState } from '../hooks/useP2PFileSwarm.ts';
import { formatTime, parseTime, formatBytes } from '../utils/format.ts';
import { resolveServerUrl } from '../utils/serverConfig.ts';
import { DanmakuOverlay, FloatingEmojisOverlay } from './DanmakuOverlay.tsx';

interface VideoPlayerProps {
  currentTrack: PlaylistItem | undefined;
  playlist: PlaylistItem[];
  currentTrackIndex: number;
  isHost: boolean;
  playbackState: RoomPlaybackState;
  bufferingUsers: string[];
  danmakuItems: DanmakuItem[];
  floatingEmojis?: FloatingEmojiItem[];
  isTheaterMode?: boolean;
  ambilightEnabled?: boolean;
  videoDrawEnabled?: boolean;
  videoDrawColor?: string;
  clockOffsetMs?: number;
  localFileUrl?: string;
  localFileMismatch?: string;
  p2pEnabled?: boolean;
  onToggleP2P?: (enabled: boolean) => void;
  p2pDownload?: P2PDownloadState;
  p2pSeedersCount?: number;
  readyCheck?: ReadyCheckState | null;
  users?: Record<string, User>;
  currentUserId?: string;
  onPlay: (currentTime: number) => void;
  onPause: (currentTime: number) => void;
  onSeek: (targetTime: number) => void;
  onForcePlay: () => void;
  onBufferingStart: () => void;
  onBufferingEnd: () => void;
  onTrackEnded: () => void;
  onProgressReport?: (currentTime: number) => void;
  onTriggerUpload?: () => void;
  onOpenParticipants?: () => void;
  onPickLocalFileForCurrentTrack?: () => void;
  onPickLocalFolder?: () => void;
  onPickLocalFiles?: () => void;
  onStartP2PDownload?: () => void;
  onTogglePauseP2PDownload?: () => void;
  onCancelP2PDownload?: () => void;
  onEmitDrawPoints?: (payload: {
    strokeId: string;
    color: string;
    points: DrawPointInput[];
  }) => void;
  subscribeRemoteDraw?: (cb: (packet: DrawStrokePacket) => void) => () => void;
  onDisableVideoDraw?: () => void;
  onToggleTheater?: () => void;
  onStartReadyCheck?: () => void;
  onCancelReadyCheck?: () => void;
  onConfirmReady?: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  currentTrack,
  playlist,
  currentTrackIndex,
  isHost,
  playbackState,
  bufferingUsers,
  danmakuItems,
  floatingEmojis = [],
  isTheaterMode,
  ambilightEnabled = true,
  videoDrawEnabled = false,
  videoDrawColor = '#f43f5e',
  clockOffsetMs = 0,
  localFileUrl,
  localFileMismatch,
  p2pEnabled = false,
  onToggleP2P,
  p2pDownload,
  p2pSeedersCount = 0,
  readyCheck = null,
  users = {},
  currentUserId = '',
  onPlay,
  onPause,
  onSeek,
  onForcePlay,
  onBufferingStart,
  onBufferingEnd,
  onTrackEnded,
  onProgressReport,
  onTriggerUpload,
  onOpenParticipants,
  onPickLocalFileForCurrentTrack,
  onPickLocalFolder,
  onPickLocalFiles,
  onStartP2PDownload,
  onTogglePauseP2PDownload,
  onCancelP2PDownload,
  onEmitDrawPoints,
  subscribeRemoteDraw,
  onDisableVideoDraw,
  onToggleTheater,
  onStartReadyCheck,
  onCancelReadyCheck,
  onConfirmReady,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const seekbarRef = useRef<HTMLDivElement>(null);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ambientCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDraggingSeekRef = useRef(false);
  const lastProgressReportRef = useRef<number>(0);
  const lastReportedSecondRef = useRef<number>(-1);

  // Collaborative video drawing state (pure refs -> 0 React re-renders during 60fps fade)
  const drawStrokesRef = useRef<
    Array<{
      id: string;
      color: string;
      points: Array<{ x: number; y: number; t: number }>;
    }>
  >([]);
  const drawRafRef = useRef<number | null>(null);
  const isDrawingRef = useRef(false);
  const activeStrokeIdRef = useRef<string>('');
  const lastAddedDrawPtRef = useRef<{ x: number; y: number } | null>(null);
  const pendingDrawBatchRef = useRef<{
    strokeId: string;
    color: string;
    points: DrawPointInput[];
  } | null>(null);
  const videoDrawColorRef = useRef(videoDrawColor);
  videoDrawColorRef.current = videoDrawColor;
  const onEmitDrawPointsRef = useRef(onEmitDrawPoints);
  onEmitDrawPointsRef.current = onEmitDrawPoints;

  // Sync reference anchor: { currentTime, serverTimestamp }
  const syncAnchorRef = useRef<{ currentTime: number; serverTimestamp: number }>({
    currentTime: playbackState.currentTime,
    serverTimestamp: playbackState.lastUpdatedServerTime,
  });

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [danmakuEnabled, setDanmakuEnabled] = useState(true);
  const [exactTimeInput, setExactTimeInput] = useState('');
  const [timeInputError, setTimeInputError] = useState('');
  const [hoverSeekTime, setHoverSeekTime] = useState<number | null>(null);
  const [hoverSeekPos, setHoverSeekPos] = useState(0);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [scrubbingTime, setScrubbingTime] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageDimensions, setStageDimensions] = useState<{ width: number; height: number } | null>(null);

  const [bufferAheadSeconds, setBufferAheadSeconds] = useState(0);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [hasPlaybackStarted, setHasPlaybackStarted] = useState(false);
  const [centerFlash, setCenterFlash] = useState<{ id: number; type: 'play' | 'pause' } | null>(null);
  const [ambientGlow, setAmbientGlow] = useState<string>('');

  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;
  const durationRef = useRef(0);
  durationRef.current = duration;
  const playbackRateRef = useRef(1.0);
  const isPlayingRef = useRef(playbackState.isPlaying);
  isPlayingRef.current = playbackState.isPlaying;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const clockOffsetRef = useRef(clockOffsetMs);
  clockOffsetRef.current = clockOffsetMs;
  const lastHardSeekAtRef = useRef(0);

  const getServerNow = useCallback(() => Date.now() + clockOffsetRef.current, []);

  const safePlay = useCallback((video: HTMLVideoElement) => {
    video
      .play()
      .then(() => {
        setAutoplayBlocked(false);
      })
      .catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          setAutoplayBlocked(true);
        }
      });
  }, []);

  // Compute maximum 16:9 viewport fit to eliminate dead black space on large screens (WQHD/4K/PC)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const targetRatio = 16 / 9;
        const currentRatio = rect.width / rect.height;
        if (currentRatio > targetRatio) {
          // Stage is wider than 16:9 -> player fills 100% of available height
          const h = Math.floor(rect.height);
          const w = Math.floor(h * targetRatio);
          setStageDimensions((prev) =>
            prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }
          );
        } else {
          // Stage is narrower than 16:9 -> player fills 100% of available width
          const w = Math.floor(rect.width);
          const h = Math.floor(w / targetRatio);
          setStageDimensions((prev) =>
            prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }
          );
        }
      }
    };

    updateSize();
    const ro = new ResizeObserver(() => updateSize());
    ro.observe(el);
    window.addEventListener('resize', updateSize);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Keep sync anchor updated when playbackState changes from server
  useEffect(() => {
    syncAnchorRef.current = {
      currentTime: playbackState.currentTime,
      serverTimestamp: playbackState.lastUpdatedServerTime,
    };
  }, [playbackState.currentTime, playbackState.lastUpdatedServerTime]);

  // Video source handling: prioritizes host's local File ObjectURL (0 server traffic), else network stream URL
  const isLocalFile = Boolean(localFileUrl);
  const videoSourceUrl = localFileUrl || (currentTrack?.url ? resolveServerUrl(currentTrack.url) : undefined);

  // Track whether playback actually started for the current track (for metadata-only preload while idle)
  useEffect(() => {
    if (playbackState.isPlaying) {
      setHasPlaybackStarted(true);
    }
  }, [playbackState.isPlaying]);

  // Cleanup controls, center flash & drawing rAF timers on unmount
  useEffect(() => {
    return () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
        controlsTimeoutRef.current = null;
      }
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (drawRafRef.current !== null) {
        cancelAnimationFrame(drawRafRef.current);
        drawRafRef.current = null;
      }
    };
  }, []);

  // Compute rendered video content rect inside container (accounts for object-contain letterboxing)
  const getDrawBounds = useCallback(() => {
    const container = containerRef.current;
    if (!container) return { offsetX: 0, offsetY: 0, width: 1, height: 1, clientLeft: 0, clientTop: 0 };
    const cRect = container.getBoundingClientRect();
    const video = videoRef.current;
    if (video && video.videoWidth > 0 && video.videoHeight > 0 && cRect.width > 0 && cRect.height > 0) {
      const videoAspect = video.videoWidth / video.videoHeight;
      const boxAspect = cRect.width / cRect.height;
      let width = cRect.width;
      let height = cRect.height;
      let offsetX = 0;
      let offsetY = 0;
      if (boxAspect > videoAspect) {
        height = cRect.height;
        width = height * videoAspect;
        offsetX = (cRect.width - width) / 2;
      } else {
        width = cRect.width;
        height = width / videoAspect;
        offsetY = (cRect.height - height) / 2;
      }
      return {
        offsetX,
        offsetY,
        width: Math.max(1, width),
        height: Math.max(1, height),
        clientLeft: cRect.left + offsetX,
        clientTop: cRect.top + offsetY,
      };
    }
    return {
      offsetX: 0,
      offsetY: 0,
      width: Math.max(1, cRect.width),
      height: Math.max(1, cRect.height),
      clientLeft: cRect.left,
      clientTop: cRect.top,
    };
  }, []);

  const ensureDrawLoop = useCallback(() => {
    if (drawRafRef.current !== null) return;

    const DRAW_TTL_MS = 5000;
    const renderFrame = () => {
      const canvas = drawCanvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        drawRafRef.current = null;
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.max(1, container.clientWidth);
      const cssH = Math.max(1, container.clientHeight);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        drawRafRef.current = null;
        return;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const now = performance.now();
      const kept: typeof drawStrokesRef.current = [];
      for (const stroke of drawStrokesRef.current) {
        const freshPoints = stroke.points.filter((pt) => now - pt.t < DRAW_TTL_MS);
        if (freshPoints.length > 0) {
          stroke.points = freshPoints;
          kept.push(stroke);
        }
      }
      drawStrokesRef.current = kept;

      if (kept.length === 0) {
        ctx.globalAlpha = 1;
        drawRafRef.current = null;
        return;
      }

      const bounds = getDrawBounds();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const stroke of kept) {
        const pts = stroke.points;
        ctx.strokeStyle = stroke.color;
        ctx.fillStyle = stroke.color;

        if (pts.length === 1) {
          const p = pts[0];
          const life = Math.max(0, 1 - (now - p.t) / DRAW_TTL_MS);
          if (life <= 0.01) continue;
          ctx.globalAlpha = Math.pow(life, 0.85);
          ctx.beginPath();
          ctx.arc(
            bounds.offsetX + p.x * bounds.width,
            bounds.offsetY + p.y * bounds.height,
            1.6 + 1.8 * life,
            0,
            Math.PI * 2
          );
          ctx.fill();
          continue;
        }

        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1];
          const p1 = pts[i];
          const life = Math.max(0, 1 - (now - p1.t) / DRAW_TTL_MS);
          if (life <= 0.01) continue;

          ctx.globalAlpha = Math.pow(life, 0.85);
          ctx.lineWidth = 2.2 + 2.8 * life;
          ctx.beginPath();
          ctx.moveTo(
            bounds.offsetX + p0.x * bounds.width,
            bounds.offsetY + p0.y * bounds.height
          );
          ctx.lineTo(
            bounds.offsetX + p1.x * bounds.width,
            bounds.offsetY + p1.y * bounds.height
          );
          ctx.stroke();
        }
      }

      ctx.globalAlpha = 1;
      drawRafRef.current = requestAnimationFrame(renderFrame);
    };

    drawRafRef.current = requestAnimationFrame(renderFrame);
  }, [getDrawBounds]);

  const appendStrokePoints = useCallback(
    (strokeId: string, color: string, pts: DrawPointInput[]) => {
      if (pts.length === 0) return;
      const now = performance.now();
      const strokes = drawStrokesRef.current;
      let target = strokes.find((s) => s.id === strokeId);
      if (!target) {
        target = { id: strokeId, color, points: [] };
        strokes.push(target);
        if (strokes.length > 80) {
          strokes.splice(0, strokes.length - 80);
        }
      }
      for (const pt of pts) {
        target.points.push({ x: pt.x, y: pt.y, t: now });
      }
      if (target.points.length > 400) {
        target.points.splice(0, target.points.length - 400);
      }
      ensureDrawLoop();
    },
    [ensureDrawLoop]
  );

  // Subscribe to remote collaborative draw packets directly without causing React re-renders
  useEffect(() => {
    if (!subscribeRemoteDraw) return;
    return subscribeRemoteDraw((packet) => {
      appendStrokePoints(packet.strokeId, packet.color, packet.points);
    });
  }, [subscribeRemoteDraw, appendStrokePoints]);

  // Client-side 30 ms throttle flush for outgoing pointermove drawing batches
  useEffect(() => {
    if (!videoDrawEnabled) {
      isDrawingRef.current = false;
      pendingDrawBatchRef.current = null;
      return;
    }

    const flushTimer = setInterval(() => {
      const batch = pendingDrawBatchRef.current;
      if (!batch || batch.points.length === 0) return;
      pendingDrawBatchRef.current = {
        strokeId: batch.strokeId,
        color: batch.color,
        points: [],
      };
      onEmitDrawPointsRef.current?.(batch);
    }, 30);

    return () => clearInterval(flushTimer);
  }, [videoDrawEnabled]);

  const flushPendingDrawNow = useCallback(() => {
    const batch = pendingDrawBatchRef.current;
    if (batch && batch.points.length > 0) {
      pendingDrawBatchRef.current = null;
      onEmitDrawPointsRef.current?.(batch);
    } else {
      pendingDrawBatchRef.current = null;
    }
  }, []);

  const toNormalizedDrawPoint = useCallback(
    (clientX: number, clientY: number): DrawPointInput => {
      const bounds = getDrawBounds();
      return {
        x: Math.max(0, Math.min(1, (clientX - bounds.clientLeft) / bounds.width)),
        y: Math.max(0, Math.min(1, (clientY - bounds.clientTop) / bounds.height)),
      };
    },
    [getDrawBounds]
  );

  const handleDrawPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!videoDrawEnabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {}

    const strokeId = `${currentUserId || 'me'}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    activeStrokeIdRef.current = strokeId;
    isDrawingRef.current = true;

    const pt = toNormalizedDrawPoint(e.clientX, e.clientY);
    lastAddedDrawPtRef.current = pt;

    const color = videoDrawColorRef.current;
    appendStrokePoints(strokeId, color, [pt]);
    pendingDrawBatchRef.current = {
      strokeId,
      color,
      points: [pt],
    };
  };

  const handleDrawPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!videoDrawEnabled || !isDrawingRef.current) return;
    const pt = toNormalizedDrawPoint(e.clientX, e.clientY);
    const prev = lastAddedDrawPtRef.current;
    if (prev) {
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      if (dx * dx + dy * dy < 0.000004) return;
    }
    lastAddedDrawPtRef.current = pt;

    const strokeId = activeStrokeIdRef.current;
    const color = videoDrawColorRef.current;
    appendStrokePoints(strokeId, color, [pt]);

    if (!pendingDrawBatchRef.current || pendingDrawBatchRef.current.strokeId !== strokeId) {
      pendingDrawBatchRef.current = { strokeId, color, points: [pt] };
    } else {
      pendingDrawBatchRef.current.points.push(pt);
    }
  };

  const handleDrawPointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastAddedDrawPtRef.current = null;
    flushPendingDrawNow();
  };

  const triggerCenterFlash = useCallback((type: 'play' | 'pause') => {
    const id = Date.now();
    setCenterFlash({ id, type });
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      setCenterFlash((curr) => (curr && curr.id === id ? null : curr));
    }, 560);
  }, []);

  // Ultra-lightweight Ambilight frame sampler (12x6 tiny grid, runs every ~550ms during playback)
  const sampleAmbientColors = useCallback(() => {
    if (!ambilightEnabled || !videoSourceUrl || isFullscreen) return;
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

    try {
      let canvas = ambientCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 6;
        ambientCanvasRef.current = canvas;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, 12, 6);
      const pixels = ctx.getImageData(0, 0, 12, 6).data;

      const avgRegion = (minX: number, maxX: number) => {
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let y = 0; y < 6; y++) {
          for (let x = minX; x < maxX; x++) {
            const idx = (y * 12 + x) * 4;
            r += pixels[idx];
            g += pixels[idx + 1];
            b += pixels[idx + 2];
            count++;
          }
        }
        if (count === 0) return 'rgba(244, 63, 94, 0.25)';
        const rr = Math.min(255, Math.round((r / count) * 1.18));
        const gg = Math.min(255, Math.round((g / count) * 1.18));
        const bb = Math.min(255, Math.round((b / count) * 1.18));
        return `rgba(${rr}, ${gg}, ${bb}, 0.45)`;
      };

      const leftColor = avgRegion(0, 4);
      const centerColor = avgRegion(4, 8);
      const rightColor = avgRegion(8, 12);

      setAmbientGlow(
        `radial-gradient(ellipse 60% 85% at 15% 50%, ${leftColor}, transparent 72%), radial-gradient(ellipse 65% 85% at 50% 50%, ${centerColor}, transparent 75%), radial-gradient(ellipse 60% 85% at 85% 50%, ${rightColor}, transparent 72%)`
      );
    } catch {
      setAmbientGlow(
        'radial-gradient(ellipse 75% 80% at 30% 50%, rgba(244, 63, 94, 0.24), transparent 72%), radial-gradient(ellipse 75% 80% at 70% 50%, rgba(245, 158, 11, 0.2), transparent 72%)'
      );
    }
  }, [ambilightEnabled, videoSourceUrl, isFullscreen]);

  useEffect(() => {
    if (!ambilightEnabled || !videoSourceUrl || isFullscreen) {
      setAmbientGlow('');
      return;
    }
    sampleAmbientColors();
    if (!playbackState.isPlaying || playbackState.isSystemPausedForBuffering) {
      return;
    }
    const timer = setInterval(sampleAmbientColors, 550);
    return () => clearInterval(timer);
  }, [
    ambilightEnabled,
    videoSourceUrl,
    isFullscreen,
    playbackState.isPlaying,
    playbackState.isSystemPausedForBuffering,
    sampleAmbientColors,
  ]);

  // Track changed -> Immediately reset timecode, buffer, and preload flag
  useEffect(() => {
    setCurrentTime(0);
    setBufferedPercent(0);
    setBufferAheadSeconds(0);
    setScrubbingTime(null);
    setHasPlaybackStarted(false);
    setAutoplayBlocked(false);
    setVideoError(null);
    lastReportedSecondRef.current = -1;
    syncAnchorRef.current = {
      currentTime: 0,
      serverTimestamp: getServerNow(),
    };
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
    }
  }, [currentTrack?.id, currentTrackIndex, getServerNow]);

  useEffect(() => {
    setVideoError(null);
  }, [videoSourceUrl]);

  // Monitor native browser video buffer without any phantom network requests
  useEffect(() => {
    if (!videoSourceUrl) return;

    const bufferCheckInterval = setInterval(() => {
      const video = videoRef.current;
      if (!video || !duration || duration <= 0) return;

      if (isLocalFile) {
        setBufferAheadSeconds(duration);
        return;
      }

      // Read native HTMLMediaElement buffer ahead of current playhead
      let ahead = 0;
      const cur = video.currentTime;
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= cur && cur <= video.buffered.end(i)) {
          ahead = Math.max(0, video.buffered.end(i) - cur);
          break;
        }
      }
      setBufferAheadSeconds(ahead);
    }, 1000);

    return () => clearInterval(bufferCheckInterval);
  }, [videoSourceUrl, duration, isLocalFile]);

  // Track Ended -> Host trigger auto next or pause if last track (Item 1)
  const handleEnded = useCallback(() => {
    if (isHost) {
      if (currentTrackIndex < playlist.length - 1) {
        onTrackEnded();
      } else {
        // Last video in playlist ended! Pause and wait for new video
        if (duration > 0) {
          onPause(duration);
        }
      }
    }
  }, [isHost, currentTrackIndex, playlist.length, duration, onTrackEnded, onPause]);

  // Smart buffer margin check (avoid micro-stalls if healthy buffer margin is present or playing locally)
  const handleBufferingCheck = useCallback(() => {
    if (isLocalFile) return;
    const video = videoRef.current;
    if (!video || !video.duration) return;
    let bufferAhead = 0;
    const cur = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= cur && cur <= video.buffered.end(i)) {
        bufferAhead = video.buffered.end(i) - cur;
        break;
      }
    }
    // Only pause if buffer ahead is genuinely starved (< 0.5s)
    if (bufferAhead < 0.5) {
      onBufferingStart();
    }
  }, [isLocalFile, onBufferingStart]);

  // Sync bus drift correction loop (spec 4.1 & item 7: 1.05x / 0.95x smooth adjustment)
  useEffect(() => {
    const interval = setInterval(() => {
      const video = videoRef.current;
      if (!video || !videoSourceUrl || video.readyState < 2) return;
      if (isDraggingSeekRef.current || video.seeking) return; // Never fight host drag or active keyframe seek

      const { isPlaying, isSystemPausedForBuffering } = playbackState;

      // If video should be paused
      if (!isPlaying || isSystemPausedForBuffering) {
        if (!video.paused) {
          video.pause();
        }
        setAutoplayBlocked(false);
        if (playbackRateRef.current !== 1.0) {
          playbackRateRef.current = 1.0;
        }
        return;
      }

      // Video should be playing
      if (video.paused && !autoplayBlocked) {
        safePlay(video);
      }

      // Calculate expected time using clock-offset-corrected server time (fixes PC clock skew 0.0-1.0s loop)
      const elapsedSinceServerUpdate = Math.max(
        0,
        (getServerNow() - syncAnchorRef.current.serverTimestamp) / 1000
      );
      const expectedTime = Math.max(0, syncAnchorRef.current.currentTime + elapsedSinceServerUpdate);
      const delta = Math.abs(video.currentTime - expectedTime);

      // Hard jump if lag/drift is high (> 1.5s) with 1.2s cooldown so slow decoders don't stutter-loop
      if (delta > 1.5) {
        const now = Date.now();
        if (now - lastHardSeekAtRef.current > 1200) {
          lastHardSeekAtRef.current = now;
          video.currentTime = expectedTime;
        }
        video.playbackRate = 1.0;
        playbackRateRef.current = 1.0;
      }
      // Smooth catch-up / slow-down if slightly drifted (0.15s - 1.5s)
      else if (delta > 0.15) {
        const rate = video.currentTime < expectedTime ? 1.05 : 0.95;
        video.playbackRate = rate;
        playbackRateRef.current = rate;
      }
      // Perfectly in sync (<= 0.15s)
      else {
        if (video.playbackRate !== 1.0 || playbackRateRef.current !== 1.0) {
          video.playbackRate = 1.0;
          playbackRateRef.current = 1.0;
        }
      }
    }, 350);

    return () => clearInterval(interval);
  }, [playbackState, videoSourceUrl, autoplayBlocked, getServerNow, safePlay]);

  // Direct sync action on playbackState change (immediate pause/play/seek)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSourceUrl || isDraggingSeekRef.current) return;

    if (!playbackState.isPlaying || playbackState.isSystemPausedForBuffering) {
      if (!video.paused) {
        video.pause();
      }
      setAutoplayBlocked(false);
      if (Math.abs(video.currentTime - playbackState.currentTime) > 0.5 && video.readyState >= 1) {
        lastHardSeekAtRef.current = Date.now();
        video.currentTime = playbackState.currentTime;
        setCurrentTime(playbackState.currentTime);
      }
    } else {
      const elapsed = Math.max(0, (getServerNow() - syncAnchorRef.current.serverTimestamp) / 1000);
      const target = Math.max(0, syncAnchorRef.current.currentTime + elapsed);
      if (video.paused) {
        if (Math.abs(video.currentTime - target) > 0.5) {
          lastHardSeekAtRef.current = Date.now();
          video.currentTime = target;
        }
        safePlay(video);
      } else if (Math.abs(video.currentTime - target) > 1.5 && video.readyState >= 1) {
        lastHardSeekAtRef.current = Date.now();
        video.currentTime = target;
      }
    }
  }, [
    playbackState.isPlaying,
    playbackState.isSystemPausedForBuffering,
    playbackState.currentTime,
    playbackState.lastUpdatedServerTime,
    videoSourceUrl,
    getServerNow,
    safePlay,
  ]);

  // Buffer calculation
  const updateBuffer = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.duration) return;

    const current = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= current && current <= video.buffered.end(i)) {
        setBufferedPercent((video.buffered.end(i) / video.duration) * 100);
        return;
      }
    }
  }, []);

  // Update current time display and report progress to server (throttled & integer-rounded)
  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;

    if (!isDraggingSeekRef.current) {
      setCurrentTime(video.currentTime);
    }
    updateBuffer();

    // Only emit progress while actively playing, rounded to whole seconds, max once per 3s
    if (!playbackState.isPlaying || playbackState.isSystemPausedForBuffering || !onProgressReport) {
      return;
    }
    const wholeSec = Math.floor(video.currentTime);
    const now = Date.now();
    if (wholeSec !== lastReportedSecondRef.current && now - lastProgressReportRef.current >= 3000) {
      lastProgressReportRef.current = now;
      lastReportedSecondRef.current = wholeSec;
      onProgressReport(wholeSec);
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    setDuration(video.duration);
    setVideoError(null);

    // Apply volume
    video.volume = volume;
    video.muted = isMuted;

    // Apply target start time corrected for server elapsed time
    const elapsed =
      playbackState.isPlaying && !playbackState.isSystemPausedForBuffering
        ? Math.max(0, (getServerNow() - syncAnchorRef.current.serverTimestamp) / 1000)
        : 0;
    const initialTarget = Math.max(0, syncAnchorRef.current.currentTime + elapsed);

    if (initialTarget > 0) {
      lastHardSeekAtRef.current = Date.now();
      video.currentTime = initialTarget;
      setCurrentTime(initialTarget);
    } else {
      video.currentTime = 0;
      setCurrentTime(0);
    }

    if (playbackState.isPlaying && !playbackState.isSystemPausedForBuffering) {
      safePlay(video);
    }
  };

  // Fullscreen toggle
  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch((err) => {
        console.error('Fullscreen error:', err);
      });
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Controls auto-hide on idle
  const handleMouseMove = () => {
    setShowControls(true);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    controlsTimeoutRef.current = setTimeout(() => {
      if (playbackState.isPlaying && !playbackState.isSystemPausedForBuffering && !isDraggingSeekRef.current) {
        setShowControls(false);
      }
    }, 3500);
  };

  // Volume change
  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
    setIsMuted(val === 0);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    video.muted = nextMuted;
    if (!nextMuted && volume === 0) {
      setVolume(0.5);
      video.volume = 0.5;
    }
  };

  // Shared Play/Pause toggle (available to all room participants)
  const handleTogglePlay = () => {
    const video = videoRef.current;
    const current = video ? video.currentTime : currentTime;

    if (playbackState.isPlaying) {
      triggerCenterFlash('pause');
      onPause(current);
    } else {
      triggerCenterFlash('play');
      onPlay(current);
    }
  };

  // Skip Intro (+90 seconds synchronized for all participants)
  const handleSkipIntro = () => {
    const video = videoRef.current;
    const current = video ? video.currentTime : currentTimeRef.current;
    const rawTarget = current + 90;
    const target =
      durationRef.current > 0
        ? Math.min(Math.max(0, durationRef.current - 0.5), rawTarget)
        : rawTarget;

    if (video) {
      video.currentTime = target;
    }
    setCurrentTime(target);
    onSeek(target);
  };

  // ---------------------------------------------------------------------------
  // Smooth Scrubbing / Dragging on Seekbar with Pointer Events (Mouse + Touch)
  // ---------------------------------------------------------------------------
  const calculateTargetTimeFromClientX = (clientX: number) => {
    const dur = durationRef.current;
    if (!seekbarRef.current || !dur) return { target: 0, x: 0 };
    const rect = seekbarRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const percent = rect.width > 0 ? x / rect.width : 0;
    return { target: percent * dur, x };
  };

  const handleSeekbarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!durationRef.current) return;
    isDraggingSeekRef.current = true;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {}
    const { target, x } = calculateTargetTimeFromClientX(e.clientX);
    setScrubbingTime(target);
    setCurrentTime(target);
    setHoverSeekTime(target);
    setHoverSeekPos(x);

    if (videoRef.current) {
      videoRef.current.currentTime = target;
    }
  };

  useEffect(() => {
    const handleGlobalPointerMove = (e: PointerEvent) => {
      if (!isDraggingSeekRef.current || !durationRef.current || !seekbarRef.current) return;
      const rect = seekbarRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      const target = rect.width > 0 ? (x / rect.width) * durationRef.current : 0;

      setScrubbingTime(target);
      setCurrentTime(target);
      setHoverSeekTime(target);
      setHoverSeekPos(x);

      if (videoRef.current) {
        videoRef.current.currentTime = target;
      }
    };

    const handleGlobalPointerUp = (e: PointerEvent) => {
      if (isDraggingSeekRef.current) {
        isDraggingSeekRef.current = false;
        if (durationRef.current && seekbarRef.current) {
          const rect = seekbarRef.current.getBoundingClientRect();
          const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
          const finalTarget = rect.width > 0 ? (x / rect.width) * durationRef.current : 0;

          if (videoRef.current) {
            videoRef.current.currentTime = finalTarget;
          }
          setCurrentTime(finalTarget);
          onSeek(finalTarget);
        }
        setScrubbingTime(null);
        setHoverSeekTime(null);
      }
    };

    window.addEventListener('pointermove', handleGlobalPointerMove);
    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('pointercancel', handleGlobalPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      window.removeEventListener('pointerup', handleGlobalPointerUp);
      window.removeEventListener('pointercancel', handleGlobalPointerUp);
    };
  }, [onSeek]);

  const handleSeekbarHover = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!durationRef.current || !seekbarRef.current || isDraggingSeekRef.current) return;
    if (e.pointerType === 'touch') return;
    const rect = seekbarRef.current.getBoundingClientRect();
    const hoverX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const percent = rect.width > 0 ? hoverX / rect.width : 0;
    setHoverSeekTime(percent * durationRef.current);
    setHoverSeekPos(hoverX);
  };

  // Shared Exact Time Input Apply
  const handleApplyExactTime = (e: React.FormEvent) => {
    e.preventDefault();

    setTimeInputError('');
    const parsed = parseTime(exactTimeInput);

    if (parsed === null) {
      setTimeInputError('Формат: ЧЧ:ММ:СС или ММ:СС (например 01:24:10 или 12:30)');
      return;
    }

    if (duration > 0 && parsed > duration) {
      setTimeInputError(`Время превышает длительность (${formatTime(duration)})`);
      return;
    }

    if (videoRef.current) {
      videoRef.current.currentTime = parsed;
    }
    setCurrentTime(parsed);
    onSeek(parsed);
    setExactTimeInput('');
  };

  // Keyboard shortcuts (reads live refs to avoid re-attaching listeners on every timeupdate)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;

      if (e.code === 'Space') {
        e.preventDefault();
        const video = videoRef.current;
        const current = video ? video.currentTime : currentTimeRef.current;
        if (isPlayingRef.current) {
          triggerCenterFlash('pause');
          onPause(current);
        } else {
          triggerCenterFlash('play');
          onPlay(current);
        }
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        const video = videoRef.current;
        if (video) {
          const nextMuted = !isMutedRef.current;
          setIsMuted(nextMuted);
          video.muted = nextMuted;
          if (!nextMuted && volumeRef.current === 0) {
            setVolume(0.5);
            video.volume = 0.5;
          }
        }
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        if (containerRef.current) {
          if (!document.fullscreenElement) {
            containerRef.current.requestFullscreen().catch((err) => {
              console.error('Fullscreen error:', err);
            });
            setIsFullscreen(true);
          } else {
            document.exitFullscreen();
            setIsFullscreen(false);
          }
        }
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const target = Math.max(0, currentTimeRef.current - 5);
        if (videoRef.current) videoRef.current.currentTime = target;
        setCurrentTime(target);
        onSeek(target);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const target = Math.min(durationRef.current, currentTimeRef.current + 5);
        if (videoRef.current) videoRef.current.currentTime = target;
        setCurrentTime(target);
        onSeek(target);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onPlay, onPause, onSeek, triggerCenterFlash]);

  const displayTime = scrubbingTime !== null ? scrubbingTime : currentTime;
  const progressPercent = duration > 0 ? (displayTime / duration) * 100 : 0;

  const userList = Object.values(users);
  const totalUsersCount = userList.length;
  const readySet = new Set(readyCheck?.readyUserIds || []);
  const readyUsersCount = readyCheck
    ? userList.filter((u) => readySet.has(u.id)).length
    : 0;
  const isSelfReady = Boolean(currentUserId && readySet.has(currentUserId));
  const allUsersReady = totalUsersCount > 0 && readyUsersCount === totalUsersCount;
  const readyProgressPercent =
    totalUsersCount > 0 ? Math.round((readyUsersCount / totalUsersCount) * 100) : 0;

  const isLocalTrackMode =
    currentTrack?.sourceMode === 'local' || currentTrack?.sourceMode === 'p2p';
  const localTrackId = currentTrack?.id || '';
  const localReadyCount = isLocalTrackMode
    ? userList.filter((u) => {
        if (u.id === currentUserId) return Boolean(localFileUrl);
        return Boolean(u.localReadyTrackIds?.includes(localTrackId));
      }).length
    : 0;
  const localMissingNicks = isLocalTrackMode
    ? userList
        .filter((u) => {
          if (u.id === currentUserId) return !localFileUrl;
          return !u.localReadyTrackIds?.includes(localTrackId);
        })
        .map((u) => u.nickname)
    : [];
  const localMismatchNicks = isLocalTrackMode
    ? userList
        .filter((u) => {
          if (u.id === currentUserId) return Boolean(localFileMismatch);
          return Boolean(u.localMismatchTrackIds?.includes(localTrackId));
        })
        .map((u) => u.nickname)
    : [];
  const allLocalFilesReady =
    isLocalTrackMode &&
    totalUsersCount > 0 &&
    localReadyCount === totalUsersCount &&
    localMismatchNicks.length === 0;

  return (
    <div
      ref={stageRef}
      className="relative w-full h-full flex items-center justify-center overflow-hidden min-h-0 min-w-0"
    >
      {/* Lightweight Ambilight Ambient Glow behind 16:9 Player */}
      {ambilightEnabled && videoSourceUrl && !isFullscreen && ambientGlow && (
        <div
          aria-hidden="true"
          className="absolute pointer-events-none blur-3xl opacity-75 transition-[background] duration-700 ease-out"
          style={{
            ...(stageDimensions
              ? {
                  width: `${stageDimensions.width + 64}px`,
                  height: `${stageDimensions.height + 64}px`,
                }
              : { inset: '-24px' }),
            background: ambientGlow,
          }}
        />
      )}

      <div
        ref={containerRef}
        onMouseMove={handleMouseMove}
        className="relative z-10 bg-neutral-950 rounded-2xl overflow-hidden shadow-2xl flex flex-col justify-center items-center select-none group border border-neutral-800 shrink-0 transition-[width,height] duration-150"
        style={
          isFullscreen
            ? { width: '100vw', height: '100vh', borderRadius: 0 }
            : stageDimensions
            ? {
                width: `${stageDimensions.width}px`,
                height: `${stageDimensions.height}px`,
                aspectRatio: '16/9',
              }
            : {
                width: '100%',
                maxHeight: '100%',
                aspectRatio: '16/9',
              }
        }
      >
      {/* Video Element, P2P Swarm Prompt, Local File Prompt, or Empty State */}
      {videoSourceUrl ? (
        <video
          ref={videoRef}
          src={videoSourceUrl}
          preload={isLocalFile || playbackState.isPlaying || hasPlaybackStarted ? 'auto' : 'metadata'}
          playsInline
          className="w-full h-full object-contain"
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onLoadedData={sampleAmbientColors}
          onSeeked={sampleAmbientColors}
          onWaiting={handleBufferingCheck}
          onStalled={handleBufferingCheck}
          onCanPlay={onBufferingEnd}
          onPlaying={onBufferingEnd}
          onEnded={handleEnded}
          onError={() => {
            setVideoError(
              'Не удалось загрузить видео. Браузер может не поддерживать кодек или файл поврежден.'
            );
          }}
        />
      ) : currentTrack?.sourceMode === 'p2p' ? (
        <div className="flex flex-col items-center justify-center p-3 sm:p-6 md:p-8 text-center max-w-lg z-20">
          <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 shadow-xl mb-2 sm:mb-3.5">
            <Share2 className="w-5 h-5 sm:w-7 sm:h-7" />
          </div>
          <h3 className="text-xs sm:text-lg font-bold text-white tracking-tight">
            P2P-раздача видео напрямую от участников
          </h3>
          <p className="text-[11px] sm:text-xs text-neutral-300 mt-1 max-w-md truncate font-mono">
            {currentTrack.originalName} • {formatBytes(currentTrack.size)}
          </p>

          {p2pDownload ? (
            <div className="w-full max-w-sm mt-3 space-y-2 bg-neutral-900/90 border border-neutral-800 rounded-2xl p-3">
              <div className="flex items-center justify-between text-[11px] text-neutral-300">
                <span className="font-medium flex items-center gap-1.5">
                  {p2pDownload.status === 'paused' ? (
                    'На паузе'
                  ) : p2pDownload.status === 'connecting' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                      <span>Подключение к пирам ({p2pSeedersCount})...</span>
                    </>
                  ) : (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                      <span>Пиры в сети: {p2pDownload.activePeers}</span>
                    </>
                  )}
                </span>
                <span className="font-mono tabular-nums font-bold text-emerald-300">
                  {p2pDownload.totalBytes > 0
                    ? Math.min(100, Math.round((p2pDownload.downloadedBytes / p2pDownload.totalBytes) * 100))
                    : 0}
                  %
                </span>
              </div>

              <div className="w-full h-2 bg-neutral-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-sky-400 transition-all duration-150"
                  style={{
                    width: `${
                      p2pDownload.totalBytes > 0
                        ? Math.min(100, (p2pDownload.downloadedBytes / p2pDownload.totalBytes) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>

              <div className="flex items-center justify-between text-[10px] text-neutral-400 font-mono tabular-nums">
                <span>
                  {formatBytes(p2pDownload.downloadedBytes)} / {formatBytes(p2pDownload.totalBytes)}
                </span>
                <span>
                  {p2pDownload.speedBps > 0 ? `${formatBytes(p2pDownload.speedBps)}/с` : 'Ожидание...'}
                </span>
              </div>

              <div className="flex items-center justify-center gap-2 pt-1">
                {onTogglePauseP2PDownload && (
                  <button
                    type="button"
                    onClick={onTogglePauseP2PDownload}
                    className="px-3 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium border border-neutral-700 cursor-pointer"
                  >
                    {p2pDownload.status === 'paused' ? 'Продолжить' : 'Пауза'}
                  </button>
                )}
                {onCancelP2PDownload && (
                  <button
                    type="button"
                    onClick={onCancelP2PDownload}
                    className="px-3 py-1 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 text-rose-200 text-xs font-medium border border-rose-700/50 cursor-pointer"
                  >
                    Отмена
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {p2pEnabled && onStartP2PDownload ? (
                <button
                  type="button"
                  onClick={onStartP2PDownload}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-emerald-600/30 transition active:scale-95 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Получить по P2P {p2pSeedersCount > 0 ? `(${p2pSeedersCount} пир.)` : ''}
                  </span>
                </button>
              ) : onToggleP2P ? (
                <label className="px-3.5 py-2 bg-neutral-900 hover:bg-neutral-800 border border-emerald-500/40 text-emerald-200 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={p2pEnabled}
                    onChange={(e) => onToggleP2P(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-emerald-500 cursor-pointer"
                  />
                  <span>Включить P2P для скачивания</span>
                </label>
              ) : null}
              {onPickLocalFileForCurrentTrack && (
                <button
                  type="button"
                  onClick={onPickLocalFileForCurrentTrack}
                  className="px-3 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded-xl text-xs font-medium border border-neutral-700 transition cursor-pointer"
                >
                  Уже есть на диске
                </button>
              )}
            </div>
          )}
        </div>
      ) : currentTrack?.sourceMode === 'local' ? (
        <div className="flex flex-col items-center justify-center p-3 sm:p-6 md:p-8 text-center max-w-lg z-20">
          <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shadow-xl mb-2 sm:mb-3.5">
            <HardDrive className="w-5 h-5 sm:w-7 sm:h-7" />
          </div>
          <h3 className="text-xs sm:text-lg font-bold text-white tracking-tight">
            Локальный просмотр (без загрузки на сервер)
          </h3>
          <p className="text-[11px] sm:text-xs text-neutral-300 mt-1 max-w-md truncate font-mono">
            {currentTrack.originalName} • {formatBytes(currentTrack.size)}
          </p>
          <p className="hidden sm:block text-xs text-neutral-400 mt-1.5 mb-4 max-w-md leading-relaxed">
            Выберите заранее скачанную копию этого видео или укажите папку с сериями — плеер сам сопоставит файлы и сразу синхронизируется с комнатой.
          </p>

          {p2pDownload ? (
            <div className="w-full max-w-sm mt-2 mb-2 space-y-1.5 bg-neutral-900/90 border border-neutral-800 rounded-xl p-2.5">
              <div className="flex items-center justify-between text-[11px] text-emerald-300 font-mono tabular-nums">
                <span>P2P скачивание ({p2pDownload.activePeers} пир.)</span>
                <span>
                  {p2pDownload.totalBytes > 0
                    ? Math.min(100, Math.round((p2pDownload.downloadedBytes / p2pDownload.totalBytes) * 100))
                    : 0}
                  %
                </span>
              </div>
              <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-150"
                  style={{
                    width: `${
                      p2pDownload.totalBytes > 0
                        ? Math.min(100, (p2pDownload.downloadedBytes / p2pDownload.totalBytes) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          <div className="mt-2.5 sm:mt-0 flex flex-wrap items-center justify-center gap-2">
            {onPickLocalFileForCurrentTrack && (
              <button
                type="button"
                onClick={onPickLocalFileForCurrentTrack}
                className="px-3 py-1.5 sm:px-4 sm:py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-rose-600/30 transition active:scale-95 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5" />
                <span>Выбрать этот файл</span>
              </button>
            )}
            {p2pEnabled && p2pSeedersCount > 0 && !p2pDownload && onStartP2PDownload && (
              <button
                type="button"
                onClick={onStartP2PDownload}
                className="px-3 py-1.5 sm:px-3.5 sm:py-2 bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/40 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title="Скачать напрямую с устройств участников по P2P, если файла нет под рукой"
              >
                <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Скачать P2P ({p2pSeedersCount})</span>
              </button>
            )}
            {onPickLocalFolder && (
              <button
                type="button"
                onClick={onPickLocalFolder}
                className="px-3 py-1.5 sm:px-3.5 sm:py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-100 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-neutral-700 transition cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                <span>Указать папку</span>
              </button>
            )}
            {onPickLocalFiles && (
              <button
                type="button"
                onClick={onPickLocalFiles}
                className="px-3 py-1.5 sm:px-3.5 sm:py-2 bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white rounded-xl text-xs font-medium border border-neutral-800 transition cursor-pointer"
                title="Выбрать сразу несколько файлов (удобно на телефоне)"
              >
                <span>Несколько файлов</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center p-2 sm:p-6 md:p-10 text-center max-w-xl">
          <div className="w-8 h-8 sm:w-14 sm:h-14 md:w-16 md:h-16 rounded-2xl sm:rounded-3xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-rose-500 shadow-xl mb-1 sm:mb-4">
            <Film className="w-4 h-4 sm:w-7 sm:h-7 md:w-8 md:h-8" />
          </div>
          <h3 className="text-xs sm:text-xl md:text-2xl font-bold text-white tracking-tight">
            Кинозал готов к просмотру
          </h3>
          <p className="hidden sm:block text-xs sm:text-sm text-neutral-400 mt-1.5 mb-5 max-w-md">
            Загрузите видео на сервер, раздайте по P2P или добавьте локальные файлы в общий плейлист
          </p>

          {onTriggerUpload && (
            <div className="mt-2 sm:mt-0 flex flex-wrap items-center justify-center gap-2.5 w-full">
              <button
                onClick={onTriggerUpload}
                className="px-3 py-1.5 sm:px-4 sm:py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs md:text-sm font-semibold flex items-center gap-1.5 sm:gap-2 shadow-lg shadow-rose-600/30 transition transform active:scale-95 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span>Перейти в плейлист</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Local file version mismatch warning */}
      {videoSourceUrl && localFileMismatch && (
        <div className="absolute bottom-14 sm:bottom-16 left-3 sm:left-4 z-20 max-w-sm bg-amber-950/90 border border-amber-500/40 text-amber-200 px-3 py-1.5 rounded-xl text-[11px] flex items-center gap-2 shadow-xl backdrop-blur-md">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="truncate">{localFileMismatch}</span>
          {onPickLocalFileForCurrentTrack && (
            <button
              type="button"
              onClick={onPickLocalFileForCurrentTrack}
              className="underline text-amber-100 hover:text-white shrink-0 cursor-pointer"
            >
              Заменить
            </button>
          )}
        </div>
      )}

      {/* Autoplay Blocked Fallback Overlay */}
      {autoplayBlocked && videoSourceUrl && playbackState.isPlaying && !playbackState.isSystemPausedForBuffering && (
        <div className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center z-30">
          <button
            type="button"
            onClick={() => {
              const video = videoRef.current;
              if (!video) return;
              const elapsed = Math.max(0, (getServerNow() - syncAnchorRef.current.serverTimestamp) / 1000);
              video.currentTime = Math.max(0, syncAnchorRef.current.currentTime + elapsed);
              safePlay(video);
            }}
            className="px-4 py-2.5 sm:px-5 sm:py-3 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs sm:text-sm shadow-2xl shadow-rose-600/40 flex items-center gap-2 cursor-pointer animate-pulse"
          >
            <Volume2 className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>Нажмите, чтобы включить звук и синхронизироваться</span>
          </button>
        </div>
      )}

      {/* Host Play/Pause Center Flash Animation */}
      {centerFlash && (
        <div
          key={centerFlash.id}
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none flex items-center justify-center z-25"
        >
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center shadow-2xl animate-play-flash">
            {centerFlash.type === 'play' ? (
              <Play className="w-7 h-7 sm:w-9 sm:h-9 text-white fill-white ml-1" />
            ) : (
              <Pause className="w-7 h-7 sm:w-9 sm:h-9 text-white fill-white" />
            )}
          </div>
        </div>
      )}

      {/* Collaborative Video Drawing Canvas (5s fading trail, active when enabled in settings) */}
      <canvas
        ref={drawCanvasRef}
        onPointerDown={handleDrawPointerDown}
        onPointerMove={handleDrawPointerMove}
        onPointerUp={handleDrawPointerUp}
        onPointerCancel={handleDrawPointerUp}
        className={`absolute inset-0 w-full h-full z-[18] ${
          videoDrawEnabled
            ? 'pointer-events-auto cursor-crosshair touch-none'
            : 'pointer-events-none'
        }`}
      />

      {/* Danmaku & Floating Emojis Overlays */}
      <DanmakuOverlay items={danmakuItems} enabled={danmakuEnabled} />
      <FloatingEmojisOverlay items={floatingEmojis} />

      {/* Error state */}
      {videoError && (
        <div className="absolute inset-0 bg-black/85 flex flex-col items-center justify-center p-6 text-center z-30">
          <AlertCircle className="w-12 h-12 text-rose-500 mb-2" />
          <h4 className="text-base font-semibold text-white">Ошибка воспроизведения</h4>
          <p className="text-sm text-neutral-400 max-w-md mt-1">{videoError}</p>
          <button
            onClick={() => {
              setVideoError(null);
              videoRef.current?.load();
            }}
            className="mt-4 px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Попробовать снова
          </button>
        </div>
      )}

      {/* Buffering Barrier State Banner */}
      {playbackState.isSystemPausedForBuffering && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-amber-500/95 backdrop-blur-md text-neutral-950 font-semibold px-4 py-2 rounded-full shadow-2xl flex items-center gap-2.5 z-30 animate-pulse text-xs md:text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-neutral-950" />
          <span>
            Пауза: ожидание ({bufferingUsers.join(', ') || 'загрузка зрителей...'})
          </span>
          <button
            onClick={onForcePlay}
            className="ml-2 px-2.5 py-0.5 bg-neutral-950 text-amber-400 hover:bg-neutral-900 rounded-full text-xs font-bold transition flex items-center gap-1 cursor-pointer"
            title="Запустить немедленно для всех, отставшие подтянутся по дрифту"
          >
            <Zap className="w-3 h-3 fill-amber-400" /> Старт
          </button>
        </div>
      )}

      {/* Floating Ready Check ("Все на месте? 🍿") Card */}
      {readyCheck && (
        <div className="absolute top-11 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.5rem)] max-w-md pointer-events-auto">
          <div className="bg-neutral-950/90 backdrop-blur-xl border border-neutral-700/80 rounded-2xl shadow-2xl p-3 sm:p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-base leading-none shrink-0">🍿</span>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-white truncate">
                    Все на месте?
                  </div>
                  <div className="text-[11px] text-neutral-400 truncate">
                    Инициатор: {readyCheck.startedBy}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-mono tabular-nums font-bold border ${
                    allUsersReady
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {readyUsersCount}/{totalUsersCount}
                </span>
                {isHost && onCancelReadyCheck && (
                  <button
                    type="button"
                    onClick={onCancelReadyCheck}
                    className="p-1 rounded-lg hover:bg-neutral-800 text-neutral-400 hover:text-white transition cursor-pointer"
                    title="Закрыть проверку готовности"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Readiness progress bar */}
            <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 rounded-full ${
                  allUsersReady
                    ? 'bg-emerald-500'
                    : 'bg-gradient-to-r from-rose-500 to-amber-500'
                }`}
                style={{ width: `${readyProgressPercent}%` }}
              />
            </div>

            {/* Compact user status pills */}
            {userList.length > 0 && (
              <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                {userList.map((u) => {
                  const isReady = readySet.has(u.id);
                  return (
                    <span
                      key={u.id}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                        isReady
                          ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35'
                          : 'bg-neutral-900/90 text-neutral-400 border-neutral-700/70'
                      }`}
                    >
                      {isReady ? (
                        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      ) : (
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400/80 animate-pulse shrink-0" />
                      )}
                      <span className="truncate max-w-[110px]">{u.nickname}</span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Action buttons */}
            <div className="flex items-center justify-end gap-2 pt-0.5">
              {!isSelfReady && onConfirmReady && (
                <button
                  type="button"
                  onClick={onConfirmReady}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-emerald-600/25 transition active:scale-95 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Я готов 🍿</span>
                </button>
              )}

              {videoSourceUrl && (
                <button
                  type="button"
                  onClick={() => onPlay(currentTimeRef.current)}
                  className={`px-3 py-1.5 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 cursor-pointer ${
                    allUsersReady
                      ? 'bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-600/30'
                      : 'bg-rose-600 hover:bg-rose-500 shadow-lg shadow-rose-600/25'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>Запустить</span>
                </button>
              )}

              {isHost && onCancelReadyCheck && (
                <button
                  type="button"
                  onClick={onCancelReadyCheck}
                  className="px-2.5 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white text-xs font-medium border border-neutral-700 transition cursor-pointer"
                >
                  Закрыть
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Header Overlay with Title, Ready Check & Danmaku Toggle */}
      <div
        className={`absolute top-0 left-0 right-0 bg-gradient-to-b from-black/80 via-black/30 to-transparent flex items-center justify-between z-20 transition-opacity duration-300 ${
          isFullscreen
            ? 'pt-[calc(0.5rem+var(--safe-top))] pb-2 pl-[max(0.5rem,var(--safe-left))] pr-[max(0.5rem,var(--safe-right))] sm:pt-[calc(1rem+var(--safe-top))] sm:pb-4 sm:pl-[max(1rem,var(--safe-left))] sm:pr-[max(1rem,var(--safe-right))]'
            : 'p-2 sm:p-4'
        } ${showControls || readyCheck ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      >
        <div className="flex items-center gap-2 overflow-hidden mr-4">
          <div className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
          <span className="text-xs md:text-sm font-medium text-white truncate drop-shadow">
            {currentTrack
              ? `${currentTrackIndex + 1}/${playlist.length}: ${currentTrack.originalName}`
              : 'SyncWatch Party'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {videoDrawEnabled && onDisableVideoDraw && (
            <button
              type="button"
              onClick={onDisableVideoDraw}
              className="px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 transition cursor-pointer border bg-neutral-900/90 hover:bg-neutral-800 text-white border-white/20"
              title="Режим рисования поверх видео включен (нажмите, чтобы выключить)"
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/40"
                style={{ backgroundColor: videoDrawColor }}
              />
              <Pencil className="w-3 h-3 shrink-0" />
              <span className="hidden sm:inline">Рисование</span>
            </button>
          )}

          {isHost && isLocalTrackMode && totalUsersCount > 0 && (
            <button
              type="button"
              onClick={onOpenParticipants}
              className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 transition cursor-pointer border font-mono tabular-nums ${
                allLocalFilesReady
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/20 text-amber-200 border-amber-500/40 hover:bg-amber-500/30'
              }`}
              title={
                allLocalFilesReady
                  ? 'Все участники подключили локальный файл'
                  : [
                      localMissingNicks.length > 0
                        ? `Не выбрали файл: ${localMissingNicks.join(', ')}`
                        : '',
                      localMismatchNicks.length > 0
                        ? `Другая версия файла: ${localMismatchNicks.join(', ')}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' • ')
              }
            >
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              <span>
                {localReadyCount}/{totalUsersCount}
              </span>
              {!allLocalFilesReady && (
                <span className="hidden md:inline text-[11px]">
                  {localMissingNicks.length > 0
                    ? `(${localMissingNicks.length} без файла)`
                    : '(разная версия)'}
                </span>
              )}
            </button>
          )}

          {isHost && onStartReadyCheck && (
            <button
              type="button"
              onClick={() => {
                if (readyCheck) {
                  onCancelReadyCheck?.();
                } else {
                  onStartReadyCheck();
                }
              }}
              className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 transition cursor-pointer border ${
                readyCheck
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-neutral-800/80 hover:bg-neutral-700/90 text-neutral-200 border-neutral-700/60'
              }`}
              title="Проверка готовности зрителей «Все на месте? 🍿»"
            >
              <span className="leading-none">🍿</span>
              <span className="hidden sm:inline">
                {readyCheck ? `Готовы ${readyUsersCount}/${totalUsersCount}` : 'Все на месте?'}
              </span>
            </button>
          )}

          <button
            onClick={() => setDanmakuEnabled(!danmakuEnabled)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
              danmakuEnabled
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'bg-neutral-800/80 text-neutral-400 border border-neutral-700/50'
            }`}
            title="Отображение комментариев чата снизу экрана"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Экранный чат (снизу)</span>
          </button>
        </div>
      </div>

      {/* Main Bottom Controls (only when a video is loaded) */}
      {videoSourceUrl && (
      <div
        className={`absolute bottom-0 left-0 right-0 p-3 md:p-4 bg-gradient-to-t from-black/95 via-black/70 to-transparent z-20 flex flex-col gap-2 transition-opacity duration-300 ${
          showControls || !playbackState.isPlaying || isDraggingSeekRef.current
            ? 'opacity-100'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Smooth Seekbar Container with Pointer Drag Support (Mouse & Touch) */}
        <div
          ref={seekbarRef}
          onPointerDown={handleSeekbarPointerDown}
          onPointerMove={handleSeekbarHover}
          onPointerLeave={() => {
            if (!isDraggingSeekRef.current) setHoverSeekTime(null);
          }}
          className="relative w-full h-3 group/seek flex items-center touch-none cursor-pointer py-2"
        >
          {/* Hover / Drag tooltip with timecode */}
          {hoverSeekTime !== null && (
            <div
              className="absolute -top-7 px-2 py-0.5 rounded bg-black/95 text-[11px] font-mono tabular-nums text-white shadow-xl border border-neutral-700 pointer-events-none -translate-x-1/2"
              style={{ left: `${hoverSeekPos}px` }}
            >
              {formatTime(hoverSeekTime)}
            </div>
          )}

          {/* Background track */}
          <div className="w-full h-1.5 group-hover/seek:h-2.5 bg-neutral-800 rounded-full overflow-hidden transition-all relative">
            {/* Buffered bar */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-neutral-600/70 rounded-full transition-all duration-200"
              style={{ width: `${bufferedPercent}%` }}
            />
            {/* Current progress bar */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-rose-600 to-amber-500 rounded-full"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Seek thumb */}
          <div
            className={`absolute w-4 h-4 bg-white rounded-full shadow-lg transform -translate-x-1/2 transition-transform pointer-events-none border border-neutral-300 ${
              isDraggingSeekRef.current ? 'scale-125' : 'scale-0 group-hover/seek:scale-100'
            }`}
            style={{ left: `${progressPercent}%` }}
          />
        </div>

        {/* Buttons and tools row */}
        <div className="flex items-center justify-between gap-3 text-white text-xs md:text-sm">
          {/* Left: Play/Pause, Time input, Volume */}
          <div className="flex items-center gap-3">
            {/* Play/Pause Button (available to any room participant) */}
            <button
              onClick={handleTogglePlay}
              disabled={!videoSourceUrl}
              className="w-8 h-8 md:w-9 md:h-9 rounded-full bg-white text-black flex items-center justify-center hover:bg-neutral-200 active:scale-95 transition shadow disabled:opacity-50 cursor-pointer"
              title={playbackState.isPlaying ? 'Пауза (Пробел)' : 'Воспроизведение (Пробел)'}
            >
              {playbackState.isPlaying ? (
                <Pause className="w-4 h-4 fill-black" />
              ) : (
                <Play className="w-4 h-4 fill-black ml-0.5" />
              )}
            </button>

            {/* Time Display */}
            <div className="font-mono tabular-nums text-neutral-300 text-xs tracking-tight">
              <span className="text-white font-medium">{formatTime(displayTime)}</span>
              <span className="text-neutral-500 mx-1">/</span>
              <span>{formatTime(duration)}</span>
            </div>

            {/* Native Buffer / Local File Indicator */}
            {videoSourceUrl && duration > 0 && (
              <div
                className="hidden sm:flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-900/90 border border-neutral-700/60 text-[11px] font-mono tabular-nums"
                title={
                  isLocalFile
                    ? 'Видео воспроизводится с вашего устройства (0 байт входящего трафика)'
                    : bufferAheadSeconds > 0
                    ? `Нативный буфер браузера: +${Math.round(bufferAheadSeconds)} сек запаса (HTTP 206 стриминг)`
                    : 'Потоковое воспроизведение (HTTP 206)'
                }
              >
                <span className={isLocalFile || bufferAheadSeconds >= 10 ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                  ⚡
                </span>
                <span className="text-neutral-400">
                  {isLocalFile ? 'Файл:' : 'Буфер:'}
                </span>
                <span className={isLocalFile || bufferAheadSeconds >= 10 ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                  {isLocalFile
                    ? 'Локально'
                    : bufferAheadSeconds >= 60
                    ? `+${Math.floor(bufferAheadSeconds / 60)}:${Math.floor(bufferAheadSeconds % 60).toString().padStart(2, '0')}`
                    : `+${Math.round(bufferAheadSeconds)}с`}
                </span>
              </div>
            )}

            {/* Volume Control (hidden on mobile phones to preserve space for controls) */}
            <div className="hidden sm:flex items-center gap-1.5 group/vol">
              <button
                onClick={toggleMute}
                className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-300 hover:text-white transition cursor-pointer"
                title={isMuted ? 'Включить звук (M)' : 'Выключить звук (M)'}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-rose-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                className="w-16 md:w-20 accent-rose-500 h-1 bg-neutral-700 rounded-lg cursor-pointer"
              />
            </div>
          </div>

          {/* Right: Skip Intro (+90s), Force Play, Precise Timing block, Fullscreen */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Skip Intro (+90s) */}
            <button
              type="button"
              onClick={handleSkipIntro}
              disabled={!videoSourceUrl}
              className="px-2 sm:px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 border border-rose-500/40 text-xs font-semibold flex items-center gap-1.5 transition active:scale-95 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              title="Пропустить заставку (+90 секунд для всех)"
            >
              <SkipForward className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="hidden sm:inline">Пропустить заставку</span>
              <span className="font-mono tabular-nums text-[11px] text-rose-300">+90с</span>
            </button>

            {/* Force Play override */}
            <button
              onClick={onForcePlay}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              title="Снять буферную паузу и запустить принудительно для всех"
            >
              <Zap className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
              <span className="hidden sm:inline">Force Play</span>
            </button>

            {/* Exact Time Jump Input Form */}
            <form onSubmit={handleApplyExactTime} className="hidden md:flex items-center gap-1">
                <div className="relative">
                  <input
                    type="text"
                    placeholder="ЧЧ:ММ:СС"
                    value={exactTimeInput}
                    onChange={(e) => {
                      setExactTimeInput(e.target.value);
                      setTimeInputError('');
                    }}
                    className="w-24 bg-neutral-900/90 border border-neutral-700 focus:border-amber-500 text-neutral-200 text-xs rounded-lg px-2 py-1 font-mono outline-none transition"
                  />
                  {timeInputError && (
                    <div className="absolute bottom-full mb-1 left-0 bg-rose-900/95 border border-rose-700 text-rose-200 text-[10px] px-2 py-1 rounded shadow-lg whitespace-nowrap z-50">
                      {timeInputError}
                    </div>
                  )}
                </div>
                <button
                  type="submit"
                  className="px-2 py-1 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded-lg text-xs font-medium border border-neutral-700 transition cursor-pointer"
                  title="Перейти к указанному таймкоду (Enter)"
                >
                  <Clock className="w-3 h-3" />
                </button>
              </form>

            {/* Theater Mode Toggle (Hide/Show sidebar on PC) */}
            {onToggleTheater && (
              <button
                type="button"
                onClick={onToggleTheater}
                className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-300 hover:text-white transition cursor-pointer hidden md:flex"
                title={isTheaterMode ? 'Свернуть театр (показать панель)' : 'Широкий экран (скрыть панель)'}
              >
                {isTheaterMode ? (
                  <PanelRightOpen className="w-4 h-4 text-amber-400" />
                ) : (
                  <PanelRightClose className="w-4 h-4" />
                )}
              </button>
            )}

            {/* Fullscreen Toggle */}
            <button
              onClick={toggleFullscreen}
              className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-300 hover:text-white transition cursor-pointer"
              title="Полноэкранный режим (F)"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" />
              ) : (
                <Maximize className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
      )}
    </div>
    </div>
  );
};
