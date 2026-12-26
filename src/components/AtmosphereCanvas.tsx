import React, { useEffect, useRef } from 'react';
import { Settings } from '../types';

interface AtmosphereCanvasProps {
  weatherCode: number;
  isNight: boolean;
  settings: Settings;
  sunriseISO?: string;
  sunsetISO?: string;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

const hexToRgb = (hex: string): RGB => {
  const res = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return res
    ? {
        r: parseInt(res[1], 16),
        g: parseInt(res[2], 16),
        b: parseInt(res[3], 16),
      }
    : { r: 0, g: 0, b: 0 };
};

const getTargetGradientColors = (
  weatherCode: number,
  isNight: boolean,
  sunriseISO?: string,
  sunsetISO?: string
): RGB[] => {
  let hexes: string[];

  let specialAtmosphere: 'none' | 'morning' | 'evening' = 'none';
  if ((weatherCode === 0 || weatherCode === 1) && sunriseISO && sunsetISO) {
    try {
      const nowMs = Date.now();
      const riseTime = new Date(sunriseISO).getTime();
      const setTime = new Date(sunsetISO).getTime();

      if (nowMs >= riseTime && nowMs <= riseTime + 1.5 * 60 * 60 * 1000) {
        specialAtmosphere = 'morning';
      } else if (nowMs >= setTime - 1.5 * 60 * 60 * 1000 && nowMs <= setTime) {
        specialAtmosphere = 'evening';
      }
    } catch {
      // ignore invalid dates
    }
  }

  if (specialAtmosphere === 'morning') {
    hexes = ['#ff8c00', '#ff5200', '#b22222', '#5c0606', '#000000'];
  } else if (specialAtmosphere === 'evening') {
    hexes = ['#e52d27', '#b31217', '#7a0055', '#3f005c', '#000000'];
  } else if (isNight) {
    if (weatherCode === 0 || weatherCode === 1) {
      hexes = ['#0a1122', '#070c18', '#040810', '#020408', '#000000'];
    } else if (weatherCode === 2 || weatherCode === 3) {
      hexes = ['#10141b', '#0c0f14', '#080a0e', '#040507', '#000000'];
    } else if ((weatherCode >= 51 && weatherCode <= 67) || (weatherCode >= 80 && weatherCode <= 82)) {
      hexes = ['#0f1726', '#0b111c', '#070b13', '#030509', '#000000'];
    } else if ((weatherCode >= 71 && weatherCode <= 77) || weatherCode === 85 || weatherCode === 86) {
      hexes = ['#192841', '#131e31', '#0d1421', '#060a10', '#000000'];
    } else if (weatherCode >= 95 && weatherCode <= 99) {
      hexes = ['#140f1e', '#0f0b17', '#0a0710', '#050308', '#000000'];
    } else {
      hexes = ['#080b13', '#05070d', '#030409', '#010204', '#000000'];
    }
  } else {
    if (weatherCode === 0 || weatherCode === 1) {
      hexes = ['#142456', '#0f1c44', '#0b1433', '#060b1e', '#000000'];
    } else if (weatherCode === 2 || weatherCode === 3) {
      hexes = ['#20293c', '#171e2c', '#10151f', '#080a10', '#000000'];
    } else if ((weatherCode >= 51 && weatherCode <= 67) || (weatherCode >= 80 && weatherCode <= 82)) {
      hexes = ['#1c273e', '#141c2c', '#0e1320', '#070a11', '#000000'];
    } else if ((weatherCode >= 71 && weatherCode <= 77) || weatherCode === 85 || weatherCode === 86) {
      hexes = ['#223c6c', '#182b4f', '#111e38', '#09101f', '#000000'];
    } else if (weatherCode >= 95 && weatherCode <= 99) {
      hexes = ['#1a2032', '#121825', '#0c101a', '#06080d', '#000000'];
    } else {
      hexes = ['#0e1830', '#0a1122', '#070c18', '#03060c', '#000000'];
    }
  }
  return hexes.map(hexToRgb);
};

export default React.memo(function AtmosphereCanvas({
  weatherCode,
  isNight,
  settings,
  sunriseISO,
  sunsetISO,
}: AtmosphereCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameId = useRef<number | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const currentColors = useRef<RGB[]>([]);
  const targetColors = useRef<RGB[]>([]);

  const isOff = settings.backgroundGlow === 'off';
  const isStatic = settings.backgroundGlow === 'static';

  useEffect(() => {
    if (isOff) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const tG = getTargetGradientColors(weatherCode, isNight, sunriseISO, sunsetISO);
    targetColors.current = tG;

    const reducedMotion =
      isStatic ||
      document.body.classList.contains('reduced-animations') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (currentColors.current.length === 0 || reducedMotion) {
      currentColors.current = tG.map((c) => ({ ...c }));
    }

    const drawGradient = () => {
      const { w, h } = sizeRef.current;
      if (w === 0 || h === 0) return;

      const grad = ctx.createRadialGradient(w / 2, 220, 0, w / 2, 220, 550);
      currentColors.current.forEach((color, idx) => {
        grad.addColorStop(
          idx * 0.25,
          `rgb(${Math.round(color.r)},${Math.round(color.g)},${Math.round(color.b)})`
        );
      });
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    };

    const handleResize = () => {
      const rect = canvas.getBoundingClientRect();
      // Cap canvas resolution to 1x DPR for smooth radial gradients (9x lower GPU fillrate on flagship displays)
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (sizeRef.current.w !== w || sizeRef.current.h !== h) {
        sizeRef.current = { w, h };
        canvas.width = w;
        canvas.height = h;
      }
      drawGradient();
    };

    handleResize();
    window.addEventListener('resize', handleResize, { passive: true });

    const tick = () => {
      let needLerp = false;
      const step = 0.08;

      for (let i = 0; i < targetColors.current.length; i++) {
        const cur = currentColors.current[i];
        const tar = targetColors.current[i];
        if (!cur || !tar) continue;

        const rd = tar.r - cur.r;
        const gd = tar.g - cur.g;
        const bd = tar.b - cur.b;

        if (Math.abs(rd) > 0.5 || Math.abs(gd) > 0.5 || Math.abs(bd) > 0.5) {
          cur.r += rd * step;
          cur.g += gd * step;
          cur.b += bd * step;
          needLerp = true;
        } else {
          cur.r = tar.r;
          cur.g = tar.g;
          cur.b = tar.b;
        }
      }

      drawGradient();

      // Stop rAF loop completely once gradient transition converges (zero idle CPU/GPU usage)
      if (needLerp) {
        animationFrameId.current = requestAnimationFrame(tick);
      } else {
        animationFrameId.current = null;
      }
    };

    if (!reducedMotion) {
      animationFrameId.current = requestAnimationFrame(tick);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      if (animationFrameId.current !== null) {
        cancelAnimationFrame(animationFrameId.current);
        animationFrameId.current = null;
      }
    };
  }, [weatherCode, isNight, isOff, isStatic, sunriseISO, sunsetISO]);

  if (isOff) return null;

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full pointer-events-none select-none z-0"
    />
  );
});
