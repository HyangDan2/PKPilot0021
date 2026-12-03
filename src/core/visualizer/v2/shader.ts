/**
 * Visualizer Engine V2.3 — Deterministic WebGL2/WebGL1 Optical Shader Renderer.
 *
 * Implements the four Atelier luxury looks:
 *   - `opal-fluid`     : Domain-warped FBM liquid pearlescent glass + specular rim
 *   - `prism-caustics` : Diagonal RGB-dispersed optical glass caustics
 *   - `eclipse-corona` : -22° tilted obsidian ellipse with asymmetric volumetric corona
 *   - `monolith`       : Warm charcoal film-grain atmosphere + 1px Swiss oscilloscope
 *
 * Pure & deterministic: every pixel is a function of `(frame.time, frame.bass,
 * frame.mid, frame.treble, frame.wave, config)` so preview and offline export
 * produce identical frames. Gracefully falls back to Canvas 2D in headless/unit
 * test environments where WebGL is unavailable.
 */

import type { VisualizerConfig, VisualizerShaderId } from '../../scene/types';
import type { VisualizerFrame } from '../frame';
import { coreStops, hexToRgba, sampleRamp } from './color';

export interface ShaderRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D;

const VERT_SRC = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision highp float;
  varying vec2 vUv;
  uniform vec2 uRes;
  uniform float uTime;
  uniform int uLook;
  uniform float uBass;
  uniform float uMid;
  uniform float uHigh;
  uniform float uGlow;
  uniform float uGrain;
  uniform vec3 uCol0;
  uniform vec3 uCol1;
  uniform vec3 uCol2;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = rot * p * 2.02 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  vec3 samplePalette(float t) {
    float w = fract(t);
    if (w < 0.333) return mix(uCol0, uCol1, w * 3.0);
    if (w < 0.666) return mix(uCol1, uCol2, (w - 0.333) * 3.0);
    return mix(uCol2, uCol0, (w - 0.666) * 3.0);
  }

  vec4 renderOpalFluid(vec2 uv, vec2 p, float t) {
    float flow = t * 0.16;
    vec2 q = vec2(
      fbm(p * 1.35 + vec2(flow, -flow * 0.6)),
      fbm(p * 1.35 + vec2(5.2 - flow * 0.4, 1.3 + flow * 0.7))
    );
    vec2 r = vec2(
      fbm(p * 1.65 + 2.4 * q + vec2(1.7 + uBass * 0.25, 9.2 - flow * 0.5)),
      fbm(p * 1.65 + 2.4 * q + vec2(8.3 - flow * 0.3, 2.8 + uMid * 0.22))
    );
    float f = fbm(p * 1.45 + 2.1 * r);

    float eps = 0.015;
    float fx = fbm((p + vec2(eps, 0.0)) * 1.45 + 2.1 * r) - f;
    float fy = fbm((p + vec2(0.0, eps)) * 1.45 + 2.1 * r) - f;
    vec3 N = normalize(vec3(-fx * 5.5, -fy * 5.5, 1.0));
    vec3 L = normalize(vec3(0.45, 0.65, 0.85));
    float spec = pow(max(dot(N, L), 0.0), 18.0);
    float rim = pow(1.0 - max(N.z, 0.0), 2.4);

    float sweep = smoothstep(-0.85, 0.75, p.x * 0.65 - p.y * 0.45 + (f - 0.5) * 0.9);
    vec3 opal = samplePalette(f * 0.95 + length(q) * 0.35 + t * 0.03);

    float silkMask = smoothstep(0.38, 0.84, f) * (0.35 + 0.65 * sweep);
    vec3 col = opal * (0.72 + 0.44 * uBass);
    col += samplePalette(f + 0.35) * rim * (0.48 + 0.55 * uMid);
    col += vec3(1.0, 0.97, 0.95) * spec * (0.45 + 0.52 * uHigh);

    float edgeFade = smoothstep(1.38, 0.35, length((uv - 0.5) * vec2(1.2, 1.0)));
    float alpha = (silkMask * (0.42 + 0.24 * uGlow) + rim * (0.32 + 0.28 * uMid) + spec * 0.55) * edgeFade;
    return vec4(col, clamp(alpha, 0.0, 0.82));
  }

  vec4 renderPrismCaustics(vec2 uv, vec2 p, float t) {
    vec2 dp = mat2(0.88, -0.47, 0.47, 0.88) * p;
    float disp = 0.018 + 0.024 * uBass;

    vec3 caustic = vec3(0.0);
    for (int ch = 0; ch < 3; ch++) {
      float shift = (float(ch) - 1.0) * disp;
      vec2 q = dp + vec2(shift, shift * 0.4);
      float acc = 0.0;
      for (int i = 0; i < 4; i++) {
        float fi = float(i);
        float wave = sin(q.x * (2.4 + fi * 0.9) - t * (0.35 + fi * 0.12) + fbm(q * 1.4 + t * 0.1) * 2.8);
        float d = abs(q.y * (1.2 + fi * 0.25) - wave * (0.22 + 0.12 * uMid) + (fi - 1.5) * 0.12);
        acc += (0.012 + 0.009 * uBass) / (d + 0.026);
      }
      if (ch == 0) caustic.r = acc;
      else if (ch == 1) caustic.g = acc;
      else caustic.b = acc;
    }

    vec3 pastelTint = mix(uCol0, uCol2, smoothstep(-0.9, 0.9, p.x));
    caustic = (1.0 - exp(-caustic * (0.38 + 0.28 * uGlow))) * pastelTint;
    float asym = smoothstep(-1.1, 0.85, p.x * 0.7 + p.y * 0.45);
    vec3 col = caustic * (0.55 + 0.85 * asym);
    float edgeFade = smoothstep(1.42, 0.32, length((uv - 0.5) * vec2(1.2, 1.0)));
    float lum = max(col.r, max(col.g, col.b));
    float alpha = clamp(smoothstep(0.04, 0.62, lum) * 0.92 * edgeFade, 0.0, 0.92);
    return vec4(col / max(alpha, 0.08), alpha);
  }

  vec4 renderEclipse(vec2 uv, vec2 p, float t) {
    float ang = -0.38;
    mat2 R = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 ep = R * (p - vec2(0.02, 0.03));
    vec2 ell = vec2(ep.x / 0.62, ep.y / 0.34);
    float r = length(ell);
    float theta = atan(ell.y, ell.x);

    float asym = pow(0.5 + 0.5 * cos(theta - 0.15), 2.1);
    float rays = fbm(vec2(theta * 4.5, r * 2.2 - t * 0.35));
    float fineRays = pow(0.5 + 0.5 * sin(theta * 36.0 + fbm(vec2(theta * 3.0, t * 0.2)) * 4.0), 3.0);

    float coreMask = smoothstep(0.98, 1.02, r);
    float rimGlow = exp(-abs(r - 1.0) * (28.0 - 10.0 * asym)) * (0.62 + 0.68 * asym);
    float flareLen = 0.12 + asym * (0.58 + 0.42 * uBass);
    float corona = exp(-max(0.0, r - 1.0) / flareLen) * coreMask;
    float rayPattern = corona * (0.38 + 0.62 * rays + 0.55 * fineRays * asym);

    vec3 flareCol = samplePalette(theta * 0.18 + r * 0.45 + t * 0.04);
    vec3 innerRimCol = mix(vec3(1.0, 0.96, 0.94), uCol2, asym * 0.5);

    vec3 lightCol = flareCol * rayPattern * (0.72 + 0.48 * uMid) * (0.72 + 0.48 * uGlow)
                  + innerRimCol * rimGlow * (0.95 + 0.35 * uHigh);
    float lightAlpha = clamp(rayPattern * (0.68 + 0.32 * uGlow) + rimGlow * 1.15, 0.0, 0.96);

    // Subtle smoked-glass eclipse disc inside the ring so the background still breathes slightly
    float insideMask = 1.0 - smoothstep(0.95, 1.01, r);
    vec3 discCol = vec3(0.02, 0.024, 0.042);
    float discAlpha = insideMask * 0.52;

    float alpha = clamp(max(lightAlpha, discAlpha), 0.0, 0.96);
    vec3 col = mix(lightCol / max(lightAlpha, 0.08), discCol, insideMask * (1.0 - clamp(rimGlow * 1.2, 0.0, 1.0)));
    return vec4(col, alpha);
  }

  vec4 renderMonolith(vec2 uv, vec2 p, float t) {
    float breath = exp(-dot(p * vec2(0.65, 1.2), p * vec2(0.65, 1.2)) * 2.4);
    vec3 col = mix(uCol0, vec3(0.95, 0.92, 0.88), 0.55);
    float alpha = breath * (0.12 + 0.18 * uBass) * (0.5 + 0.5 * uGlow);
    return vec4(col, clamp(alpha, 0.0, 0.32));
  }

  void main() {
    vec2 uv = vUv;
    vec2 p = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0) * 2.0;
    vec4 outCol = vec4(0.0);

    if (uLook == 0) outCol = renderOpalFluid(uv, p, uTime);
    else if (uLook == 1) outCol = renderPrismCaustics(uv, p, uTime);
    else if (uLook == 2) outCol = renderEclipse(uv, p, uTime);
    else outCol = renderMonolith(uv, p, uTime);

    float g = (hash(uv * uRes + fract(uTime * 17.3)) - 0.5) * uGrain * outCol.a;
    vec3 col = outCol.rgb + vec3(g);
    col = col / (1.0 + col * 0.18);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), clamp(outCol.a, 0.0, 1.0));
  }
`;

interface GlState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  loc: Record<string, WebGLUniformLocation | null>;
}

let sharedGl: GlState | null | undefined;

function hexToVec3(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, 'f');
  return [
    parseInt(full.slice(0, 2), 16) / 255,
    parseInt(full.slice(2, 4), 16) / 255,
    parseInt(full.slice(4, 6), 16) / 255,
  ];
}

function getGl(): GlState | null {
  if (sharedGl !== undefined) return sharedGl;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    sharedGl = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const opts = { alpha: true, premultipliedAlpha: false, antialias: true, preserveDrawingBuffer: true };
    const gl =
      (canvas.getContext('webgl2', opts) as WebGLRenderingContext | null) ||
      (canvas.getContext('webgl', opts) as WebGLRenderingContext | null);
    if (!gl) {
      sharedGl = null;
      return null;
    }
    const compile = (type: number, src: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      sharedGl = null;
      return null;
    }
    const program = gl.createProgram();
    if (!program) {
      sharedGl = null;
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      sharedGl = null;
      return null;
    }
    gl.useProgram(program);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    sharedGl = {
      canvas,
      gl,
      program,
      loc: {
        uRes: gl.getUniformLocation(program, 'uRes'),
        uTime: gl.getUniformLocation(program, 'uTime'),
        uLook: gl.getUniformLocation(program, 'uLook'),
        uBass: gl.getUniformLocation(program, 'uBass'),
        uMid: gl.getUniformLocation(program, 'uMid'),
        uHigh: gl.getUniformLocation(program, 'uHigh'),
        uGlow: gl.getUniformLocation(program, 'uGlow'),
        uGrain: gl.getUniformLocation(program, 'uGrain'),
        uCol0: gl.getUniformLocation(program, 'uCol0'),
        uCol1: gl.getUniformLocation(program, 'uCol1'),
        uCol2: gl.getUniformLocation(program, 'uCol2'),
      },
    };
    return sharedGl;
  } catch {
    sharedGl = null;
    return null;
  }
}

const LOOK_INDEX: Record<VisualizerShaderId, number> = {
  'opal-fluid': 0,
  'prism-caustics': 1,
  'eclipse-corona': 2,
  monolith: 3,
};

/** Draws the ultra-crisp 1px Swiss oscilloscope centerpiece for `monolith`. */
function drawMonolithWave(ctx: Ctx, frame: VisualizerFrame, config: VisualizerConfig, rect: ShaderRect): void {
  const cy = rect.y + rect.h * 0.47;
  const margin = rect.w * 0.08;
  const span = rect.w - margin * 2;
  const scale = rect.w / 1280;
  const reactivity = Math.max(0.2, config.intensity ?? 1);
  const t = frame.time * (config.speed ?? 1);
  const bass = Math.min(1.4, (frame.bass ?? 0) * reactivity);
  const mid = Math.min(1.4, (frame.mid ?? 0) * reactivity);
  const wave = frame.wave;

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = Math.max(0.8, scale);
  ctx.beginPath();
  ctx.moveTo(rect.x + margin, cy);
  ctx.lineTo(rect.x + rect.w - margin, cy);
  ctx.stroke();

  for (let i = 0; i <= 24; i += 1) {
    const tx = rect.x + margin + (span * i) / 24;
    const th = (i % 6 === 0 ? 7 : 3) * Math.max(0.6, scale);
    ctx.beginPath();
    ctx.moveTo(tx, cy - th);
    ctx.lineTo(tx, cy + th);
    ctx.stroke();
  }

  for (let k = 0; k < 3; k += 1) {
    ctx.beginPath();
    const pts = 200;
    for (let i = 0; i <= pts; i += 1) {
      const u = i / pts;
      const env = Math.sin(u * Math.PI);
      const x = rect.x + margin + span * u;
      const liveSample = wave && wave.length > 0 ? (wave[Math.floor(u * (wave.length - 1))] ?? 0) * 1.45 : 0;
      const synth =
        Math.sin(u * Math.PI * (4 + k * 2) - t * (1.8 + k * 0.4)) * (0.35 + 0.65 * bass) +
        Math.sin(u * Math.PI * (11 + k * 3) + t * 2.7) * 0.2 * (0.3 + mid) +
        liveSample;
      const amp = rect.h * (0.16 - k * 0.035) * Math.pow(env, 1.45) * reactivity;
      const y = cy + synth * amp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = k === 0 ? 'rgba(255, 250, 244, 0.94)' : `rgba(225, 232, 245, ${0.3 - k * 0.08})`;
    ctx.lineWidth = Math.max(0.8, (k === 0 ? 1.5 : 0.9) * scale);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Renders a V2.3 WebGL2 optical shader visualizer into `rect`.
 * Falls back cleanly to a deterministic 2D gradient/wave in headless tests.
 */
export function drawShaderVisualizer(
  ctx: Ctx,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: ShaderRect,
  shader: VisualizerShaderId,
): void {
  const stops = coreStops(config);
  const c0 = hexToVec3(stops[0] ?? '#d8b49c');
  const c1 = hexToVec3(stops[1] ?? '#b7a6d8');
  const c2 = hexToVec3(stops[2] ?? '#8ecad8');

  const intensity = Math.max(0.2, config.intensity ?? 1);
  const speed = Math.max(0.05, config.speed ?? 1);
  const t = frame.time * speed;
  // Blend real audio energy with a gentle living floor so paused/quiet frames remain sculptural
  const bass = Math.min(1.6, Math.max(0.18, (frame.bass ?? 0) * 1.35 * intensity));
  const mid = Math.min(1.6, Math.max(0.16, (frame.mid ?? 0) * 1.35 * intensity));
  const high = Math.min(1.6, Math.max(0.14, (frame.treble ?? 0) * 1.35 * intensity));

  const state = getGl();
  if (state && typeof ctx.drawImage === 'function') {
    // Cap internal shader resolution at 1280×720 for silky 60fps real-time & crisp export
    const targetW = Math.max(64, Math.min(1280, Math.round(rect.w)));
    const targetH = Math.max(64, Math.min(720, Math.round(rect.h)));
    if (state.canvas.width !== targetW || state.canvas.height !== targetH) {
      state.canvas.width = targetW;
      state.canvas.height = targetH;
    }
    const { gl, loc } = state;
    gl.viewport(0, 0, targetW, targetH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(state.program);
    gl.uniform2f(loc.uRes, targetW, targetH);
    gl.uniform1f(loc.uTime, t);
    gl.uniform1i(loc.uLook, LOOK_INDEX[shader] ?? 0);
    gl.uniform1f(loc.uBass, bass);
    gl.uniform1f(loc.uMid, mid);
    gl.uniform1f(loc.uHigh, high);
    gl.uniform1f(loc.uGlow, Math.max(0, Math.min(1, config.glow ?? 0.55)));
    gl.uniform1f(loc.uGrain, 0.042);
    gl.uniform3f(loc.uCol0, c0[0], c0[1], c0[2]);
    gl.uniform3f(loc.uCol1, c1[0], c1[1], c1[2]);
    gl.uniform3f(loc.uCol2, c2[0], c2[1], c2[2]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    ctx.drawImage(state.canvas, rect.x, rect.y, rect.w, rect.h);
  } else {
    // Headless / mock Canvas2D deterministic fallback
    ctx.save();
    ctx.fillStyle = hexToRgba(sampleRamp(stops, 0.35), 0.35);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }

  if (shader === 'monolith') {
    drawMonolithWave(ctx, frame, config, rect);
  }
}
