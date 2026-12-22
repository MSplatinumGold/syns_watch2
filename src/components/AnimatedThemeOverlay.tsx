import React, { useEffect, useRef } from 'react';
import { ANIMATED_THEME_IDS, type UiThemeId } from '../utils/themes.ts';

interface AnimatedThemeOverlayProps {
  theme: UiThemeId;
}

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  alpha: number;
  crystal: boolean;
  rot: number;
  vRot: number;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  vy: number;
  bucket: 0 | 1; // 0 = faint far drop, 1 = crisp near drop (batched draw calls)
}

interface RainRipple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

interface Star {
  x: number;
  y: number;
  r: number;
  speed: number;
  twinklePhase: number;
  twinkleSpeed: number;
  colorIdx: 0 | 1 | 2;
}

interface Comet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  alpha: number;
  active: boolean;
}

interface Petal {
  x: number;
  y: number;
  size: number;
  vy: number;
  vx: number;
  rot: number;
  vRot: number;
  swayPhase: number;
  alpha: number;
  spriteIdx: number;
}

// Pre-render a crisp crystal snowflake sprite once offscreen (zero per-frame vector stroking)
function createSnowflakeSprite(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size / 2;
  const r = half - 2;
  g.translate(half, half);
  g.strokeStyle = 'rgba(240, 249, 255, 0.95)';
  g.lineWidth = 1.4;
  g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    g.moveTo(0, 0);
    g.lineTo(cos * r, sin * r);
    const bx = cos * r * 0.58;
    const by = sin * r * 0.58;
    const bl = r * 0.34;
    g.moveTo(bx, by);
    g.lineTo(bx + Math.cos(angle - 0.55) * bl, by + Math.sin(angle - 0.55) * bl);
    g.moveTo(bx, by);
    g.lineTo(bx + Math.cos(angle + 0.55) * bl, by + Math.sin(angle + 0.55) * bl);
  }
  g.stroke();
  return c;
}

// Pre-render notched sakura petal sprites once offscreen (replaces per-frame bezier fills)
function createSakuraPetalSprite(tint: string, size = 24): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size / 2;
  const s = half * 0.85;
  g.translate(half, half);
  g.fillStyle = tint;
  g.beginPath();
  g.moveTo(0, s * 0.85);
  g.bezierCurveTo(-s * 0.95, s * 0.35, -s * 0.9, -s * 0.65, -s * 0.22, -s * 0.9);
  g.lineTo(0, -s * 0.62);
  g.lineTo(s * 0.22, -s * 0.9);
  g.bezierCurveTo(s * 0.9, -s * 0.65, s * 0.95, s * 0.35, 0, s * 0.85);
  g.closePath();
  g.fill();
  return c;
}

export const AnimatedThemeOverlay: React.FC<AnimatedThemeOverlayProps> = ({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isAnimated = ANIMATED_THEME_IDS.has(theme);

  useEffect(() => {
    if (!isAnimated) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    // Aurora ribbons are soft and slow, so half-resolution canvas at 20 FPS looks identical at ~1/12 GPU cost.
    const isAurora = theme === 'aurora';
    const scaleFactor = isAurora ? 0.5 : 1.0;
    const frameIntervalMs = isAurora ? 50 : 33.3; // 20 FPS for aurora, 30 FPS for particles

    let width = 0;
    let height = 0;
    let rafId = 0;
    let lastDrawTs = performance.now();
    let elapsedSec = 0;
    let stopped = false;

    const resize = () => {
      // Strictly cap at 1.0 (or 0.5 for aurora) so high-DPI / 4K screens don't multiply GPU fill-rate by 2.25x–4x
      width = Math.max(1, Math.floor(window.innerWidth * scaleFactor));
      height = Math.max(1, Math.floor(window.innerHeight * scaleFactor));
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
    };

    resize();
    window.addEventListener('resize', resize);

    // Pre-rendered tiny bitmap sprites (created once per theme switch)
    const snowflakeSprite = theme === 'newyear' ? createSnowflakeSprite(24) : null;
    const petalTints = ['#fbcfe8', '#f9a8d4', '#f472b6'];
    const petalSprites =
      theme === 'sakura' ? petalTints.map((t) => createSakuraPetalSprite(t, 24)) : [];

    // Tuned particle counts for lush visuals with minimal CPU/GPU cost
    const snowflakes: SnowFlake[] =
      theme === 'newyear'
        ? Array.from({ length: 56 }, (_, idx) => {
            const crystal = idx % 4 === 0;
            return {
              x: Math.random() * width,
              y: Math.random() * height,
              r: crystal ? 5.5 + Math.random() * 4.5 : 1.3 + Math.random() * 2.5,
              vy: 20 + Math.random() * 38,
              vx: (Math.random() - 0.5) * 14,
              phase: Math.random() * Math.PI * 2,
              alpha: crystal ? 0.55 + Math.random() * 0.35 : 0.45 + Math.random() * 0.45,
              crystal,
              rot: Math.random() * Math.PI * 2,
              vRot: (Math.random() - 0.5) * 0.75,
            };
          })
        : [];

    const raindrops: RainDrop[] =
      theme === 'rain'
        ? Array.from({ length: 78 }, (_, idx) => ({
            x: Math.random() * (width + 140),
            y: Math.random() * height,
            len: 16 + Math.random() * 24,
            vy: 380 + Math.random() * 280,
            bucket: idx % 2 === 0 ? 0 : 1,
          }))
        : [];

    const ripples: RainRipple[] = [];

    const starColors = ['#ffffff', '#e0f2fe', '#c7d2fe'];
    const stars: Star[] =
      theme === 'space'
        ? Array.from({ length: 96 }, (_, idx) => ({
            x: Math.random() * width,
            y: Math.random() * height,
            r: 0.8 + Math.random() * 1.7,
            speed: 3 + Math.random() * 12,
            twinklePhase: Math.random() * Math.PI * 2,
            twinkleSpeed: 1 + Math.random() * 2.2,
            colorIdx: (idx % 3) as 0 | 1 | 2,
          }))
        : [];

    const comet: Comet = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      len: 115,
      alpha: 0,
      active: false,
    };
    let nextCometAt = 2.5 + Math.random() * 3.5;

    const petals: Petal[] =
      theme === 'sakura'
        ? Array.from({ length: 32 }, (_, idx) => ({
            x: Math.random() * (width + 100),
            y: Math.random() * height,
            size: 11 + Math.random() * 10,
            vy: 22 + Math.random() * 30,
            vx: -12 - Math.random() * 20,
            rot: Math.random() * Math.PI * 2,
            vRot: (Math.random() - 0.5) * 1.8,
            swayPhase: Math.random() * Math.PI * 2,
            alpha: 0.6 + Math.random() * 0.34,
            spriteIdx: idx % petalSprites.length,
          }))
        : [];

    const drawFrame = (dt: number) => {
      elapsedSec += dt;
      ctx.clearRect(0, 0, width, height);

      if (theme === 'newyear') {
        // Round snowflakes batched into a single path fill (ultra-fast)
        ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
        ctx.beginPath();
        for (const f of snowflakes) {
          f.y += f.vy * dt;
          f.x += (f.vx + Math.sin(elapsedSec * 0.9 + f.phase) * 16) * dt;
          if (f.y > height + 14) {
            f.y = -14;
            f.x = Math.random() * width;
          }
          if (f.x < -14) f.x = width + 14;
          if (f.x > width + 14) f.x = -14;
          if (!f.crystal) {
            ctx.moveTo(f.x + f.r, f.y);
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          }
        }
        ctx.fill();

        // Crystal snowflakes drawn from pre-rendered sprite
        if (snowflakeSprite) {
          for (const f of snowflakes) {
            if (!f.crystal) continue;
            f.rot += f.vRot * dt;
            const d = f.r * 2;
            ctx.save();
            ctx.translate(f.x, f.y);
            ctx.rotate(f.rot);
            ctx.globalAlpha = f.alpha;
            ctx.drawImage(snowflakeSprite, -f.r, -f.r, d, d);
            ctx.restore();
          }
          ctx.globalAlpha = 1;
        }
        return;
      }

      if (theme === 'aurora') {
        // Half-res canvas + simple translucent vertical gradients (no heavy 'screen' composite pass)
        const bands = [
          { yBase: 0.24, amp: 28, freq: 0.0044, speed: 0.36, color: 'rgba(16, 185, 129, 0.24)', thick: 92 },
          { yBase: 0.39, amp: 24, freq: 0.0036, speed: -0.26, color: 'rgba(34, 211, 238, 0.20)', thick: 82 },
          { yBase: 0.54, amp: 30, freq: 0.0052, speed: 0.22, color: 'rgba(139, 92, 246, 0.20)', thick: 102 },
        ];
        const step = Math.max(28, width / 14);
        for (const b of bands) {
          const y0 = height * b.yBase;
          const grad = ctx.createLinearGradient(0, y0 - b.thick * 0.7, 0, y0 + b.thick * 0.7);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(0.5, b.color);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, y0 + b.thick);
          for (let x = 0; x <= width + step; x += step) {
            const wave = Math.sin(x * b.freq + elapsedSec * b.speed) * b.amp;
            ctx.lineTo(x, y0 + wave - b.thick * 0.55);
          }
          ctx.lineTo(width, height);
          ctx.lineTo(0, height);
          ctx.closePath();
          ctx.fill();
        }
        return;
      }

      if (theme === 'rain') {
        ctx.lineCap = 'round';
        // Update positions once
        for (const d of raindrops) {
          d.y += d.vy * dt;
          d.x -= d.vy * 0.18 * dt;
          if (d.y > height + 24) {
            if (ripples.length < 10 && Math.random() < 0.2) {
              ripples.push({
                x: Math.max(12, Math.min(width - 12, d.x)),
                y: height - 6 - Math.random() * 14,
                r: 2,
                maxR: 11 + Math.random() * 8,
                alpha: 0.4,
              });
            }
            d.y = -30 - Math.random() * 60;
            d.x = Math.random() * (width + 180);
          }
        }

        // Batch ALL far raindrops in 1 stroke call
        ctx.lineWidth = 1.0;
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.28)';
        ctx.beginPath();
        for (const d of raindrops) {
          if (d.bucket !== 0) continue;
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + d.len * 0.18, d.y - d.len);
        }
        ctx.stroke();

        // Batch ALL near raindrops in 1 stroke call
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.52)';
        ctx.beginPath();
        for (const d of raindrops) {
          if (d.bucket !== 1) continue;
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + d.len * 0.18, d.y - d.len);
        }
        ctx.stroke();

        // Bottom splash ripples (max 10)
        ctx.lineWidth = 1;
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          rp.r += 28 * dt;
          rp.alpha -= 0.85 * dt;
          if (rp.alpha <= 0 || rp.r >= rp.maxR) {
            ripples.splice(i, 1);
            continue;
          }
          ctx.strokeStyle = `rgba(186, 230, 253, ${rp.alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.28, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        return;
      }

      if (theme === 'space') {
        for (const s of stars) {
          s.x -= s.speed * dt;
          if (s.x < -4) {
            s.x = width + 4;
            s.y = Math.random() * height;
          }
        }

        // Group by color to reduce fillStyle switches to 3 per frame
        for (let c = 0; c < 3; c++) {
          ctx.fillStyle = starColors[c];
          for (const s of stars) {
            if (s.colorIdx !== c) continue;
            ctx.globalAlpha = 0.5 + 0.5 * Math.sin(elapsedSec * s.twinkleSpeed + s.twinklePhase);
            ctx.fillRect(s.x, s.y, s.r, s.r);
          }
        }
        ctx.globalAlpha = 1;

        if (!comet.active && elapsedSec >= nextCometAt) {
          comet.active = true;
          comet.x = width * (0.4 + Math.random() * 0.55);
          comet.y = -20;
          comet.vx = -380 - Math.random() * 140;
          comet.vy = 210 + Math.random() * 90;
          comet.alpha = 0.92;
          nextCometAt = elapsedSec + 4 + Math.random() * 4.5;
        }
        if (comet.active) {
          comet.x += comet.vx * dt;
          comet.y += comet.vy * dt;
          comet.alpha -= dt * 0.75;
          if (comet.alpha <= 0 || comet.x < -150 || comet.y > height + 150) {
            comet.active = false;
          } else {
            const tailX = comet.x - (comet.vx / 420) * comet.len;
            const tailY = comet.y - (comet.vy / 420) * comet.len;
            const g = ctx.createLinearGradient(comet.x, comet.y, tailX, tailY);
            g.addColorStop(0, `rgba(224, 242, 254, ${comet.alpha.toFixed(2)})`);
            g.addColorStop(1, 'rgba(99, 102, 241, 0)');
            ctx.strokeStyle = g;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(comet.x, comet.y);
            ctx.lineTo(tailX, tailY);
            ctx.stroke();
          }
        }
        return;
      }

      if (theme === 'sakura' && petalSprites.length > 0) {
        for (const p of petals) {
          p.y += p.vy * dt;
          p.x += (p.vx + Math.sin(elapsedSec * 1.1 + p.swayPhase) * 18) * dt;
          p.rot += p.vRot * dt;
          if (p.y > height + 22 || p.x < -22) {
            p.y = -18 - Math.random() * 40;
            p.x = Math.random() * (width + 140);
          }
          const half = p.size * 0.5;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = p.alpha;
          ctx.drawImage(petalSprites[p.spriteIdx], -half, -half, p.size, p.size);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }
    };

    const scheduleNext = () => {
      if (stopped || document.hidden) return;
      rafId = requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      rafId = 0;
      if (stopped || document.hidden) return;
      const elapsedMs = now - lastDrawTs;
      if (elapsedMs >= frameIntervalMs) {
        const dt = Math.min(0.08, Math.max(0.001, elapsedMs / 1000));
        lastDrawTs = now;
        drawFrame(dt);
      }
      scheduleNext();
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!stopped && !rafId) {
        lastDrawTs = performance.now();
        scheduleNext();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    drawFrame(0.033);
    scheduleNext();

    return () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('resize', resize);
    };
  }, [isAnimated, theme]);

  if (!isAnimated) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10"
    />
  );
};
