import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Gauge,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Youtube,
} from 'lucide-react';
import type { YouTubePlaybackState, YouTubeTrack } from '../types/watchparty.ts';
import { formatTime } from '../utils/format.ts';
import {
  loadYouTubeIframeApi,
  type YouTubePlayerInstance,
} from '../utils/youtube.ts';

interface YouTubePlayerProps {
  currentTrack?: YouTubeTrack;
  playbackState: YouTubePlaybackState;
  clockOffsetMs: number;
  onPlay: (currentTime: number) => void;
  onPause: (currentTime: number) => void;
  onSeek: (targetTime: number) => void;
  onTrackEnded?: () => void;
  onOpenPicker?: () => void;
}

const YT_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

// Strict sync thresholds: max allowed drift is 2.8s; 0.8s..2.8s behind speeds up to 1.25x.
const HARD_SEEK_DRIFT_SEC = 2.8;
const CATCHUP_LAG_MIN_SEC = 0.8;
const AHEAD_SEEK_DRIFT_SEC = 2.4;
const CONVERGED_TOLERANCE_SEC = 0.25;

function getYouTubeErrorText(code: number): string {
  switch (code) {
    case 2:
      return 'Некорректный идентификатор видео YouTube.';
    case 5:
      return 'Видео не удалось воспроизвести в HTML5-плеере.';
    case 100:
      return 'Видео удалено или скрыто автором (приватное).';
    case 101:
    case 150:
      return 'Владелец видео запретил встроенное воспроизведение на сторонних сайтах.';
    default:
      return `Ошибка воспроизведения YouTube (код ${code}).`;
  }
}

export const YouTubePlayer: React.FC<YouTubePlayerProps> = ({
  currentTrack,
  playbackState,
  clockOffsetMs,
  onPlay,
  onPause,
  onSeek,
  onTrackEnded,
  onOpenPicker,
}) => {
  const hostContainerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayerInstance | null>(null);
  const isPlayerReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string>('');

  const [apiLoading, setApiLoading] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [needsInteractionPlay, setNeedsInteractionPlay] = useState(false);
  const [syncRate, setSyncRate] = useState<number>(1);
  const [driftSec, setDriftSec] = useState<number>(0);
  const [localTime, setLocalTime] = useState<number>(0);
  const [localDuration, setLocalDuration] = useState<number>(0);
  const [sliderDraftTime, setSliderDraftTime] = useState<number | null>(null);

  // Refs synced to latest props for interval & YouTube event callbacks
  const playbackRef = useRef(playbackState);
  playbackRef.current = playbackState;
  const clockOffsetRef = useRef(clockOffsetMs);
  clockOffsetRef.current = clockOffsetMs;
  const syncRateRef = useRef(syncRate);
  syncRateRef.current = syncRate;
  const localDurationRef = useRef(localDuration);
  localDurationRef.current = localDuration;

  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;
  const onPauseRef = useRef(onPause);
  onPauseRef.current = onPause;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;
  const onEndedRef = useRef(onTrackEnded);
  onEndedRef.current = onTrackEnded;

  const remoteGuardUntilRef = useRef<number>(0);
  const lastRemoteSeekTargetRef = useRef<{ targetTime: number; until: number } | null>(null);
  const pendingLocalSeekRef = useRef<{ targetTime: number; until: number } | null>(null);
  const pauseDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScrubbingSliderRef = useRef(false);

  const lastSeekCmdAtRef = useRef<number>(0);
  const lastPlayCmdAtRef = useRef<number>(0);
  const lastObservedTimeRef = useRef<number>(0);
  const lastObservedWallRef = useRef<number>(performance.now());
  const isMountedRef = useRef(true);

  const clearPauseDebounce = useCallback(() => {
    if (pauseDebounceTimerRef.current) {
      clearTimeout(pauseDebounceTimerRef.current);
      pauseDebounceTimerRef.current = null;
    }
  }, []);

  const computeExpectedTime = useCallback(() => {
    const st = playbackRef.current;
    if (!st.isPlaying) {
      return Math.max(0, st.currentTime);
    }
    const estimatedServerNow = Date.now() + clockOffsetRef.current;
    const elapsedSec = Math.max(0, (estimatedServerNow - st.lastUpdatedServerTime) / 1000);
    return Math.max(0, st.currentTime + elapsedSec);
  }, []);

  const guardRemoteAction = useCallback((ms = 750, remoteTargetTime?: number) => {
    const now = performance.now();
    remoteGuardUntilRef.current = Math.max(remoteGuardUntilRef.current, now + ms);
    if (typeof remoteTargetTime === 'number' && Number.isFinite(remoteTargetTime)) {
      lastRemoteSeekTargetRef.current = {
        targetTime: Math.max(0, remoteTargetTime),
        until: now + Math.max(ms + 700, 1400),
      };
    }
  }, []);

  const applyPlaybackRateSafe = useCallback((player: YouTubePlayerInstance, desiredRate: number) => {
    try {
      const current = player.getPlaybackRate();
      if (Math.abs(current - desiredRate) < 0.02) return;
      const available = player.getAvailablePlaybackRates?.() || [1];
      if (!available.includes(desiredRate)) return;
      player.setPlaybackRate(desiredRate);
      setSyncRate(desiredRate);
    } catch {}
  }, []);

  const isMatchedByRemoteTarget = useCallback((pos: number, now: number) => {
    const tgt = lastRemoteSeekTargetRef.current;
    return Boolean(tgt && now <= tgt.until && Math.abs(pos - tgt.targetTime) <= 2.4);
  }, []);

  const emitUserSeek = useCallback(
    (rawTarget: number) => {
      const dur = localDurationRef.current;
      const safeTarget = Math.max(0, dur > 0 ? Math.min(dur, rawTarget) : rawTarget);
      const now = performance.now();

      clearPauseDebounce();
      remoteGuardUntilRef.current = 0;
      lastRemoteSeekTargetRef.current = null;
      pendingLocalSeekRef.current = {
        targetTime: safeTarget,
        until: now + 2800,
      };
      lastObservedTimeRef.current = safeTarget;
      lastObservedWallRef.current = now;
      lastSeekCmdAtRef.current = now;
      setLocalTime(safeTarget);

      onSeekRef.current(safeTarget);
    },
    [clearPauseDebounce]
  );

  // Initialize / destroy YouTube player when track availability changes
  useEffect(() => {
    isMountedRef.current = true;
    const videoId = currentTrack?.videoId;
    if (!videoId || !hostContainerRef.current) {
      clearPauseDebounce();
      pendingLocalSeekRef.current = null;
      lastRemoteSeekTargetRef.current = null;
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {}
        playerRef.current = null;
        isPlayerReadyRef.current = false;
        loadedVideoIdRef.current = '';
      }
      setPlayerError(null);
      setNeedsInteractionPlay(false);
      setSyncRate(1);
      setDriftSec(0);
      setLocalTime(0);
      setLocalDuration(0);
      setSliderDraftTime(null);
      return;
    }

    // If player already exists, switch track cleanly without destroying iframe
    if (playerRef.current && isPlayerReadyRef.current) {
      if (loadedVideoIdRef.current !== videoId) {
        clearPauseDebounce();
        pendingLocalSeekRef.current = null;
        loadedVideoIdRef.current = videoId;
        setPlayerError(null);
        setNeedsInteractionPlay(false);
        setLocalDuration(0);
        setSliderDraftTime(null);
        const startSec = Math.max(0, computeExpectedTime());
        guardRemoteAction(1100, startSec);
        lastSeekCmdAtRef.current = performance.now();
        lastObservedTimeRef.current = startSec;
        lastObservedWallRef.current = performance.now();
        setLocalTime(startSec);
        try {
          if (playbackRef.current.isPlaying) {
            lastPlayCmdAtRef.current = performance.now();
            playerRef.current.loadVideoById({ videoId, startSeconds: Math.floor(startSec) });
          } else {
            playerRef.current.cueVideoById({ videoId, startSeconds: Math.floor(startSec) });
          }
          applyPlaybackRateSafe(playerRef.current, 1);
        } catch {}
      }
      return;
    }

    let cancelled = false;
    setApiLoading(true);
    setPlayerError(null);
    setLocalDuration(0);
    setSliderDraftTime(null);

    const mountNode = document.createElement('div');
    mountNode.className = 'w-full h-full';
    hostContainerRef.current.innerHTML = '';
    hostContainerRef.current.appendChild(mountNode);

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !isMountedRef.current) return;
        setApiLoading(false);

        const initialStart = Math.max(0, Math.floor(computeExpectedTime()));
        guardRemoteAction(1100, initialStart);
        loadedVideoIdRef.current = videoId;
        lastObservedTimeRef.current = initialStart;
        lastObservedWallRef.current = performance.now();
        setLocalTime(initialStart);

        const player = new YT.Player(mountNode, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            autoplay: playbackRef.current.isPlaying ? 1 : 0,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              isPlayerReadyRef.current = true;
              const target = ev.target;
              const expected = computeExpectedTime();
              guardRemoteAction(900, expected);
              lastSeekCmdAtRef.current = performance.now();
              try {
                const dur = target.getDuration?.() || 0;
                if (Number.isFinite(dur) && dur > 0) {
                  setLocalDuration(dur);
                }
                if (expected > 1) {
                  target.seekTo(expected, true);
                }
                if (playbackRef.current.isPlaying) {
                  lastPlayCmdAtRef.current = performance.now();
                  target.playVideo();
                } else {
                  target.pauseVideo();
                }
              } catch {}
            },
            onPlaybackRateChange: (ev) => {
              setSyncRate(ev.data);
            },
            onError: (ev) => {
              setPlayerError(getYouTubeErrorText(ev.data));
            },
            onStateChange: (ev) => {
              if (cancelled) return;
              const p = ev.target;
              const now = performance.now();

              let currentPos = 0;
              try {
                currentPos = p.getCurrentTime();
                const dur = p.getDuration?.() || 0;
                if (Number.isFinite(dur) && dur > 0) {
                  setLocalDuration(dur);
                }
              } catch {
                return;
              }

              if (!isScrubbingSliderRef.current) {
                setLocalTime(currentPos);
              }

              if (ev.data === YT_STATE.PLAYING) {
                setNeedsInteractionPlay(false);
                clearPauseDebounce();
              } else if (ev.data === YT_STATE.BUFFERING) {
                // Scrubbing on YouTube's timeline emits PAUSED -> BUFFERING -> PLAYING.
                clearPauseDebounce();
              }

              if (ev.data === YT_STATE.ENDED && playbackRef.current.isPlaying) {
                clearPauseDebounce();
                onEndedRef.current?.();
                return;
              }

              const inRemoteGuard =
                now <= remoteGuardUntilRef.current &&
                (!lastRemoteSeekTargetRef.current ||
                  isMatchedByRemoteTarget(currentPos, now));

              if (inRemoteGuard) {
                lastObservedTimeRef.current = currentPos;
                lastObservedWallRef.current = now;
                return;
              }

              const dt = Math.max(0, (now - lastObservedWallRef.current) / 1000);
              const projectedPos =
                lastObservedTimeRef.current +
                (playbackRef.current.isPlaying ? dt * (syncRateRef.current || 1) : 0);
              const jump = Math.abs(currentPos - projectedPos);

              if (ev.data === YT_STATE.PLAYING) {
                if (!playbackRef.current.isPlaying) {
                  pendingLocalSeekRef.current = {
                    targetTime: currentPos,
                    until: now + 2200,
                  };
                  onPlayRef.current(currentPos);
                } else if (jump > 1.2) {
                  emitUserSeek(currentPos);
                }
              } else if (ev.data === YT_STATE.BUFFERING || ev.data === YT_STATE.CUED) {
                if (jump > 1.2) {
                  emitUserSeek(currentPos);
                }
              } else if (ev.data === YT_STATE.PAUSED) {
                if (!playbackRef.current.isPlaying) {
                  if (jump > 1.0) {
                    emitUserSeek(currentPos);
                  }
                } else if (jump > 1.2) {
                  // Direct jump reported during pause transition -> treat as seek, not pause
                  emitUserSeek(currentPos);
                } else {
                  // Debounce pause: dragging the YouTube scrubber briefly triggers PAUSED before BUFFERING/PLAYING
                  const pausedAt = currentPos;
                  clearPauseDebounce();
                  pauseDebounceTimerRef.current = setTimeout(() => {
                    pauseDebounceTimerRef.current = null;
                    const activePlayer = playerRef.current;
                    if (!activePlayer || !isPlayerReadyRef.current) return;
                    let st = -1;
                    let latestTime = pausedAt;
                    try {
                      st = activePlayer.getPlayerState();
                      latestTime = activePlayer.getCurrentTime();
                    } catch {
                      return;
                    }
                    if (Math.abs(latestTime - pausedAt) > 1.2) {
                      emitUserSeek(latestTime);
                      return;
                    }
                    if (st === YT_STATE.PAUSED && playbackRef.current.isPlaying) {
                      onPauseRef.current(latestTime);
                    }
                  }, 280);
                }
              }

              lastObservedTimeRef.current = currentPos;
              lastObservedWallRef.current = now;
            },
          },
        });

        playerRef.current = player;
      })
      .catch((err) => {
        if (!cancelled) {
          setApiLoading(false);
          setPlayerError(err instanceof Error ? err.message : 'Ошибка инициализации YouTube');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    currentTrack?.videoId,
    computeExpectedTime,
    guardRemoteAction,
    applyPlaybackRateSafe,
    clearPauseDebounce,
    isMatchedByRemoteTarget,
    emitUserSeek,
  ]);

  // Cleanup YT instance on full unmount
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      clearPauseDebounce();
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {}
        playerRef.current = null;
      }
      isPlayerReadyRef.current = false;
    };
  }, [clearPauseDebounce]);

  // React immediately when server playback state changes (play / pause / seek)
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !isPlayerReadyRef.current || !currentTrack?.videoId) return;
    if (isScrubbingSliderRef.current) return;

    const now = performance.now();
    const expected = computeExpectedTime();

    if (pendingLocalSeekRef.current) {
      if (Math.abs(expected - pendingLocalSeekRef.current.targetTime) <= 2.0) {
        // Server confirmed our own local seek; do not re-seek or block subsequent scrubs.
        pendingLocalSeekRef.current = null;
      } else if (now < pendingLocalSeekRef.current.until) {
        return;
      } else {
        pendingLocalSeekRef.current = null;
      }
    }

    try {
      const actual = player.getCurrentTime();
      const state = player.getPlayerState();
      const diff = Math.abs(expected - actual);

      if (playbackState.isPlaying) {
        if (diff > 1.4) {
          guardRemoteAction(750, expected);
          lastSeekCmdAtRef.current = now;
          player.seekTo(expected, true);
          lastObservedTimeRef.current = expected;
        } else {
          lastObservedTimeRef.current = actual;
        }
        applyPlaybackRateSafe(player, 1);
        if (state !== YT_STATE.PLAYING && state !== YT_STATE.BUFFERING) {
          guardRemoteAction(750, expected);
          lastPlayCmdAtRef.current = now;
          player.playVideo();
        }
      } else {
        applyPlaybackRateSafe(player, 1);
        if (state === YT_STATE.PLAYING || state === YT_STATE.BUFFERING) {
          guardRemoteAction(700, expected);
          player.pauseVideo();
        }
        if (diff > 1.0) {
          guardRemoteAction(750, expected);
          lastSeekCmdAtRef.current = now;
          player.seekTo(expected, true);
          lastObservedTimeRef.current = expected;
        } else {
          lastObservedTimeRef.current = actual;
        }
      }
      lastObservedWallRef.current = now;
    } catch {}
  }, [
    playbackState.isPlaying,
    playbackState.currentTime,
    playbackState.lastUpdatedServerTime,
    currentTrack?.videoId,
    computeExpectedTime,
    guardRemoteAction,
    applyPlaybackRateSafe,
  ]);

  // Strict periodic sync watchdog (350ms):
  // - Detects user scrubbing (both playing AND paused!) so scrubbing never snaps back
  // - Drift > 2.8s -> seekTo
  // - Lagging 0.8s..2.8s -> 1.25x catch-up until <= 0.25s, then restore 1.0x
  // - Mobile autoplay block detection
  useEffect(() => {
    if (!currentTrack?.videoId) return;

    const intervalId = setInterval(() => {
      const player = playerRef.current;
      if (!player || !isPlayerReadyRef.current) return;

      let actual = 0;
      let state = -1;
      let dur = 0;
      try {
        actual = player.getCurrentTime();
        state = player.getPlayerState();
        dur = player.getDuration?.() || 0;
      } catch {
        return;
      }

      if (Number.isFinite(dur) && dur > 0) {
        setLocalDuration(dur);
      }
      if (!isScrubbingSliderRef.current) {
        setLocalTime(actual);
      }

      const now = performance.now();
      const expected = computeExpectedTime();
      const drift = expected - actual; // positive => behind room; negative => ahead
      setDriftSec(Number(drift.toFixed(1)));

      // Do not interfere while user is actively dragging our slider or pause debounce is resolving
      if (isScrubbingSliderRef.current || pauseDebounceTimerRef.current !== null) {
        lastObservedTimeRef.current = actual;
        lastObservedWallRef.current = now;
        return;
      }

      // Hold off corrective snapback while waiting for server confirmation of our own seek
      if (pendingLocalSeekRef.current) {
        if (Math.abs(expected - pendingLocalSeekRef.current.targetTime) <= 2.0) {
          pendingLocalSeekRef.current = null;
        } else if (now < pendingLocalSeekRef.current.until) {
          lastObservedTimeRef.current = actual;
          lastObservedWallRef.current = now;
          return;
        } else {
          pendingLocalSeekRef.current = null;
        }
      }

      // Detect manual timeline scrubbing (even when PAUSED or CUED, where YT may skip onStateChange!)
      const wallDt = Math.max(0, (now - lastObservedWallRef.current) / 1000);
      const projected =
        lastObservedTimeRef.current +
        (playbackRef.current.isPlaying && state === YT_STATE.PLAYING
          ? wallDt * (syncRateRef.current || 1)
          : 0);
      const scrubDelta = Math.abs(actual - projected);
      const blockedByRecentRemote =
        now <= remoteGuardUntilRef.current && isMatchedByRemoteTarget(actual, now);

      if (scrubDelta > 1.3 && !blockedByRecentRemote && !isMatchedByRemoteTarget(actual, now)) {
        emitUserSeek(actual);
        return;
      }

      lastObservedTimeRef.current = actual;
      lastObservedWallRef.current = now;

      if (!playbackRef.current.isPlaying) {
        if (state === YT_STATE.PLAYING) {
          guardRemoteAction(700, expected);
          player.pauseVideo();
        }
        applyPlaybackRateSafe(player, 1);
        if (Math.abs(drift) > 1.2 && now - lastSeekCmdAtRef.current > 1500) {
          guardRemoteAction(750, expected);
          lastSeekCmdAtRef.current = now;
          lastObservedTimeRef.current = expected;
          player.seekTo(expected, true);
        }
        setNeedsInteractionPlay(false);
        return;
      }

      // Room IS playing
      if (state === YT_STATE.UNSTARTED || state === YT_STATE.CUED || state === YT_STATE.PAUSED) {
        if (now - lastPlayCmdAtRef.current > 1400) {
          guardRemoteAction(750, expected);
          lastPlayCmdAtRef.current = now;
          try {
            player.playVideo();
          } catch {}
          setNeedsInteractionPlay(true);
        }
        return;
      }

      // Avoid interrupting active buffering unless drift grew critical
      if (state === YT_STATE.BUFFERING) {
        if (Math.abs(drift) > 4.5 && now - lastSeekCmdAtRef.current > 3000) {
          guardRemoteAction(900, expected);
          lastSeekCmdAtRef.current = now;
          lastObservedTimeRef.current = expected;
          applyPlaybackRateSafe(player, 1);
          player.seekTo(expected, true);
        }
        return;
      }

      if (state !== YT_STATE.PLAYING) return;

      // Converged within 0.25s -> restore 1.0x
      if (Math.abs(drift) <= CONVERGED_TOLERANCE_SEC) {
        applyPlaybackRateSafe(player, 1);
        return;
      }

      // Exceeded max 2–3s threshold -> hard seek
      if (drift > HARD_SEEK_DRIFT_SEC || drift < -AHEAD_SEEK_DRIFT_SEC) {
        if (now - lastSeekCmdAtRef.current > 2000) {
          guardRemoteAction(850, expected);
          lastSeekCmdAtRef.current = now;
          lastObservedTimeRef.current = expected;
          applyPlaybackRateSafe(player, 1);
          player.seekTo(expected, true);
        }
        return;
      }

      // Lagging 0.8s .. 2.8s -> smooth catch-up at 1.25x
      if (drift >= CATCHUP_LAG_MIN_SEC) {
        const available = player.getAvailablePlaybackRates?.() || [1];
        if (available.includes(1.25)) {
          applyPlaybackRateSafe(player, 1.25);
        } else if (drift > 2.2 && now - lastSeekCmdAtRef.current > 2200) {
          guardRemoteAction(850, expected);
          lastSeekCmdAtRef.current = now;
          lastObservedTimeRef.current = expected;
          player.seekTo(expected, true);
        }
        return;
      }

      // Slightly ahead (-1.2s .. -2.4s) -> gentle 0.75x slowdown if supported
      if (drift <= -1.2) {
        const available = player.getAvailablePlaybackRates?.() || [1];
        if (available.includes(0.75)) {
          applyPlaybackRateSafe(player, 0.75);
        }
      }
    }, 350);

    return () => clearInterval(intervalId);
  }, [
    currentTrack?.videoId,
    computeExpectedTime,
    guardRemoteAction,
    applyPlaybackRateSafe,
    isMatchedByRemoteTarget,
    emitUserSeek,
  ]);

  const handleManualSyncTap = () => {
    const player = playerRef.current;
    if (!player || !isPlayerReadyRef.current) return;
    pendingLocalSeekRef.current = null;
    clearPauseDebounce();
    const expected = computeExpectedTime();
    guardRemoteAction(900, expected);
    lastSeekCmdAtRef.current = performance.now();
    lastPlayCmdAtRef.current = performance.now();
    lastObservedTimeRef.current = expected;
    lastObservedWallRef.current = performance.now();
    try {
      applyPlaybackRateSafe(player, 1);
      if (Math.abs(expected - player.getCurrentTime()) > 0.7) {
        player.seekTo(expected, true);
      }
      if (playbackRef.current.isPlaying) {
        player.playVideo();
      } else {
        player.pauseVideo();
      }
      setNeedsInteractionPlay(false);
    } catch {}
  };

  const handleCommitSliderSeek = (targetSeconds: number) => {
    if (!isScrubbingSliderRef.current) return;
    const player = playerRef.current;
    isScrubbingSliderRef.current = false;
    setSliderDraftTime(null);
    const clamped = Math.max(
      0,
      localDuration > 0 ? Math.min(localDuration, targetSeconds) : targetSeconds
    );
    emitUserSeek(clamped);
    if (player && isPlayerReadyRef.current) {
      try {
        player.seekTo(clamped, true);
      } catch {}
    }
  };

  const handleJumpBy = (deltaSec: number) => {
    const player = playerRef.current;
    const base =
      player && isPlayerReadyRef.current ? player.getCurrentTime() : localTime;
    const target = Math.max(
      0,
      localDuration > 0 ? Math.min(localDuration, base + deltaSec) : base + deltaSec
    );
    emitUserSeek(target);
    if (player && isPlayerReadyRef.current) {
      try {
        player.seekTo(target, true);
      } catch {}
    }
  };

  if (!currentTrack) {
    return (
      <div className="w-full h-full min-h-[210px] rounded-2xl bg-neutral-900 border border-neutral-800 flex flex-col items-center justify-center p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
          <Youtube className="w-6 h-6 text-rose-400" />
        </div>
        <div className="space-y-1 max-w-md">
          <h3 className="text-sm font-semibold text-white">Выберите видео на YouTube</h3>
          <p className="text-xs text-neutral-400 leading-relaxed">
            Откройте каталог и найдите ролик, войдите в свой YouTube-аккаунт или вставьте ссылку в поле ниже — смотреть и управлять плеером могут все участники.
          </p>
        </div>
        {onOpenPicker && (
          <button
            type="button"
            onClick={onOpenPicker}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 shadow-lg shadow-rose-600/25 transition cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>Выбрать видео</span>
          </button>
        )}
      </div>
    );
  }

  const displayedTime = sliderDraftTime !== null ? sliderDraftTime : localTime;

  return (
    <div className="relative w-full h-full min-h-[210px] rounded-2xl bg-black border border-neutral-800 overflow-hidden flex flex-col">
      {/* Embedded YouTube IFrame Mount */}
      <div ref={hostContainerRef} className="w-full flex-1 min-h-0 bg-black" />

      {/* Loading API state */}
      {apiLoading && (
        <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 text-xs text-neutral-300 z-10">
          <Loader2 className="w-6 h-6 text-rose-400 animate-spin" />
          <span>Загружаем YouTube плеер...</span>
        </div>
      )}

      {/* Embed error overlay */}
      {playerError && (
        <div className="absolute inset-0 bg-neutral-950/95 flex flex-col items-center justify-center p-5 text-center gap-3 z-20">
          <AlertTriangle className="w-7 h-7 text-amber-400" />
          <div className="space-y-1 max-w-sm">
            <p className="text-sm font-semibold text-white">Не удалось встроить видео</p>
            <p className="text-xs text-neutral-400">{playerError}</p>
          </div>
          <a
            href={currentTrack.url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[38px] px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-xs font-semibold text-white transition"
          >
            Открыть на YouTube
          </a>
        </div>
      )}

      {/* Mobile Browser Autoplay Gesture Unlock */}
      {needsInteractionPlay && !playerError && (
        <div className="absolute inset-0 bg-black/70 backdrop-blur-[2px] flex flex-col items-center justify-center p-4 z-15">
          <button
            type="button"
            onClick={handleManualSyncTap}
            className="min-h-[48px] px-5 py-3 rounded-2xl bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white text-sm font-semibold shadow-2xl flex items-center gap-2 cursor-pointer transition"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>Нажмите для запуска и синхронизации</span>
          </button>
        </div>
      )}

      {/* Synchronized Timeline Scrubber + Quick Controls Strip */}
      <div className="px-3 py-2 bg-neutral-950 border-t border-neutral-800/90 flex flex-col gap-1.5 text-[11px] shrink-0">
        {localDuration > 0 && (
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums text-[11px] text-neutral-300 shrink-0">
              {formatTime(displayedTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.floor(localDuration))}
              step={1}
              value={Math.min(Math.floor(localDuration), Math.floor(displayedTime))}
              onPointerDown={() => {
                isScrubbingSliderRef.current = true;
              }}
              onChange={(e) => {
                const v = Number(e.target.value);
                isScrubbingSliderRef.current = true;
                setSliderDraftTime(v);
              }}
              onPointerUp={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                handleCommitSliderSeek(v);
              }}
              onPointerCancel={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                handleCommitSliderSeek(v);
              }}
              onKeyUp={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  const v = Number((e.target as HTMLInputElement).value);
                  isScrubbingSliderRef.current = true;
                  handleCommitSliderSeek(v);
                }
              }}
              className="flex-1 min-w-0 h-1.5 accent-rose-500 cursor-pointer"
              aria-label="Перемотка видео"
            />
            <span className="font-mono tabular-nums text-[11px] text-neutral-500 shrink-0">
              {formatTime(localDuration)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <button
              type="button"
              onClick={() => {
                const player = playerRef.current;
                const t =
                  player && isPlayerReadyRef.current
                    ? player.getCurrentTime()
                    : computeExpectedTime();
                clearPauseDebounce();
                if (playbackState.isPlaying) {
                  onPause(t);
                } else {
                  onPlay(t);
                }
              }}
              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white font-medium flex items-center gap-1.5 cursor-pointer shrink-0 transition"
            >
              {playbackState.isPlaying ? (
                <>
                  <Pause className="w-3 h-3 text-rose-400" />
                  <span>Пауза</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 text-emerald-400 fill-emerald-400" />
                  <span>Смотреть</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleJumpBy(-10)}
              className="min-h-[30px] px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer shrink-0 transition"
              title="Назад на 10 секунд"
            >
              <RotateCcw className="w-3 h-3" />
              <span>-10с</span>
            </button>

            <button
              type="button"
              onClick={() => handleJumpBy(10)}
              className="min-h-[30px] px-2 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer shrink-0 transition"
              title="Вперёд на 10 секунд"
            >
              <RotateCw className="w-3 h-3" />
              <span>+10с</span>
            </button>

            <button
              type="button"
              onClick={handleManualSyncTap}
              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer shrink-0 transition"
              title="Принудительно синхронизировать с комнатой"
            >
              <RefreshCw className="w-3 h-3 text-sky-400" />
              <span className="hidden sm:inline">Синхронизировать</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-neutral-400 font-mono tabular-nums">
            {Math.abs(syncRate - 1) > 0.02 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 font-semibold">
                <Gauge className="w-3 h-3" />
                <span>{syncRate}x догон</span>
              </span>
            )}
            <span
              className={
                Math.abs(driftSec) <= 0.8
                  ? 'text-emerald-400'
                  : Math.abs(driftSec) <= 2.8
                  ? 'text-amber-300'
                  : 'text-rose-400'
              }
            >
              {playbackState.isPlaying
                ? Math.abs(driftSec) <= 0.5
                  ? 'Синхронно'
                  : `Сдвиг ${driftSec > 0 ? `+${driftSec}` : driftSec}с`
                : 'На паузе'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
