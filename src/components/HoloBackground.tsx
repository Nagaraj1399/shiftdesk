import React, { useEffect, useRef } from "react";

interface Star {
  x: number;
  y: number;
  z: number;
  size: number;
  vx: number;
  vy: number;
  alpha: number;
  tint: string;
}

export const HoloBackground: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const tints = ["#EAF2FF", "#00E5FF", "#7C4DFF", "#FF2BD6"];
    const starCount = width < 640 ? 75 : 130;
    const stars: Star[] = Array.from({ length: starCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      z: 0.35 + Math.random() * 0.9,
      size: 0.6 + Math.random() * 1.35,
      vx: (Math.random() - 0.5) * 0.14,
      vy: -0.05 - Math.random() * 0.16,
      alpha: 0.25 + Math.random() * 0.55,
      tint: i % 9 === 0 ? tints[1] : i % 13 === 0 ? tints[2] : i % 23 === 0 ? tints[3] : tints[0],
    }));

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawStaticOrFrame = (animate: boolean) => {
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        if (animate) {
          s.x += s.vx * s.z;
          s.y += s.vy * s.z;
          if (s.y < -4) {
            s.y = height + 4;
            s.x = Math.random() * width;
          }
          if (s.x < -4) s.x = width + 4;
          if (s.x > width + 4) s.x = -4;
        }
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    resize();
    drawStaticOrFrame(false);

    let rafId = 0;
    const tick = () => {
      if (!document.hidden && !reducedMotion) {
        drawStaticOrFrame(true);
      }
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(tick);
    }

    const handleMotionChange = () => {
      reducedMotion = motionQuery.matches;
      window.cancelAnimationFrame(rafId);
      if (reducedMotion) {
        drawStaticOrFrame(false);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const handleVisibility = () => {
      if (!document.hidden && !reducedMotion) {
        drawStaticOrFrame(false);
      }
    };

    window.addEventListener("resize", resize);
    motionQuery.addEventListener("change", handleMotionChange);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      motionQuery.removeEventListener("change", handleMotionChange);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      style={{ backgroundColor: "var(--bg)" }}
    >
      {/* Slowly drifting starfield */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

      {/* Soft Volumetric Fog reacting dynamically to --accent */}
      <div
        className="absolute -top-36 left-1/4 w-[620px] h-[620px] rounded-full opacity-[0.20] transition-colors duration-500"
        style={{
          background:
            "radial-gradient(circle, rgba(var(--accent-rgb), 0.72) 0%, rgba(var(--accent-rgb), 0) 70%)",
          filter: "blur(90px)",
        }}
      />
      <div
        className="absolute top-[18%] -right-24 w-[540px] h-[540px] rounded-full opacity-[0.17]"
        style={{
          background: "radial-gradient(circle, rgba(124, 77, 255, 0.7) 0%, rgba(124, 77, 255, 0) 72%)",
          filter: "blur(96px)",
        }}
      />
      <div
        className="absolute bottom-[-8%] left-[10%] w-[520px] h-[420px] rounded-full opacity-[0.13]"
        style={{
          background: "radial-gradient(circle, rgba(255, 43, 214, 0.65) 0%, rgba(255, 43, 214, 0) 72%)",
          filter: "blur(96px)",
        }}
      />

      {/* Horizon Glow Strip */}
      <div
        className="absolute inset-x-0 bottom-[48vh] h-px opacity-30 transition-colors duration-500"
        style={{
          background:
            "linear-gradient(90deg, transparent 0%, rgba(var(--accent-rgb), 0.6) 50%, transparent 100%)",
          boxShadow: "0 0 28px rgba(var(--accent-rgb), 0.45)",
        }}
      />

      {/* Perspective Neon Grid Floor */}
      <div className="holo-grid-stage">
        <div className="holo-grid-plane">
          <div className="holo-grid-lines" />
        </div>
      </div>
    </div>
  );
};
