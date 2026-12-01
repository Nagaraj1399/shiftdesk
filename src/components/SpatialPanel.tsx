import React, { useEffect, useRef, useState } from "react";

interface SpatialPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  maxTiltDeg?: number;
  scanlines?: boolean;
}

export const SpatialPanel: React.FC<SpatialPanelProps> = ({
  children,
  className = "",
  style,
  maxTiltDeg = 7.5,
  scanlines = true,
  ...rest
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [tiltEnabled, setTiltEnabled] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number; active: boolean }>({
    rx: 0,
    ry: 0,
    active: false,
  });

  useEffect(() => {
    const hoverQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    const update = () => {
      setTiltEnabled(hoverQuery.matches && !motionQuery.matches);
    };
    update();

    hoverQuery.addEventListener("change", update);
    motionQuery.addEventListener("change", update);
    return () => {
      hoverQuery.removeEventListener("change", update);
      motionQuery.removeEventListener("change", update);
    };
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!tiltEnabled || !panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = (e.clientX - rect.left) / rect.width - 0.5; // -0.5..0.5
    const ny = (e.clientY - rect.top) / rect.height - 0.5;

    const ry = nx * maxTiltDeg * 2;
    const rx = -ny * maxTiltDeg * 2;
    setTilt({ rx, ry, active: true });
  };

  const handleMouseLeave = () => {
    if (!tiltEnabled) return;
    setTilt({ rx: 0, ry: 0, active: false });
  };

  return (
    <div
      ref={panelRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`holo-glass ${scanlines ? "holo-scanlines" : ""} ${className}`}
      style={{
        transform: tiltEnabled
          ? `perspective(1100px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`
          : undefined,
        transition: tilt.active
          ? "transform 90ms ease-out, border-color 300ms ease"
          : "transform 420ms cubic-bezier(0.22, 1, 0.36, 1), border-color 300ms ease",
        willChange: tiltEnabled && tilt.active ? "transform" : undefined,
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
};
