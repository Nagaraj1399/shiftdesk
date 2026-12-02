import React from "react";
import { SpatialPanel } from "./SpatialPanel";

interface ArchitectureViewProps {
  liveModel?: string;
}

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({
  liveModel = "gemini-3.8-live",
}) => {
  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--cyan)" }}>
          Spatial Topology
        </div>
        <h1 className="text-xl font-semibold mt-1" style={{ color: "var(--text)" }}>
          ShiftDesk AI Two-Agent Architecture
        </h1>
        <p className="text-sm mt-1 max-w-3xl" style={{ color: "var(--muted)" }}>
          Real-time frontline voice operations built around a deterministic sentiment gate and a zero-repeat Agent2Agent (A2A) hand-off between{" "}
          <span style={{ color: "var(--cyan)" }}>FrontAgent</span> and{" "}
          <span style={{ color: "var(--coral)" }}>EscalationAgent</span> over{" "}
          <code className="font-mono text-xs">{liveModel}</code>. All languages supported by Gemini Live, with 11 Indian languages fully supported.
        </p>
      </div>

      {/* Holographic Glowing SVG Pipeline Diagram */}
      <section className="holo-glass holo-scanlines p-5 sm:p-6 space-y-4">
        <h2 className="font-hud text-[11px] font-semibold" style={{ color: "var(--accent)" }}>
          End-to-End Voice &amp; Grounding Flow
        </h2>

        <div className="overflow-x-auto">
          <svg
            viewBox="0 0 1080 280"
            className="w-full min-w-[760px] h-auto"
            role="img"
            aria-label="ShiftDesk AI Architecture Diagram: Browser Mic to WebSocket to Orchestrator to FrontAgent and EscalationAgent on Gemini Live to SQLite Tools on Cloud Run"
          >
            <defs>
              <linearGradient id="holo-arch-brand" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#00E5FF" />
                <stop offset="50%" stopColor="#7C4DFF" />
                <stop offset="100%" stopColor="#FF2BD6" />
              </linearGradient>
              <filter id="holo-node-glow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <marker
                id="holo-arrow-cyan"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#00E5FF" />
              </marker>
              <marker
                id="holo-arrow-coral"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#FF5C7A" />
              </marker>
              <marker
                id="holo-arrow-lime"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#3DFFB5" />
              </marker>
            </defs>

            {/* Cloud Run Outer Boundary */}
            <rect
              x="210"
              y="18"
              width="852"
              height="244"
              rx="18"
              fill="rgba(12, 16, 36, 0.35)"
              stroke="rgba(120, 200, 255, 0.22)"
              strokeDasharray="6 6"
            />
            <text
              x="1042"
              y="40"
              textAnchor="end"
              fill="#8FA3C7"
              className="font-mono text-[11px]"
            >
              Cloud Run · Express + WS (:PORT)
            </text>

            {/* 1. Browser Mic */}
            <g transform="translate(18, 86)">
              <rect
                width="156"
                height="108"
                rx="14"
                fill="rgba(12, 16, 36, 0.85)"
                stroke="#00E5FF"
                strokeOpacity="0.65"
                filter="url(#holo-node-glow)"
              />
              <text x="14" y="26" fill="#00E5FF" className="font-mono text-[11px]">
                01 · BROWSER
              </text>
              <text x="14" y="48" fill="#EAF2FF" className="text-[14px] font-semibold">
                Browser Mic
              </text>
              <text x="14" y="68" fill="#8FA3C7" className="text-[11px]">
                AudioWorklet 16 kHz
              </text>
              <text x="14" y="86" fill="#8FA3C7" className="text-[11px]">
                24 kHz barge-in queue
              </text>
            </g>

            {/* Animated Dashed Arrow 1 -> 2 */}
            <line
              x1="174"
              y1="140"
              x2="232"
              y2="140"
              stroke="#00E5FF"
              strokeWidth="1.8"
              strokeDasharray="6 4"
              className="animate-holo-dash"
              markerEnd="url(#holo-arrow-cyan)"
            />

            {/* 2. WebSocket Bridge */}
            <g transform="translate(234, 86)">
              <rect
                width="148"
                height="108"
                rx="14"
                fill="rgba(12, 16, 36, 0.85)"
                stroke="rgba(120, 200, 255, 0.35)"
              />
              <text x="14" y="26" fill="#8FA3C7" className="font-mono text-[11px]">
                02 · STREAM
              </text>
              <text x="14" y="48" fill="#EAF2FF" className="text-[14px] font-semibold">
                WebSocket
              </text>
              <text x="14" y="68" fill="#8FA3C7" className="text-[11px]">
                /ws/voice/:sessionId
              </text>
              <text x="14" y="86" fill="#8FA3C7" className="text-[11px]">
                Handoff buffer + latency
              </text>
            </g>

            {/* Animated Dashed Arrow 2 -> 3 */}
            <line
              x1="382"
              y1="140"
              x2="424"
              y2="140"
              stroke="#00E5FF"
              strokeWidth="1.8"
              strokeDasharray="6 4"
              className="animate-holo-dash"
              markerEnd="url(#holo-arrow-cyan)"
            />

            {/* 3. Orchestrator */}
            <g transform="translate(426, 78)">
              <rect
                width="174"
                height="124"
                rx="14"
                fill="rgba(12, 16, 36, 0.9)"
                stroke="url(#holo-arch-brand)"
                strokeWidth="1.75"
                filter="url(#holo-node-glow)"
              />
              <text x="14" y="26" fill="#7C4DFF" className="font-mono text-[11px]">
                03 · GATE
              </text>
              <text x="14" y="48" fill="#EAF2FF" className="text-[14px] font-semibold">
                Orchestrator
              </text>
              <text x="14" y="69" fill="#8FA3C7" className="text-[11px]">
                Sentiment gate ≤ -0.50
              </text>
              <text x="14" y="87" fill="#8FA3C7" className="text-[11px]">
                Shared Conversation
              </text>
              <text x="14" y="103" fill="#8FA3C7" className="text-[11px]">
                Context by reference
              </text>
            </g>

            {/* Animated Dashed Arrows 3 -> 4a (Cyan) & 4b (Coral) */}
            <path
              d="M 600 118 C 625 118, 625 78, 646 78"
              fill="none"
              stroke="#00E5FF"
              strokeWidth="1.85"
              strokeDasharray="6 4"
              className="animate-holo-dash"
              markerEnd="url(#holo-arrow-cyan)"
            />
            <path
              d="M 600 164 C 625 164, 625 202, 646 202"
              fill="none"
              stroke="#FF5C7A"
              strokeWidth="1.85"
              strokeDasharray="6 4"
              className="animate-holo-dash"
              markerEnd="url(#holo-arrow-coral)"
            />

            {/* 4a. FrontAgent */}
            <g transform="translate(648, 36)">
              <rect
                width="202"
                height="86"
                rx="14"
                fill="rgba(12, 16, 36, 0.9)"
                stroke="#00E5FF"
                strokeOpacity="0.72"
                filter="url(#holo-node-glow)"
              />
              <text x="14" y="24" fill="#00E5FF" className="font-mono text-[11px]">
                FrontAgent · Zephyr
              </text>
              <text x="14" y="45" fill="#EAF2FF" className="text-[13px] font-semibold">
                Gemini Live ({liveModel})
              </text>
              <text x="14" y="65" fill="#8FA3C7" className="text-[11px]">
                Routine lookups + tickets
              </text>
            </g>

            {/* 4b. EscalationAgent */}
            <g transform="translate(648, 158)">
              <rect
                width="202"
                height="86"
                rx="14"
                fill="rgba(12, 16, 36, 0.9)"
                stroke="#FF5C7A"
                strokeOpacity="0.78"
                filter="url(#holo-node-glow)"
              />
              <text x="14" y="24" fill="#FF5C7A" className="font-mono text-[11px]">
                EscalationAgent · Charon
              </text>
              <text x="14" y="45" fill="#EAF2FF" className="text-[13px] font-semibold">
                Gemini Live ({liveModel})
              </text>
              <text x="14" y="65" fill="#8FA3C7" className="text-[11px]">
                Full context · zero repeat
              </text>
            </g>

            {/* Animated Dashed Arrows 4a/4b -> 5 SQLite */}
            <path
              d="M 850 78 C 874 78, 874 126, 892 126"
              fill="none"
              stroke="#3DFFB5"
              strokeWidth="1.8"
              strokeDasharray="6 4"
              className="animate-holo-dash"
              markerEnd="url(#holo-arrow-lime)"
            />
            <path
              d="M 850 202 C 874 202, 874 154, 892 154"
              fill="none"
              stroke="#3DFFB5"
              strokeWidth="1.8"
              strokeDasharray="6 4"
              className="animate-holo-dash"
              markerEnd="url(#holo-arrow-lime)"
            />

            {/* 5. SQLite Tools */}
            <g transform="translate(894, 86)">
              <rect
                width="150"
                height="108"
                rx="14"
                fill="rgba(12, 16, 36, 0.9)"
                stroke="#3DFFB5"
                strokeOpacity="0.65"
                filter="url(#holo-node-glow)"
              />
              <text x="14" y="26" fill="#3DFFB5" className="font-mono text-[11px]">
                05 · GROUNDING
              </text>
              <text x="14" y="48" fill="#EAF2FF" className="text-[14px] font-semibold">
                SQLite Tools
              </text>
              <text x="14" y="68" fill="#8FA3C7" className="text-[11px]">
                bookings · inventory
              </text>
              <text x="14" y="86" fill="#8FA3C7" className="text-[11px]">
                tickets (WAL seeded)
              </text>
            </g>
          </svg>
        </div>
      </section>

      {/* Architectural Guarantees */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <SpatialPanel className="p-5 space-y-2">
          <h3 className="font-hud text-[11px] font-semibold" style={{ color: "var(--cyan)" }}>
            Zero-Repeat Specialist Hand-Off
          </h3>
          <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
            When caller sentiment crosses -0.50 or repeat-contact frustration is detected, the Orchestrator marks FrontAgent&apos;s Live session retired, buffers incoming audio frames, and connects EscalationAgent with the full ConversationContext intact.
          </p>
        </SpatialPanel>

        <SpatialPanel className="p-5 space-y-2">
          <h3 className="font-hud text-[11px] font-semibold" style={{ color: "var(--coral)" }}>
            Deterministic Gating &amp; SQLite Grounding
          </h3>
          <p className="text-xs leading-relaxed" style={{ color: "var(--muted)" }}>
            Sentiment scoring runs deterministically outside the model so escalation gates are reproducible and inspectable. Every booking ID, SKU stock quantity, and support ticket is resolved via parameterized SQLite queries.
          </p>
        </SpatialPanel>
      </section>
    </div>
  );
};
