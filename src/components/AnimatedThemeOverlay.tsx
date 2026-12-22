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
  alpha: number;
  width: number;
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
  color: string;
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
  tint: string;
  flipPhase: number;
  flipSpeed: number;
}

function drawCrystalSnowflake(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * r, sin * r);
    // Tiny side branches
    const bx = cos * r * 0.58;
    const by = sin * r * 0.58;
    const branchLen = r * 0.34;
    const leftAngle = angle - 0.55;
    const rightAngle = angle + 0.55;
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(leftAngle) * branchLen, by + Math.sin(leftAngle) * branchLen);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(rightAngle) * branchLen, by + Math.sin(rightAngle) * branchLen);
  }
  ctx.stroke();
}

function drawSakuraPetal(ctx: CanvasRenderingContext2D, size: number) {
  // Authentic cherry-blossom petal shape with notched cleft tip
  ctx.beginPath();
  ctx.moveTo(0, size * 0.85);
  ctx.bezierCurveTo(-size * 0.95, size * 0.35, -size * 0.9, -size * 0.65, -size * 0.22, -size * 0.9);
  ctx.lineTo(0, -size * 0.62);
  ctx.lineTo(size * 0.22, -size * 0.9);
  ctx.bezierCurveTo(size * 0.9, -size * 0.65, size * 0.95, size * 0.35, 0, size * 0.85);
  ctx.closePath();
  ctx.fill();
}

export const AnimatedThemeOverlay: React.FC<AnimatedThemeOverlayProps> = ({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isAnimated = ANIMATED_THEME_IDS.has(theme);

  useEffect(() => {
    if (!isAnimated) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let lastTs = performance.now();
    let elapsedSec = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    // Initialize particles per theme
    const snowflakes: SnowFlake[] =
      theme === 'newyear'
        ? Array.from({ length: 84 }, (_, idx) => {
            const crystal = idx % 4 === 0;
            return {
              x: Math.random() * width,
              y: Math.random() * height,
              r: crystal ? 4 + Math.random() * 4.5 : 1.3 + Math.random() * 2.8,
              vy: 20 + Math.random() * 42,
              vx: (Math.random() - 0.5) * 16,
              phase: Math.random() * Math.PI * 2,
              alpha: crystal ? 0.5 + Math.random() * 0.42 : 0.42 + Math.random() * 0.52,
              crystal,
              rot: Math.random() * Math.PI * 2,
              vRot: (Math.random() - 0.5) * 0.9,
            };
          })
        : [];

    const raindrops: RainDrop[] =
      theme === 'rain'
        ? Array.from({ length: 118 }, () => ({
            x: Math.random() * (width + 140),
            y: Math.random() * height,
            len: 16 + Math.random() * 26,
            vy: 380 + Math.random() * 320,
            alpha: 0.28 + Math.random() * 0.36,
            width: 1.0 + Math.random() * 0.75,
          }))
        : [];

    const ripples: RainRipple[] = [];

    const starColors = ['#ffffff', '#e0f2fe', '#c7d2fe', '#fef9c3'];
    const stars: Star[] =
      theme === 'space'
        ? Array.from({ length: 145 }, () => ({
            x: Math.random() * width,
            y: Math.random() * height,
            r: 0.7 + Math.random() * 2.0,
            speed: 3 + Math.random() * 14,
            twinklePhase: Math.random() * Math.PI * 2,
            twinkleSpeed: 1 + Math.random() * 2.6,
            color: starColors[Math.floor(Math.random() * starColors.length)],
          }))
        : [];

    const comet: Comet = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      len: 120,
      alpha: 0,
      active: false,
    };
    let nextCometAt = 2.0 + Math.random() * 3.0;

    const petalTints = ['#fbcfe8', '#f9a8d4', '#f472b6', '#fce7f3', '#fda4af'];
    const petals: Petal[] =
      theme === 'sakura'
        ? Array.from({ length: 48 }, () => ({
            x: Math.random() * (width + 100),
            y: Math.random() * height,
            size: 5.5 + Math.random() * 6,
            vy: 22 + Math.random() * 32,
            vx: -12 - Math.random() * 22,
            rot: Math.random() * Math.PI * 2,
            vRot: (Math.random() - 0.5) * 2.0,
            swayPhase: Math.random() * Math.PI * 2,
            alpha: 0.58 + Math.random() * 0.36,
            tint: petalTints[Math.floor(Math.random() * petalTints.length)],
            flipPhase: Math.random() * Math.PI * 2,
            flipSpeed: 1.2 + Math.random() * 1.6,
          }))
        : [];

    const drawFrame = (dt: number) => {
      elapsedSec += dt;
      ctx.clearRect(0, 0, width, height);

      if (theme === 'newyear') {
        // Warm golden & ruby festive bokeh glow
        const g1 = ctx.createRadialGradient(
          width * 0.14,
          height * 0.12,
          0,
          width * 0.14,
          height * 0.12,
          width * 0.36
        );
        g1.addColorStop(0, 'rgba(250, 204, 21, 0.16)');
        g1.addColorStop(1, 'transparent');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, width, height);

        const g2 = ctx.createRadialGradient(
          width * 0.88,
          height * 0.82,
          0,
          width * 0.88,
          height * 0.82,
          width * 0.38
        );
        g2.addColorStop(0, 'rgba(225, 29, 72, 0.18)');
        g2.addColorStop(1, 'transparent');
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, width, height);

        for (const f of snowflakes) {
          f.y += f.vy * dt;
          f.x += (f.vx + Math.sin(elapsedSec * 0.9 + f.phase) * 18) * dt;
          f.rot += f.vRot * dt;
          if (f.y > height + 14) {
            f.y = -14;
            f.x = Math.random() * width;
          }
          if (f.x < -14) f.x = width + 14;
          if (f.x > width + 14) f.x = -14;
          if (f.crystal) {
            ctx.save();
            ctx.translate(f.x, f.y);
            ctx.rotate(f.rot);
            ctx.strokeStyle = `rgba(240, 249, 255, ${f.alpha})`;
            ctx.lineWidth = 1.05;
            ctx.lineCap = 'round';
            drawCrystalSnowflake(ctx, f.r);
            ctx.restore();
          } else {
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(248, 250, 252, ${f.alpha})`;
            ctx.fill();
          }
        }
        return;
      }

      if (theme === 'aurora') {
        const bands = [
          { yBase: 0.24, amp: 56, freq: 0.0022, speed: 0.4, color: 'rgba(16, 185, 129, 0.28)', thick: 185 },
          { yBase: 0.38, amp: 46, freq: 0.0018, speed: -0.3, color: 'rgba(34, 211, 238, 0.24)', thick: 165 },
          { yBase: 0.52, amp: 60, freq: 0.0026, speed: 0.24, color: 'rgba(139, 92, 246, 0.25)', thick: 205 },
        ];
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (const b of bands) {
          const y0 = height * b.yBase;
          const grad = ctx.createLinearGradient(0, y0 - b.thick * 0.7, 0, y0 + b.thick * 0.7);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(0.5, b.color);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, y0 + b.thick);
          const step = Math.max(40, width / 18);
          for (let x = 0; x <= width + step; x += step) {
            const wave =
              Math.sin(x * b.freq + elapsedSec * b.speed) * b.amp +
              Math.cos(x * b.freq * 1.7 - elapsedSec * b.speed * 0.7) * (b.amp * 0.45);
            ctx.lineTo(x, y0 + wave - b.thick * 0.55);
          }
          ctx.lineTo(width, height);
          ctx.lineTo(0, height);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        return;
      }

      if (theme === 'rain') {
        // Soft distant city glow along bottom
        const glow = ctx.createLinearGradient(0, height * 0.6, 0, height);
        glow.addColorStop(0, 'rgba(0,0,0,0)');
        glow.addColorStop(1, 'rgba(56, 189, 248, 0.14)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, height * 0.6, width, height * 0.4);

        ctx.lineCap = 'round';
        for (const d of raindrops) {
          d.y += d.vy * dt;
          d.x -= d.vy * 0.18 * dt;
          if (d.y > height + 24) {
            if (ripples.length < 18 && Math.random() < 0.25) {
              ripples.push({
                x: Math.max(12, Math.min(width - 12, d.x)),
                y: height - 6 - Math.random() * 14,
                r: 2,
                maxR: 12 + Math.random() * 10,
                alpha: 0.45,
              });
            }
            d.y = -30 - Math.random() * 60;
            d.x = Math.random() * (width + 180);
          }
          ctx.lineWidth = d.width;
          ctx.strokeStyle = `rgba(186, 230, 253, ${d.alpha})`;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + d.len * 0.18, d.y - d.len);
          ctx.stroke();
        }

        // Subtle raindrop splash ripples along bottom edge
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          rp.r += 28 * dt;
          rp.alpha -= 0.85 * dt;
          if (rp.alpha <= 0 || rp.r >= rp.maxR) {
            ripples.splice(i, 1);
            continue;
          }
          ctx.strokeStyle = `rgba(186, 230, 253, ${rp.alpha})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.28, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        return;
      }

      if (theme === 'space') {
        const nebula = ctx.createRadialGradient(
          width * 0.72,
          height * 0.25,
          0,
          width * 0.72,
          height * 0.25,
          width * 0.48
        );
        nebula.addColorStop(0, 'rgba(99, 102, 241, 0.20)');
        nebula.addColorStop(0.5, 'rgba(34, 211, 238, 0.08)');
        nebula.addColorStop(1, 'transparent');
        ctx.fillStyle = nebula;
        ctx.fillRect(0, 0, width, height);

        for (const s of stars) {
          s.x -= s.speed * dt;
          if (s.x < -4) {
            s.x = width + 4;
            s.y = Math.random() * height;
          }
          const twinkle = 0.48 + 0.52 * Math.sin(elapsedSec * s.twinkleSpeed + s.twinklePhase);
          ctx.globalAlpha = twinkle;
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        if (!comet.active && elapsedSec >= nextCometAt) {
          comet.active = true;
          comet.x = width * (0.4 + Math.random() * 0.55);
          comet.y = -20;
          comet.vx = -400 - Math.random() * 140;
          comet.vy = 220 + Math.random() * 90;
          comet.alpha = 0.95;
          nextCometAt = elapsedSec + 3.5 + Math.random() * 4.5;
        }
        if (comet.active) {
          comet.x += comet.vx * dt;
          comet.y += comet.vy * dt;
          comet.alpha -= dt * 0.72;
          if (comet.alpha <= 0 || comet.x < -150 || comet.y > height + 150) {
            comet.active = false;
          } else {
            const tailX = comet.x - (comet.vx / 420) * comet.len;
            const tailY = comet.y - (comet.vy / 420) * comet.len;
            const g = ctx.createLinearGradient(comet.x, comet.y, tailX, tailY);
            g.addColorStop(0, `rgba(224, 242, 254, ${comet.alpha})`);
            g.addColorStop(1, 'rgba(99, 102, 241, 0)');
            ctx.strokeStyle = g;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(comet.x, comet.y);
            ctx.lineTo(tailX, tailY);
            ctx.stroke();
          }
        }
        return;
      }

      if (theme === 'sakura') {
        const twilight = ctx.createRadialGradient(
          width * 0.22,
          height * 0.14,
          0,
          width * 0.22,
          height * 0.14,
          width * 0.48
        );
        twilight.addColorStop(0, 'rgba(244, 114, 182, 0.20)');
        twilight.addColorStop(1, 'transparent');
        ctx.fillStyle = twilight;
        ctx.fillRect(0, 0, width, height);

        const dusk = ctx.createRadialGradient(
          width * 0.85,
          height * 0.82,
          0,
          width * 0.85,
          height * 0.82,
          width * 0.4
        );
        dusk.addColorStop(0, 'rgba(192, 132, 252, 0.14)');
        dusk.addColorStop(1, 'transparent');
        ctx.fillStyle = dusk;
        ctx.fillRect(0, 0, width, height);

        for (const p of petals) {
          p.y += p.vy * dt;
          p.x += (p.vx + Math.sin(elapsedSec * 1.1 + p.swayPhase) * 20) * dt;
          p.rot += p.vRot * dt;
          p.flipPhase += p.flipSpeed * dt;
          if (p.y > height + 22 || p.x < -22) {
            p.y = -18 - Math.random() * 40;
            p.x = Math.random() * (width + 140);
          }
          const scaleX = 0.55 + 0.45 * Math.abs(Math.cos(p.flipPhase));
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(scaleX, 1);
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.tint;
          drawSakuraPetal(ctx, p.size);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }
    };

    const tick = (now: number) => {
      if (document.hidden) {
        lastTs = now;
        rafId = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      drawFrame(dt);
      rafId = requestAnimationFrame(tick);
    };

    drawFrame(0.016);
    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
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
