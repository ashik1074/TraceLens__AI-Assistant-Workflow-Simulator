import { useEffect, useRef } from 'react';

/** Node colours: focus blue, AGW violet, CAS cyan. */
const COLORS = ['96, 165, 250', '167, 139, 250', '34, 211, 238'];
const LINK_DISTANCE = 150;

interface Dot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  c: string;
}

interface Signal {
  a: number;
  b: number;
  t: number;
  speed: number;
}

/**
 * A slowly drifting neural network: nodes, the links between neighbours, and
 * bright signals travelling along those links, like requests moving through
 * services. It pauses while the tab is hidden and draws a single still frame
 * when the viewer prefers reduced motion.
 */
export const NeuralBackground = ({ className }: { className?: string }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let dots: Dot[] = [];
    let signals: Signal[] = [];
    let frame = 0;
    let lastSpawn = 0;
    const pointer = { x: -9999, y: -9999 };

    const seed = () => {
      const count = Math.min(95, Math.max(28, Math.round((width * height) / 15000)));
      dots = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.22,
        vy: (Math.random() - 0.5) * 0.22,
        r: 1 + Math.random() * 1.6,
        c: COLORS[Math.floor(Math.random() * COLORS.length)],
      }));
      signals = [];
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      if (reduced) draw(0);
    };

    const spawnSignal = () => {
      const a = Math.floor(Math.random() * dots.length);
      let best = -1;
      let bestDist = Infinity;
      for (let i = 0; i < dots.length; i += 1) {
        if (i === a) continue;
        const d = Math.hypot(dots[i].x - dots[a].x, dots[i].y - dots[a].y);
        if (d < LINK_DISTANCE && d > 30 && d < bestDist && Math.random() > 0.35) {
          best = i;
          bestDist = d;
        }
      }
      if (best >= 0) signals.push({ a, b: best, t: 0, speed: 0.008 + Math.random() * 0.012 });
    };

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height);

      if (!reduced) {
        for (const d of dots) {
          d.x += d.vx;
          d.y += d.vy;
          if (d.x < -20) d.x = width + 20;
          if (d.x > width + 20) d.x = -20;
          if (d.y < -20) d.y = height + 20;
          if (d.y > height + 20) d.y = -20;
        }
      }

      // Links between neighbours, fading with distance.
      for (let i = 0; i < dots.length; i += 1) {
        for (let j = i + 1; j < dots.length; j += 1) {
          const a = dots[i];
          const b = dots[j];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist > LINK_DISTANCE) continue;
          ctx.strokeStyle = `rgba(${a.c}, ${(1 - dist / LINK_DISTANCE) * 0.16})`;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        // The pointer acts as one more node, so the network reacts to it.
        const p = dots[i];
        const pd = Math.hypot(p.x - pointer.x, p.y - pointer.y);
        if (pd < 180) {
          ctx.strokeStyle = `rgba(${p.c}, ${(1 - pd / 180) * 0.45})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(pointer.x, pointer.y);
          ctx.stroke();
        }
      }

      for (const d of dots) {
        ctx.fillStyle = `rgba(${d.c}, 0.75)`;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (reduced) return;

      // Signals: a glowing pulse travelling along a link.
      if (time - lastSpawn > 220 && signals.length < 14) {
        spawnSignal();
        lastSpawn = time;
      }
      signals = signals.filter((s) => s.t <= 1);
      for (const s of signals) {
        s.t += s.speed;
        const a = dots[s.a];
        const b = dots[s.b];
        if (!a || !b) continue;
        const x = a.x + (b.x - a.x) * s.t;
        const y = a.y + (b.y - a.y) * s.t;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 9);
        glow.addColorStop(0, `rgba(${a.c}, 0.95)`);
        glow.addColorStop(1, `rgba(${a.c}, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = (time: number) => {
      draw(time);
      frame = window.requestAnimationFrame(loop);
    };

    const onVisibility = () => {
      window.cancelAnimationFrame(frame);
      if (!document.hidden && !reduced) frame = window.requestAnimationFrame(loop);
    };
    const onPointer = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
    };
    const onLeave = () => {
      pointer.x = -9999;
      pointer.y = -9999;
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    if (!reduced) frame = window.requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointermove', onPointer);
    document.addEventListener('pointerleave', onLeave);

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className={className} aria-hidden />;
};
