import React from "react";
import { motion, useReducedMotion } from "motion/react";

interface SentimentGaugeProps {
  score: number; // -1 to +1
  threshold?: number; // default -0.50
}

export const SentimentGauge: React.FC<SentimentGaugeProps> = ({
  score,
  threshold = -0.5,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const clamped = Math.max(-1, Math.min(1, score));

  // Map [-1, +1] -> [-90deg, +90deg] where 0 is straight up (0deg)
  const needleAngleDeg = clamped * 90;

  // Threshold marker point along semicircle (center 110, 108, radius 76)
  const cx = 110;
  const cy = 108;
  const r = 76;
  const gateRad = (1 - (threshold + 1) / 2) * Math.PI;
  const gateX1 = cx + Math.cos(gateRad) * (r - 10);
  const gateY1 = cy - Math.sin(gateRad) * (r - 10);
  const gateX2 = cx + Math.cos(gateRad) * (r + 10);
  const gateY2 = cy - Math.sin(gateRad) * (r + 10);

  const isEscalatedScore = clamped <= threshold;
  const scoreColor = isEscalatedScore
    ? "var(--coral)"
    : clamped < 0
      ? "var(--amber)"
      : "var(--lime)";

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 220 136"
        className="w-full max-w-[250px] overflow-visible"
        role="img"
        aria-label={`Sentiment score ${clamped.toFixed(2)} with escalation gate at ${threshold.toFixed(2)}`}
      >
        <defs>
          <linearGradient id="holo-sentiment-arc" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FF5C7A" />
            <stop offset="48%" stopColor="#7C4DFF" />
            <stop offset="100%" stopColor="#3DFFB5" />
          </linearGradient>
          <filter id="holo-arc-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Outer calibration ticks */}
        {[-1, -0.5, 0, 0.5, 1].map((val) => {
          const rad = (1 - (val + 1) / 2) * Math.PI;
          const x1 = cx + Math.cos(rad) * (r - 4);
          const y1 = cy - Math.sin(rad) * (r - 4);
          const x2 = cx + Math.cos(rad) * (r + 4);
          const y2 = cy - Math.sin(rad) * (r + 4);
          return (
            <line
              key={val}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="rgba(120, 200, 255, 0.28)"
              strokeWidth="1.2"
            />
          );
        })}

        {/* Recessed hologram track */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="rgba(120, 200, 255, 0.12)"
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Neon Coral -> Violet -> Lime Arc */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="url(#holo-sentiment-arc)"
          strokeWidth="7.5"
          strokeLinecap="round"
          filter="url(#holo-arc-glow)"
        />

        {/* Marked escalation gate at -0.50 */}
        <line
          x1={gateX1}
          y1={gateY1}
          x2={gateX2}
          y2={gateY2}
          stroke="#FF5C7A"
          strokeWidth="2.5"
          strokeLinecap="round"
          style={{ filter: "drop-shadow(0 0 6px #FF5C7A)" }}
        />
        <text
          x={gateX2 - 7}
          y={gateY2 - 6}
          textAnchor="end"
          className="font-mono text-[10px] font-medium"
          fill="#FF5C7A"
        >
          GATE {threshold.toFixed(2)}
        </text>

        {/* Springy Holographic Needle */}
        <motion.g
          style={{ originX: `${cx}px`, originY: `${cy}px` }}
          animate={{ rotate: needleAngleDeg }}
          transition={
            prefersReducedMotion
              ? { duration: 0.01 }
              : { type: "spring", stiffness: 190, damping: 18, mass: 0.8 }
          }
        >
          <line
            x1={cx}
            y1={cy}
            x2={cx}
            y2={cy - r + 8}
            stroke="#EAF2FF"
            strokeWidth="2.5"
            strokeLinecap="round"
            style={{ filter: "drop-shadow(0 0 6px rgba(234,242,255,0.65))" }}
          />
          <circle
            cx={cx}
            cy={cy}
            r="6.5"
            fill="#05060F"
            stroke="var(--accent)"
            strokeWidth="2"
          />
          <circle
            cx={cx}
            cy={cy}
            r="2.6"
            fill={isEscalatedScore ? "#FF5C7A" : "#00E5FF"}
          />
        </motion.g>

        {/* Scale Labels */}
        <text
          x={cx - r}
          y={cy + 20}
          textAnchor="middle"
          className="font-mono text-[10px]"
          fill="#8FA3C7"
        >
          -1.00
        </text>
        <text
          x={cx}
          y={cy + 22}
          textAnchor="middle"
          className="font-mono text-[14px] font-semibold"
          fill={scoreColor}
          style={{ filter: `drop-shadow(0 0 8px ${scoreColor})` }}
        >
          {clamped.toFixed(2)}
        </text>
        <text
          x={cx + r}
          y={cy + 20}
          textAnchor="middle"
          className="font-mono text-[10px]"
          fill="#8FA3C7"
        >
          +1.00
        </text>
      </svg>
    </div>
  );
};
