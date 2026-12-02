import React, { Component, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import type { VoiceAudioEngine } from "../lib/audioClient";
import { getLanguageMeta } from "../lib/languages";

export type HoloOrbState =
  | "Ready"
  | "Listening"
  | "Thinking"
  | "Speaking"
  | "Handing off";

interface HoloOrbProps {
  state: HoloOrbState;
  activeAgent: "front" | "escalation";
  audioLevel: number;
  language?: string;
  audioEngineRef?: React.RefObject<VoiceAudioEngine | null>;
  syntheticAmpRef?: React.RefObject<number>;
  didEscalateThisTurn?: boolean;
}

const COLOR_CYAN = new THREE.Color("#00E5FF");
const COLOR_VIOLET = new THREE.Color("#7C4DFF");
const COLOR_CORAL = new THREE.Color("#FF5C7A");
const COLOR_MAGENTA = new THREE.Color("#FF2BD6");

const SIMPLEX_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAmp;
  uniform float uMode;
  uniform float uShockwave;
  uniform float uPixelRatio;

  attribute float aSeed;
  varying float vEnergy;
  varying float vShock;

  // Classic 3D Simplex Noise (Ashima Arts / Stefan Gustavson)
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);

    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);

    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;

    i = mod289(i);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));

    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;

    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);

    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);

    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);

    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));

    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);

    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x;
    p1 *= norm.y;
    p2 *= norm.z;
    p3 *= norm.w;

    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  void main() {
    vec3 dir = normalize(position);
    float speed = (uMode > 1.5 && uMode < 2.5) ? 1.85 : 0.95;
    float n = snoise(dir * 2.25 + vec3(uTime * speed * 0.48, uTime * speed * 0.37, aSeed * 0.2));
    float n2 = snoise(dir * 4.5 - vec3(uTime * 0.72));

    // Mode-specific displacement profile:
    // 0: Ready gentle breath | 1: Listening inward ripple | 2: Thinking swirl | 3: Speaking outward burst
    float breathe = sin(uTime * 1.6 + aSeed * 1.5) * 0.028;
    float inward = -abs(sin(dir.y * 6.0 - uTime * 5.2)) * (0.04 + uAmp * 0.19);
    float outward = (n * 0.55 + 0.45) * (0.05 + uAmp * 0.34);

    float disp = breathe + n * (0.045 + uAmp * 0.14) + n2 * (0.015 + uAmp * 0.05);
    if (uMode > 0.5 && uMode < 1.5) {
      disp += inward;
    } else if (uMode > 2.5) {
      disp += outward;
    }

    // Swirl twist when thinking
    vec3 warpedDir = dir;
    if (uMode > 1.5 && uMode < 2.5) {
      float angle = 0.38 * sin(uTime * 2.4 + dir.y * 3.0);
      float cs = cos(angle);
      float sn = sin(angle);
      warpedDir = vec3(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs);
    }

    // Escalation shockwave ring sweeping bottom-to-top across the sphere
    float shockBand = 0.0;
    if (uShockwave > 0.001 && uShockwave < 0.999) {
      float waveY = mix(-1.25, 1.25, uShockwave);
      float dist = abs(dir.y - waveY);
      shockBand = smoothstep(0.24, 0.0, dist);
      disp += shockBand * 0.28;
    }

    vec3 displaced = warpedDir * (1.0 + disp);
    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    vEnergy = clamp(abs(n) * 0.65 + uAmp * 0.85, 0.0, 1.4);
    vShock = shockBand;

    float baseSize = 2.6 + uAmp * 3.4 + shockBand * 3.2;
    gl_PointSize = baseSize * uPixelRatio * (3.1 / max(1.0, -mvPosition.z));
  }
`;

const SIMPLEX_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uAccentColor;
  varying float vEnergy;
  varying float vShock;

  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;

    float alpha = smoothstep(0.5, 0.06, d);
    vec3 coreTint = mix(uColor, uAccentColor, clamp(vEnergy * 0.32, 0.0, 0.55));
    vec3 finalColor = mix(coreTint, vec3(0.95, 0.98, 1.0), clamp(vShock * 0.7 + (0.2 - d) * 0.9, 0.0, 0.75));
    gl_FragColor = vec4(finalColor * (1.05 + vEnergy * 0.35 + vShock * 0.8), alpha * 0.88);
  }
`;

const FRESNEL_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalDir = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRESNEL_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAmp;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  void main() {
    float fresnel = pow(1.0 - max(0.0, dot(vNormalDir, vViewDir)), 2.8);
    float alpha = fresnel * (0.28 + uAmp * 0.34);
    gl_FragColor = vec4(uColor * 1.3, alpha);
  }
`;

function createCoreSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      2,
      size / 2,
      size / 2,
      size / 2
    );
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.28, "rgba(180, 240, 255, 0.45)");
    grad.addColorStop(0.65, "rgba(124, 77, 255, 0.14)");
    grad.addColorStop(1, "rgba(5, 6, 15, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class PostProcessingBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  public state = { hasError: false };

  public static getDerivedStateFromError() {
    return { hasError: true };
  }

  public render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

interface OrbSceneProps {
  state: HoloOrbState;
  activeAgent: "front" | "escalation";
  audioLevel: number;
  audioEngineRef?: React.RefObject<VoiceAudioEngine | null>;
  syntheticAmpRef?: React.RefObject<number>;
  didEscalateThisTurn: boolean;
  particleCount: number;
  enableBloom: boolean;
}

const OrbScene: React.FC<OrbSceneProps> = ({
  state,
  activeAgent,
  audioLevel,
  audioEngineRef,
  syntheticAmpRef,
  didEscalateThisTurn,
  particleCount,
  enableBloom,
}) => {
  const { camera } = useThree();
  const pointsRef = useRef<THREE.Points | null>(null);
  const ringRef = useRef<THREE.Points | null>(null);
  const spriteRef = useRef<THREE.Sprite | null>(null);

  const shockwaveRef = useRef(0);
  const shockwaveActiveRef = useRef(false);
  const dollyTimerRef = useRef(0);
  const smoothedAmpRef = useRef(0.08);
  const ringOpacityRef = useRef(0);

  useEffect(() => {
    if (state === "Handing off" || didEscalateThisTurn) {
      shockwaveRef.current = 0.002;
      shockwaveActiveRef.current = true;
      dollyTimerRef.current = 0.6;
    }
  }, [state, didEscalateThisTurn]);

  const { geometry, ringGeometry, coreTexture, shaderMaterial, fresnelMaterial, ringMaterial } =
    useMemo(() => {
      // Fibonacci sphere distribution for ~4,000 evenly spaced points
      const positions = new Float32Array(particleCount * 3);
      const seeds = new Float32Array(particleCount);
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));

      for (let i = 0; i < particleCount; i += 1) {
        const y = 1 - (i / (particleCount - 1)) * 2;
        const radius = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * i;
        positions[i * 3] = Math.cos(theta) * radius;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = Math.sin(theta) * radius;
        seeds[i] = (i % 97) / 97;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));

      // Thin orbiting particle ring for Thinking state
      const ringCount = 260;
      const ringPos = new Float32Array(ringCount * 3);
      for (let i = 0; i < ringCount; i += 1) {
        const a = (i / ringCount) * Math.PI * 2;
        const r = 1.38 + (i % 5) * 0.012;
        ringPos[i * 3] = Math.cos(a) * r;
        ringPos[i * 3 + 1] = Math.sin(a * 3) * 0.04;
        ringPos[i * 3 + 2] = Math.sin(a) * r;
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute("position", new THREE.BufferAttribute(ringPos, 3));

      const sMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uAmp: { value: 0.08 },
          uMode: { value: 0 },
          uShockwave: { value: 0 },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
          uColor: { value: COLOR_CYAN.clone() },
          uAccentColor: { value: COLOR_MAGENTA.clone() },
        },
        vertexShader: SIMPLEX_VERTEX_SHADER,
        fragmentShader: SIMPLEX_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      const fMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: COLOR_CYAN.clone() },
          uAmp: { value: 0.08 },
        },
        vertexShader: FRESNEL_VERTEX_SHADER,
        fragmentShader: FRESNEL_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      const rMat = new THREE.PointsMaterial({
        color: COLOR_VIOLET.clone(),
        size: 0.032,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      return {
        geometry: geo,
        ringGeometry: rGeo,
        coreTexture: createCoreSpriteTexture(),
        shaderMaterial: sMat,
        fresnelMaterial: fMat,
        ringMaterial: rMat,
      };
    }, [particleCount]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      ringGeometry.dispose();
      coreTexture.dispose();
      shaderMaterial.dispose();
      fresnelMaterial.dispose();
      ringMaterial.dispose();
    };
  }, [geometry, ringGeometry, coreTexture, shaderMaterial, fresnelMaterial, ringMaterial]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    shaderMaterial.uniforms.uTime.value += dt;

    // Determine target color
    const targetColor =
      state === "Handing off" || activeAgent === "escalation"
        ? COLOR_CORAL
        : state === "Thinking"
          ? COLOR_VIOLET
          : COLOR_CYAN;

    shaderMaterial.uniforms.uColor.value.lerp(targetColor, Math.min(1, dt * 5.2));
    fresnelMaterial.uniforms.uColor.value.copy(shaderMaterial.uniforms.uColor.value);

    // Sample live audio analysers or synthetic text-speech envelope
    const engine = audioEngineRef?.current;
    const inputLv = engine ? engine.getInputLevel() : 0;
    const outputLv = engine ? engine.getOutputLevel() : 0;
    const synthLv = syntheticAmpRef?.current ?? 0;

    let targetAmp = 0.07;
    let modeVal = 0;

    if (state === "Handing off") {
      targetAmp = 0.72;
      modeVal = 3;
    } else if (state === "Thinking") {
      targetAmp = 0.36;
      modeVal = 2;
    } else if (state === "Speaking") {
      targetAmp = Math.max(0.24, outputLv, synthLv, audioLevel);
      modeVal = 3;
    } else if (state === "Listening") {
      targetAmp = Math.max(0.12, inputLv, audioLevel);
      modeVal = 1;
    } else {
      targetAmp = 0.06 + Math.sin(shaderMaterial.uniforms.uTime.value * 1.4) * 0.025;
      modeVal = 0;
    }

    smoothedAmpRef.current += (targetAmp - smoothedAmpRef.current) * Math.min(1, dt * 12);
    shaderMaterial.uniforms.uAmp.value = smoothedAmpRef.current;
    shaderMaterial.uniforms.uMode.value = modeVal;
    fresnelMaterial.uniforms.uAmp.value = smoothedAmpRef.current;

    // Shockwave sweep during hand-off
    if (shockwaveActiveRef.current) {
      shockwaveRef.current += dt * 1.15;
      if (shockwaveRef.current >= 1) {
        shockwaveRef.current = 0;
        shockwaveActiveRef.current = false;
      }
    }
    shaderMaterial.uniforms.uShockwave.value = shockwaveRef.current;

    // Camera subtle 600ms dolly-in on handoff
    if (dollyTimerRef.current > 0) {
      dollyTimerRef.current = Math.max(0, dollyTimerRef.current - dt);
    }
    const targetZ = dollyTimerRef.current > 0 ? 2.86 : 3.35;
    camera.position.z += (targetZ - camera.position.z) * Math.min(1, dt * 7);

    // Subtle rotation of sphere + inner core scale
    if (pointsRef.current) {
      const spinSpeed = state === "Thinking" ? 0.55 : state === "Speaking" ? 0.28 : 0.12;
      pointsRef.current.rotation.y += dt * spinSpeed;
      pointsRef.current.rotation.x = Math.sin(shaderMaterial.uniforms.uTime.value * 0.35) * 0.08;
    }

    if (spriteRef.current) {
      const s = 1.25 + smoothedAmpRef.current * 0.65;
      spriteRef.current.scale.set(s, s, 1);
      (spriteRef.current.material as THREE.SpriteMaterial).color.copy(
        shaderMaterial.uniforms.uColor.value
      );
    }

    // Orbiting thinking particle ring
    const targetRingOpacity = state === "Thinking" ? 0.88 : 0;
    ringOpacityRef.current += (targetRingOpacity - ringOpacityRef.current) * Math.min(1, dt * 6);
    ringMaterial.opacity = ringOpacityRef.current;
    if (ringRef.current) {
      ringRef.current.rotation.y -= dt * 2.1;
      ringRef.current.rotation.z = 0.34;
    }
  });

  return (
    <>
      <points ref={pointsRef} geometry={geometry} material={shaderMaterial} />
      <points ref={ringRef} geometry={ringGeometry} material={ringMaterial} />

      <mesh material={fresnelMaterial}>
        <sphereGeometry args={[1.05, 40, 40]} />
      </mesh>

      <sprite ref={spriteRef} scale={[1.35, 1.35, 1]}>
        <spriteMaterial
          map={coreTexture}
          transparent
          opacity={0.75}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </sprite>

      {enableBloom && (
        <PostProcessingBoundary>
          <EffectComposer multisampling={0}>
            <Bloom
              mipmapBlur
              luminanceThreshold={0.22}
              luminanceSmoothing={0.5}
              intensity={0.8}
            />
          </EffectComposer>
        </PostProcessingBoundary>
      )}
    </>
  );
};

interface FallbackCanvasProps {
  state: HoloOrbState;
  activeAgent: "front" | "escalation";
  audioLevel: number;
  audioEngineRef?: React.RefObject<VoiceAudioEngine | null>;
  syntheticAmpRef?: React.RefObject<number>;
  reducedMotion: boolean;
}

const HoloOrbFallbackCanvas: React.FC<FallbackCanvasProps> = ({
  state,
  activeAgent,
  audioLevel,
  audioEngineRef,
  syntheticAmpRef,
  reducedMotion,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(state);
  const agentRef = useRef(activeAgent);
  const levelRef = useRef(audioLevel);

  stateRef.current = state;
  agentRef.current = activeAgent;
  levelRef.current = audioLevel;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = 240;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const particles = Array.from({ length: 220 }, (_, i) => {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / 220);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      return {
        x: Math.sin(phi) * Math.cos(theta),
        y: Math.cos(phi),
        z: Math.sin(phi) * Math.sin(theta),
      };
    });

    let rafId = 0;
    let time = 0;

    const renderFrame = () => {
      time += reducedMotion ? 0 : 0.025;
      ctx.clearRect(0, 0, size, size);

      const curState = stateRef.current;
      const curAgent = agentRef.current;
      const engine = audioEngineRef?.current;
      const amp = Math.max(
        levelRef.current,
        curState === "Listening" ? engine?.getInputLevel() ?? 0 : 0,
        curState === "Speaking"
          ? Math.max(engine?.getOutputLevel() ?? 0, syntheticAmpRef?.current ?? 0)
          : 0,
        curState === "Thinking" ? 0.32 : 0.08
      );

      const rgb =
        curState === "Handing off" || curAgent === "escalation"
          ? "255, 92, 122"
          : curState === "Thinking"
            ? "124, 77, 255"
            : "0, 229, 255";

      const cx = size / 2;
      const cy = size / 2;
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 88);
      grad.addColorStop(0, `rgba(${rgb}, ${0.38 + amp * 0.25})`);
      grad.addColorStop(0.65, `rgba(${rgb}, 0.12)`);
      grad.addColorStop(1, "rgba(5, 6, 15, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 88, 0, Math.PI * 2);
      ctx.fill();

      const cosY = Math.cos(time * 0.7);
      const sinY = Math.sin(time * 0.7);
      const radius = 66 + amp * 12;

      for (const p of particles) {
        const rx = p.x * cosY - p.z * sinY;
        const rz = p.x * sinY + p.z * cosY;
        const wave = reducedMotion ? 0 : Math.sin(time * 3 + p.y * 4) * amp * 8;
        const px = cx + rx * (radius + wave);
        const py = cy + p.y * (radius + wave);
        const alpha = Math.max(0.2, (rz + 1.2) / 2.2) * 0.85;
        ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px, py, 1.5 + amp * 1.1, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => window.cancelAnimationFrame(rafId);
  }, [audioEngineRef, syntheticAmpRef, reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      width={240}
      height={240}
      className="w-[240px] h-[240px]"
    />
  );
};

function detectWebGlCapabilities(): { supported: boolean; isSoftware: boolean } {
  try {
    const testCanvas = document.createElement("canvas");
    const gl =
      (testCanvas.getContext("webgl2", { powerPreference: "high-performance" }) as
        | WebGL2RenderingContext
        | null) ??
      (testCanvas.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return { supported: false, isSoftware: true };
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? "")
      : String(gl.getParameter(gl.RENDERER) ?? "");
    const isSoftware = /swiftshader|llvmpipe|software|mesa offscreen/i.test(renderer);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { supported: true, isSoftware };
  } catch {
    return { supported: false, isSoftware: true };
  }
}

export const HoloOrb: React.FC<HoloOrbProps> = ({
  state,
  activeAgent,
  audioLevel,
  language = "en",
  audioEngineRef,
  syntheticAmpRef,
  didEscalateThisTurn = false,
}) => {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [caps, setCaps] = useState<{ supported: boolean; isSoftware: boolean }>(() =>
    typeof window !== "undefined"
      ? detectWebGlCapabilities()
      : { supported: false, isSoftware: true }
  );

  useEffect(() => {
    setCaps(detectWebGlCapabilities());
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setReducedMotion(mq.matches);
    const syncVis = () => setIsHidden(document.hidden);
    syncMotion();
    syncVis();
    mq.addEventListener("change", syncMotion);
    document.addEventListener("visibilitychange", syncVis);
    return () => {
      mq.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncVis);
    };
  }, []);

  const lowPower =
    caps.isSoftware ||
    (typeof navigator !== "undefined" && (navigator.hardwareConcurrency ?? 8) <= 4);
  const particleCount = lowPower ? 1800 : 4000;
  const useWebGl = caps.supported && !contextLost && !reducedMotion;

  const hudStatusLabel = useMemo(() => {
    if (state === "Handing off") return "SPECIALIST LIVE";
    if (state === "Thinking") return "THINKING";
    if (state === "Speaking") {
      const meta = getLanguageMeta(language);
      return `SPEAKING · ${meta.nativeLabel}`;
    }
    if (activeAgent === "escalation") return "SPECIALIST LIVE";
    if (state === "Listening") return "LISTENING";
    return "READY";
  }, [state, activeAgent, language]);

  return (
    <div className="flex flex-col items-center gap-3.5 select-none">
      <div
        className="relative flex items-center justify-center w-[240px] h-[240px] sm:w-[264px] sm:h-[264px]"
        aria-label={`Voice orb status: ${hudStatusLabel}`}
      >
        {/* Outer reactive holographic glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-4 rounded-full transition-colors duration-500"
          style={{
            background:
              "radial-gradient(circle, rgba(var(--accent-rgb), 0.34) 0%, rgba(124, 77, 255, 0.14) 55%, transparent 74%)",
            filter: "blur(20px)",
          }}
        />

        {/* HUD Ring 1: Slow dashed outer reticle */}
        <svg
          aria-hidden="true"
          viewBox="0 0 264 264"
          className="pointer-events-none absolute inset-0 w-full h-full animate-holo-cw-slow"
        >
          <circle
            cx="132"
            cy="132"
            r="125"
            fill="none"
            stroke="var(--accent)"
            strokeOpacity="0.32"
            strokeWidth="1.2"
            strokeDasharray="6 10"
          />
        </svg>

        {/* HUD Ring 2: Fast thin arc with bright orbital segment */}
        <svg
          aria-hidden="true"
          viewBox="0 0 264 264"
          className="pointer-events-none absolute inset-0 w-full h-full animate-holo-cw-fast"
        >
          <circle
            cx="132"
            cy="132"
            r="114"
            fill="none"
            stroke="var(--accent)"
            strokeOpacity="0.16"
            strokeWidth="1"
          />
          <path
            d="M 132 18 A 114 114 0 0 1 228 74"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.2"
            strokeLinecap="round"
            style={{ filter: "drop-shadow(0 0 6px var(--accent))" }}
          />
        </svg>

        {/* HUD Ring 3: Two-color --accent + --magenta counter-rotating arc */}
        <svg
          aria-hidden="true"
          viewBox="0 0 264 264"
          className="pointer-events-none absolute inset-0 w-full h-full animate-holo-ccw-mid"
        >
          <path
            d="M 44 64 A 104 104 0 0 1 196 49"
            fill="none"
            stroke="var(--accent)"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M 222 184 A 104 104 0 0 1 74 218"
            fill="none"
            stroke="var(--magenta)"
            strokeOpacity="0.65"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>

        {/* 3D WebGL Particle Sphere or 2D Canvas Fallback */}
        <div
          className="relative z-10 w-[216px] h-[216px] sm:w-[236px] sm:h-[236px] rounded-full overflow-hidden flex items-center justify-center"
          style={{ mixBlendMode: "screen" }}
        >
          {useWebGl ? (
            <Canvas
              dpr={[1, 1.5]}
              frameloop={isHidden ? "never" : "always"}
              camera={{ position: [0, 0, 3.35], fov: 42 }}
              gl={{
                alpha: true,
                antialias: true,
                powerPreference: "high-performance",
              }}
              onCreated={({ gl }) => {
                gl.setClearColor(0x000000, 0);
                const dom = gl.domElement;
                const onLost = (e: Event) => {
                  e.preventDefault();
                  setContextLost(true);
                };
                const onRestored = () => {
                  setContextLost(false);
                };
                dom.addEventListener("webglcontextlost", onLost, false);
                dom.addEventListener("webglcontextrestored", onRestored, false);
              }}
            >
              <OrbScene
                state={state}
                activeAgent={activeAgent}
                audioLevel={audioLevel}
                audioEngineRef={audioEngineRef}
                syntheticAmpRef={syntheticAmpRef}
                didEscalateThisTurn={didEscalateThisTurn}
                particleCount={particleCount}
                enableBloom={!caps.isSoftware}
              />
            </Canvas>
          ) : (
            <HoloOrbFallbackCanvas
              state={state}
              activeAgent={activeAgent}
              audioLevel={audioLevel}
              audioEngineRef={audioEngineRef}
              syntheticAmpRef={syntheticAmpRef}
              reducedMotion={reducedMotion}
            />
          )}
        </div>
      </div>

      {/* Orbitron Uppercase Status HUD Label */}
      <div className="flex flex-col items-center gap-1">
        <div
          className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full border transition-colors duration-300"
          style={{
            background: "rgba(12, 16, 36, 0.72)",
            borderColor: "rgba(var(--accent-rgb), 0.38)",
            boxShadow: "0 0 18px rgba(var(--accent-rgb), 0.18)",
          }}
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full transition-colors duration-300"
            style={{
              backgroundColor: "var(--accent)",
              boxShadow: "0 0 10px var(--accent)",
            }}
          />
          <span
            className="font-hud text-[11px] font-semibold"
            style={{ color: "var(--accent)" }}
          >
            {hudStatusLabel}
          </span>
        </div>
      </div>
    </div>
  );
};
