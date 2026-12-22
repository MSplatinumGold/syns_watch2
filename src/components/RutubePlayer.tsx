import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Play, Sparkles, Check } from 'lucide-react';
import type { AdWaitUser, YouTubePlaybackState, YouTubeTrack } from '../types/watchparty.ts';
import { getRutubeEmbedUrl } from '../utils/rutube.ts';

interface RutubePlayerProps {
  currentTrack: YouTubeTrack;
  playbackState: YouTubePlaybackState;
  clockOffsetMs: number;
  currentUserId: string;
  adWaitUsers?: AdWaitUser[];
  onPlay: (currentTime: number) => void;
  onPause: (currentTime: number) => void;
  onSeek: (targetTime: number) => void;
  onAdStateChange?: (active: boolean, currentTime?: number) => void;
  onTrackEnded: () => void;
}

const AD_START_EVENTS = new Set([
  'player:adStart',
  'adStart',
  'player:adBegin',
  'adBegin',
]);

const AD_END_EVENTS = new Set([
  'player:adEnd',
  'adEnd',
  'player:adComplete',
  'adComplete',
  'player:adSkip',
  'adSkip',
  'player:adError',
  'adError',
]);

function isRutubeOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === 'rutube.ru' || host.endsWith('.rutube.ru');
  } catch {
    return false;
  }
}

export const RutubePlayer: React.FC<RutubePlayerProps> = ({
  currentTrack,
  playbackState,
  clockOffsetMs,
  currentUserId,
  adWaitUsers = [],
  onPlay,
  onPause,
  onSeek,
  onAdStateChange,
  onTrackEnded,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [isPlayerReady, setIsPlayerReady] = useState(false);

  const currentTimeRef = useRef(0);
  const lastTickWallRef = useRef(0);
  const lastKnownStateRef = useRef<string>('');
  const ignoreRemoteEchoUntilRef = useRef(0);

  // Ad detection refs
  const isSelfAdRef = useRef(false);
  const adStartedAtRef = useRef(0);
  const lastMainTimeDuringAdRef = useRef<number | null>(null);

  // Keep latest callbacks/props accessible inside window message listener
  const playbackStateRef = useRef(playbackState);
  const clockOffsetMsRef = useRef(clockOffsetMs);
  const onPlayRef = useRef(onPlay);
  const onPauseRef = useRef(onPause);
  const onSeekRef = useRef(onSeek);
  const onAdStateChangeRef = useRef(onAdStateChange);
  const onTrackEndedRef = useRef(onTrackEnded);

  useEffect(() => {
    playbackStateRef.current = playbackState;
  }, [playbackState]);
  useEffect(() => {
    clockOffsetMsRef.current = clockOffsetMs;
  }, [clockOffsetMs]);
  useEffect(() => {
    onPlayRef.current = onPlay;
  }, [onPlay]);
  useEffect(() => {
    onPauseRef.current = onPause;
  }, [onPause]);
  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);
  useEffect(() => {
    onAdStateChangeRef.current = onAdStateChange;
  }, [onAdStateChange]);
  useEffect(() => {
    onTrackEndedRef.current = onTrackEnded;
  }, [onTrackEnded]);

  const otherAdWaitUsers = useMemo(
    () => adWaitUsers.filter((u) => u.userId !== currentUserId),
    [adWaitUsers, currentUserId]
  );
  const isSelfWaiting = useMemo(
    () => adWaitUsers.some((u) => u.userId === currentUserId),
    [adWaitUsers, currentUserId]
  );

  const sendCommand = (type: string, data: Record<string, unknown> = {}) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ type, data }), 'https://rutube.ru');
    } catch {
      // ignore postMessage errors if frame is mid-navigation
    }
  };

  const computeTargetTime = (state: YouTubePlaybackState) => {
    if (!state.isPlaying) return Math.max(0, state.currentTime);
    const serverNow = Date.now() + clockOffsetMsRef.current;
    const elapsed = Math.max(0, (serverNow - state.lastUpdatedServerTime) / 1000);
    return Math.max(0, state.currentTime + elapsed);
  };

  const applyRemoteState = (state: YouTubePlaybackState, forceSeek = false) => {
    if (isSelfAdRef.current) return;
    const targetTime = computeTargetTime(state);
    ignoreRemoteEchoUntilRef.current = Date.now() + 1000;

    if (forceSeek || Math.abs(currentTimeRef.current - targetTime) > 1.8) {
      sendCommand('player:setCurrentTime', { time: targetTime });
      currentTimeRef.current = targetTime;
    }

    if (state.isPlaying) {
      sendCommand('player:play');
    } else {
      sendCommand('player:pause');
    }
  };

  // Reset per-track local refs on track change and clear any dangling self-ad state
  useEffect(() => {
    setIsPlayerReady(false);
    currentTimeRef.current = 0;
    lastTickWallRef.current = 0;
    lastKnownStateRef.current = '';
    ignoreRemoteEchoUntilRef.current = Date.now() + 1200;

    return () => {
      if (isSelfAdRef.current) {
        isSelfAdRef.current = false;
        lastMainTimeDuringAdRef.current = null;
        onAdStateChangeRef.current?.(false, currentTimeRef.current);
      }
    };
  }, [currentTrack.id]);

  // Listen to Rutube iframe postMessage events
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isRutubeOrigin(event.origin)) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;

      let msg: { type?: string; data?: Record<string, unknown> } | null = null;
      if (typeof event.data === 'string') {
        try {
          msg = JSON.parse(event.data) as { type?: string; data?: Record<string, unknown> };
        } catch {
          return;
        }
      } else if (event.data && typeof event.data === 'object') {
        msg = event.data as { type?: string; data?: Record<string, unknown> };
      }
      if (!msg || typeof msg.type !== 'string') return;

      const eventType = msg.type;
      const data = (msg.data && typeof msg.data === 'object' ? msg.data : {}) as Record<
        string,
        unknown
      >;

      // Ad started
      if (AD_START_EVENTS.has(eventType)) {
        if (!isSelfAdRef.current) {
          isSelfAdRef.current = true;
          adStartedAtRef.current = Date.now();
          lastMainTimeDuringAdRef.current = currentTimeRef.current;
          onAdStateChangeRef.current?.(true, currentTimeRef.current);
        }
        return;
      }

      // Ad ended / skipped / errored
      if (AD_END_EVENTS.has(eventType)) {
        if (isSelfAdRef.current) {
          isSelfAdRef.current = false;
          lastMainTimeDuringAdRef.current = null;
          onAdStateChangeRef.current?.(false, currentTimeRef.current);
        }
        return;
      }

      if (eventType === 'player:ready') {
        setIsPlayerReady(true);
        applyRemoteState(playbackStateRef.current, true);
        return;
      }

      if (eventType === 'player:currentTime') {
        const rawTime = typeof data.time === 'number' ? data.time : Number(data.time);
        if (!Number.isFinite(rawTime) || rawTime < 0) return;

        // Fallback ad-end detection: if Rutube omitted player:adEnd, detect main timeline advancing
        if (isSelfAdRef.current) {
          const elapsedSinceAdStart = Date.now() - adStartedAtRef.current;
          if (elapsedSinceAdStart > 900) {
            const base = lastMainTimeDuringAdRef.current;
            if (base !== null && Math.abs(rawTime - base) >= 0.4 && Math.abs(rawTime - base) < 60) {
              isSelfAdRef.current = false;
              lastMainTimeDuringAdRef.current = null;
              currentTimeRef.current = rawTime;
              lastTickWallRef.current = Date.now();
              onAdStateChangeRef.current?.(false, rawTime);
              return;
            }
          }
          // Keep currentTime untouched while ad plays if Rutube reports 0/ad timer
          return;
        }

        const now = Date.now();
        const prevTime = currentTimeRef.current;
        const prevWall = lastTickWallRef.current;
        currentTimeRef.current = rawTime;
        lastTickWallRef.current = now;

        // Detect manual seek via large jump outside echo suppression window
        if (prevWall > 0 && now >= ignoreRemoteEchoUntilRef.current) {
          const wallDelta = (now - prevWall) / 1000;
          const timeDelta = rawTime - prevTime;
          if (Math.abs(timeDelta - wallDelta) > 3.5 && Math.abs(timeDelta) > 3.5) {
            ignoreRemoteEchoUntilRef.current = now + 700;
            onSeekRef.current(rawTime);
          }
        }
        return;
      }

      if (eventType === 'player:changeState') {
        const state = typeof data.state === 'string' ? data.state.toLowerCase() : '';
        if (!state || state === lastKnownStateRef.current) return;
        lastKnownStateRef.current = state;

        if (isSelfAdRef.current) return;

        if (state === 'completed') {
          onTrackEndedRef.current();
          return;
        }

        if (Date.now() < ignoreRemoteEchoUntilRef.current) return;

        if (state === 'playing') {
          if (!playbackStateRef.current.isPlaying) {
            ignoreRemoteEchoUntilRef.current = Date.now() + 700;
            onPlayRef.current(currentTimeRef.current);
          }
        } else if (state === 'paused' || state === 'pause') {
          if (playbackStateRef.current.isPlaying) {
            ignoreRemoteEchoUntilRef.current = Date.now() + 700;
            onPauseRef.current(currentTimeRef.current);
          }
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // Apply remote playback state changes when player is ready
  useEffect(() => {
    if (!isPlayerReady) return;
    applyRemoteState(playbackState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isPlayerReady,
    playbackState.isPlaying,
    playbackState.currentTime,
    playbackState.lastUpdatedServerTime,
  ]);

  const handleManualDoneAd = () => {
    isSelfAdRef.current = false;
    lastMainTimeDuringAdRef.current = null;
    onAdStateChange?.(false, currentTimeRef.current);
  };

  const handleOverrideWait = () => {
    onPlay(currentTimeRef.current);
  };

  const embedUrl = useMemo(() => getRutubeEmbedUrl(currentTrack.videoId), [currentTrack.videoId]);
  const waitingNames = otherAdWaitUsers.map((u) => u.nickname).join(', ');

  return (
    <div className="w-full h-full relative rounded-2xl overflow-hidden bg-black border border-neutral-800">
      <iframe
        ref={iframeRef}
        key={currentTrack.id}
        src={embedUrl}
        title={currentTrack.title}
        allow="clipboard-write; autoplay; fullscreen; picture-in-picture"
        allowFullScreen
        className="w-full h-full border-0"
      />

      {/* Subtle Beta badge */}
      <div className="pointer-events-none absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-950/75 border border-sky-500/40 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider text-sky-300">
        <Sparkles className="w-2.5 h-2.5" />
        <span>Rutube Beta</span>
      </div>

      {/* Waiting overlay when other participant(s) are watching an ad */}
      {otherAdWaitUsers.length > 0 && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4">
          <div className="max-w-sm w-full rounded-2xl bg-neutral-950/90 border border-amber-500/40 p-4 text-center shadow-2xl space-y-3">
            <div className="mx-auto w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300">
              <Clock className="w-5 h-5 animate-pulse" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                У {waitingNames} идёт реклама — ждём…
              </p>
              <p className="text-[11px] text-neutral-400">
                Просмотр продолжится автоматически, как только реклама закончится.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOverrideWait}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-xs font-semibold text-white transition cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Запустить сейчас</span>
            </button>
          </div>
        </div>
      )}

      {/* Self-ad chip so viewer knows others are waiting + manual "Готово" button */}
      {isSelfWaiting && (
        <div className="absolute bottom-14 left-3 z-20 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-neutral-950/90 border border-amber-500/45 backdrop-blur-sm shadow-lg">
          <Clock className="w-3.5 h-3.5 text-amber-300 animate-pulse shrink-0" />
          <span className="text-[11px] font-medium text-amber-100">
            Идёт реклама · участники ждут
          </span>
          <button
            type="button"
            onClick={handleManualDoneAd}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-[10px] font-semibold text-amber-200 transition cursor-pointer"
          >
            <Check className="w-3 h-3" />
            <span>Готово</span>
          </button>
        </div>
      )}
    </div>
  );
};
