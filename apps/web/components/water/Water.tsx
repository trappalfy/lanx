'use client';

import { useEffect, useRef } from 'react';
import styles from './water.module.css';

interface Props {
  /** Quiet mode for the app: no pointer, no particles, low frame rate. */
  quiet?: boolean;
  light?: [number, number];
  gain?: number;
  className?: string;
}

/**
 * WebGL water. Paused off screen and in background tabs, replaced by a still frame
 * when the user prefers reduced motion or WebGL is missing.
 */
export function Water({ quiet = false, light = [0.64, 0.86], gain = 1, className }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [lx, ly] = light;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let dispose = () => {};
    let cancelled = false;

    const start = async () => {
      const { Renderer, Program, Mesh, Triangle } = await import('ogl');
      const { VERT, FRAG } = await import('./shader');
      if (cancelled) return;

      const coarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
      const maxDpr = quiet ? 0.6 : coarse ? 1 : 1.25;
      let scale = Math.min(window.devicePixelRatio || 1, maxDpr);

      let renderer: InstanceType<typeof Renderer>;
      try {
        renderer = new Renderer({ dpr: scale, alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
      } catch {
        return;
      }
      const gl = renderer.gl;
      if (!gl) return;
      const canvas = gl.canvas as HTMLCanvasElement;
      canvas.setAttribute('aria-hidden', 'true');
      el.appendChild(canvas);

      const ripples = [0, 1, 2, 3].map(() => [0.5, 0.5, 99, 0]);
      const uniforms = {
        uRes: { value: [1, 1] },
        uTime: { value: 0 },
        uLight: { value: [coarse && !quiet ? 0.9 : lx, ly] },
        uPointer: { value: [0.5, 0.5, 0] },
        uRipple: { value: ripples },
        uParticles: { value: quiet || coarse ? 0 : 1 },
        uGain: { value: coarse && !quiet ? gain * 0.66 : gain },
      };
      const program = new Program(gl, { vertex: VERT, fragment: FRAG, uniforms, depthTest: false, depthWrite: false });
      const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });

      const resize = () => {
        renderer.dpr = scale;
        renderer.setSize(el.clientWidth, el.clientHeight);
        uniforms.uRes.value = [gl.canvas.width, gl.canvas.height];
        // A new size empties the canvas. Drawing again at once keeps that empty frame,
        // which shows as a black flash, off the screen.
        renderer.render({ scene: mesh });
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();

      // Pointer with inertia.
      const target = { x: 0.5, y: 0.5, on: 0 };
      let lastRip = 0;
      let lastX = 0.5;
      let lastY = 0.5;
      let ripIdx = 0;
      const move = (cx: number, cy: number) => {
        const r = el.getBoundingClientRect();
        const x = (cx - r.left) / r.width;
        const y = 1 - (cy - r.top) / r.height;
        if (x < -0.05 || x > 1.05 || y < -0.05 || y > 1.05) {
          target.on = 0;
          return;
        }
        target.x = x;
        target.y = y;
        target.on = 1;
        const now = performance.now();
        const dist = Math.hypot((x - lastX) * (r.width / r.height), y - lastY);
        if (now - lastRip > 320 && dist > 0.05) {
          const slot = ripples[ripIdx % 4] as number[];
          slot[0] = x;
          slot[1] = y;
          slot[2] = 0;
          slot[3] = Math.min(1, 0.35 + dist * 1.6);
          ripIdx++;
          lastRip = now;
          lastX = x;
          lastY = y;
        }
      };
      const onMove = (e: PointerEvent) => move(e.clientX, e.clientY);
      const onLeave = () => {
        target.on = 0;
      };
      const onTilt = (e: DeviceOrientationEvent) => {
        if (e.gamma === null || e.beta === null) return;
        target.x = 0.5 + Math.max(-0.4, Math.min(0.4, e.gamma / 70));
        target.y = 0.6 - Math.max(-0.3, Math.min(0.3, (e.beta - 40) / 110));
        target.on = 0.8;
      };
      if (!quiet) {
        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerdown', onMove, { passive: true });
        document.addEventListener('pointerleave', onLeave);
        if (coarse) window.addEventListener('deviceorientation', onTilt, { passive: true });
      }

      let raf = 0;
      let visible = true;
      let time = 12 + Math.random() * 40;
      let prev = performance.now();
      let slow = 0;
      let frames = 0;
      const minDt = quiet ? 1000 / 15 : coarse ? 1000 / 40 : 0;

      const frame = (now: number) => {
        raf = requestAnimationFrame(frame);
        const dt = now - prev;
        if (dt < minDt - 2) return;
        prev = now;
        const s = Math.min(dt, 100) / 1000;
        time += s * (quiet ? 0.45 : 1);
        uniforms.uTime.value = time;
        const pt = uniforms.uPointer.value as number[];
        const k = 1 - Math.exp(-s * 4.2);
        pt[0] = (pt[0] as number) + (target.x - (pt[0] as number)) * k;
        pt[1] = (pt[1] as number) + (target.y - (pt[1] as number)) * k;
        pt[2] = (pt[2] as number) + (target.on - (pt[2] as number)) * (1 - Math.exp(-s * 2.4));
        for (const r of ripples) r[2] = (r[2] as number) + s;
        renderer.render({ scene: mesh });
        if (frames++ === 1) el.dataset.ready = 'true';
        // Drop resolution on machines that cannot keep up.
        if (!quiet && frames > 20) {
          slow = dt > 26 + minDt ? slow + 1 : Math.max(0, slow - 0.5);
          if (slow > 24 && scale > 0.55) {
            scale = Math.max(0.55, scale * 0.78);
            slow = 0;
            resize();
          }
        }
      };
      const play = () => {
        if (raf || !visible || document.hidden) return;
        prev = performance.now();
        raf = requestAnimationFrame(frame);
      };
      const pause = () => {
        cancelAnimationFrame(raf);
        raf = 0;
      };
      const io = new IntersectionObserver(([e]) => {
        visible = e?.isIntersecting ?? false;
        if (visible) play();
        else pause();
      });
      io.observe(el);
      const onVis = () => (document.hidden ? pause() : play());
      document.addEventListener('visibilitychange', onVis);
      play();

      dispose = () => {
        pause();
        io.disconnect();
        ro.disconnect();
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerdown', onMove);
        document.removeEventListener('pointerleave', onLeave);
        window.removeEventListener('deviceorientation', onTilt);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        canvas.remove();
      };
    };

    // The headline paints first; the canvas starts when the main thread is free.
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(() => void start(), { timeout: 1200 })
      : window.setTimeout(() => void start(), 200);
    return () => {
      cancelled = true;
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle as number);
      else clearTimeout(idle as number);
      dispose();
    };
  }, [quiet, lx, ly, gain]);

  return <div ref={host} className={[styles.host, quiet ? styles.quiet : styles.hero, className].filter(Boolean).join(' ')} aria-hidden="true" />;
}
