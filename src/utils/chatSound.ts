// Lightweight Web Audio API synthesizer for incoming chat message notification chimes.
// Reuses a single AudioContext and avoids any network/asset overhead.

let sharedAudioCtx: AudioContext | null = null;
let lastPlayedAt = 0;
let unlockListenersAttached = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function initChatSoundUnlock(): () => void {
  if (typeof window === 'undefined' || unlockListenersAttached) {
    return () => {};
  }

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };

  unlockListenersAttached = true;
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });

  return () => {
    unlockListenersAttached = false;
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}

export function playChatNotificationSound(force = false): void {
  const nowMs = Date.now();
  if (!force && nowMs - lastPlayedAt < 350) {
    return;
  }

  const ctx = getAudioContext();
  if (!ctx) return;

  const triggerTone = () => {
    try {
      lastPlayedAt = Date.now();
      const t = ctx.currentTime;

      // Soft two-note chime (D5 -> A5) with smooth envelope so it never sounds harsh
      const playNote = (freq: number, startOffset: number, duration: number, peakGain: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t + startOffset);

        gain.gain.setValueAtTime(0.0001, t + startOffset);
        gain.gain.exponentialRampToValueAtTime(peakGain, t + startOffset + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + startOffset + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(t + startOffset);
        osc.stop(t + startOffset + duration + 0.015);
      };

      playNote(587.33, 0, 0.09, 0.065);
      playNote(880.0, 0.055, 0.14, 0.075);
    } catch {
      // Ignore Web Audio errors if blocked by browser policy
    }
  };

  if (ctx.state === 'suspended') {
    ctx.resume().then(triggerTone).catch(() => {});
  } else {
    triggerTone();
  }
}
