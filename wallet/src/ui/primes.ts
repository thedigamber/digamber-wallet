export const PRIME_LIMIT = 1_000_000;

let cache: Uint32Array | null = null;

export function primesUpTo(max = PRIME_LIMIT): Uint32Array {
  if (cache && max === PRIME_LIMIT) return cache;
  const sieve = new Uint8Array(max + 1);
  let count = 0;
  for (let i = 2; i <= max; i += 1) {
    if (sieve[i]) continue;
    count += 1;
    for (let j = i * i; j <= max; j += i) sieve[j] = 1;
  }
  const out = new Uint32Array(count);
  let k = 0;
  for (let i = 2; i <= max; i += 1) if (!sieve[i]) out[k++] = i;
  if (max === PRIME_LIMIT) cache = out;
  return out;
}

export function countUpTo(primes: Uint32Array, limit: number): number {
  let lo = 0;
  let hi = primes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (primes[mid] <= limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface View {
  radius: number;
  spin: number;
  count: number;
  freshFrom: number;
  freshTo: number;
  alpha: number;
}

export interface Galaxy {
  draw(view: View): void;
  resize(): void;
  destroy(): void;
  readonly gl: boolean;
}

const VERT = `
attribute vec2 a_u;
attribute float a_r;
uniform float u_scale;
uniform vec2 u_half;
uniform float u_spin;
uniform float u_size;
uniform float u_lnMax;
uniform vec2 u_fresh;
varying float v_t;
varying float v_boost;
varying float v_tw;
void main() {
  float c = cos(u_spin);
  float s = sin(u_spin);
  vec2 p = vec2(a_u.x * c - a_u.y * s, a_u.x * s + a_u.y * c) * a_r * u_scale;
  gl_Position = vec4(p / u_half, 0.0, 1.0);
  float fresh = step(u_fresh.x, a_r) * step(a_r, u_fresh.y);
  v_boost = fresh;
  v_t = clamp(log(a_r) / u_lnMax, 0.0, 1.0);
  v_tw = fract(a_r * 0.6180339);
  gl_PointSize = u_size * (1.0 + fresh * 1.4);
}
`;

const FRAG = `
precision mediump float;
uniform float u_alpha;
varying float v_t;
varying float v_boost;
varying float v_tw;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d) * 2.0;
  if (r > 1.0) discard;
  float a = pow(1.0 - r, 1.6);
  vec3 gold = vec3(0.95, 0.77, 0.43);
  vec3 star = vec3(0.95, 0.96, 0.98);
  vec3 ice = vec3(0.56, 0.71, 1.0);
  vec3 col = v_t < 0.55 ? mix(gold, star, v_t / 0.55) : mix(star, ice, (v_t - 0.55) / 0.45);
  float k = u_alpha * a * (0.78 + 0.22 * v_tw) * (1.0 + v_boost * 1.6);
  gl_FragColor = vec4(col * k, k);
}
`;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader compile');
  return sh;
}

function layout(primes: Uint32Array): Float32Array {
  const data = new Float32Array(primes.length * 3);
  for (let i = 0; i < primes.length; i += 1) {
    const p = primes[i];
    data[i * 3] = Math.cos(p);
    data[i * 3 + 1] = Math.sin(p);
    data[i * 3 + 2] = p;
  }
  return data;
}

function size(canvas: HTMLCanvasElement): { w: number; h: number; dpr: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h, dpr };
}

function pointSize(halfMinCss: number, radius: number): number {
  return Math.min(7.5, Math.max(1.6, (halfMinCss / radius) * 0.55));
}

function webgl(canvas: HTMLCanvasElement, primes: Uint32Array): Galaxy | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'low-power' }) as WebGLRenderingContext | null;
  if (!gl) return null;
  let prog: WebGLProgram | null = null;
  let buf: WebGLBuffer | null = null;
  try {
    prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, layout(primes), gl.STATIC_DRAW);
  } catch {
    return null;
  }
  const p = prog;
  gl.useProgram(p);
  const aU = gl.getAttribLocation(p, 'a_u');
  const aR = gl.getAttribLocation(p, 'a_r');
  gl.enableVertexAttribArray(aU);
  gl.enableVertexAttribArray(aR);
  gl.vertexAttribPointer(aU, 2, gl.FLOAT, false, 12, 0);
  gl.vertexAttribPointer(aR, 1, gl.FLOAT, false, 12, 8);
  const u = (n: string) => gl.getUniformLocation(p, n);
  const uScale = u('u_scale');
  const uHalf = u('u_half');
  const uSpin = u('u_spin');
  const uSize = u('u_size');
  const uLnMax = u('u_lnMax');
  const uFresh = u('u_fresh');
  const uAlpha = u('u_alpha');
  gl.uniform1f(uLnMax, Math.log(primes[primes.length - 1] || 2));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0, 0, 0, 0);
  let dim = size(canvas);
  return {
    gl: true,
    resize() {
      dim = size(canvas);
    },
    draw(v: View) {
      gl.viewport(0, 0, dim.w, dim.h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const halfMin = Math.min(dim.w, dim.h) / 2;
      gl.uniform1f(uScale, halfMin / v.radius);
      gl.uniform2f(uHalf, dim.w / 2, dim.h / 2);
      gl.uniform1f(uSpin, v.spin);
      gl.uniform1f(uSize, pointSize(halfMin / dim.dpr, v.radius) * dim.dpr);
      gl.uniform2f(uFresh, v.freshFrom, v.freshTo);
      gl.uniform1f(uAlpha, v.alpha);
      const n = Math.max(0, Math.min(primes.length, Math.floor(v.count)));
      if (n) gl.drawArrays(gl.POINTS, 0, n);
    },
    destroy() {
      if (buf) gl.deleteBuffer(buf);
      gl.deleteProgram(p);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    },
  };
}

function flat(canvas: HTMLCanvasElement, primes: Uint32Array): Galaxy | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const cap = Math.min(primes.length, 30_000);
  const ux = new Float32Array(cap);
  const uy = new Float32Array(cap);
  for (let i = 0; i < cap; i += 1) {
    ux[i] = Math.cos(primes[i]);
    uy[i] = Math.sin(primes[i]);
  }
  let dim = size(canvas);
  return {
    gl: false,
    resize() {
      dim = size(canvas);
    },
    draw(v: View) {
      ctx.clearRect(0, 0, dim.w, dim.h);
      ctx.globalCompositeOperation = 'lighter';
      const halfMin = Math.min(dim.w, dim.h) / 2;
      const scale = halfMin / v.radius;
      const s = Math.max(1, pointSize(halfMin / dim.dpr, v.radius) * dim.dpr * 0.6);
      const c = Math.cos(v.spin);
      const sn = Math.sin(v.spin);
      const cx = dim.w / 2;
      const cy = dim.h / 2;
      const n = Math.min(cap, Math.floor(v.count));
      ctx.fillStyle = `rgba(242, 236, 222, ${Math.min(1, v.alpha)})`;
      for (let i = 0; i < n; i += 1) {
        const r = primes[i] * scale;
        const x = cx + (ux[i] * c - uy[i] * sn) * r;
        const y = cy - (ux[i] * sn + uy[i] * c) * r;
        if (x < -4 || y < -4 || x > dim.w + 4 || y > dim.h + 4) continue;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
      ctx.globalCompositeOperation = 'source-over';
    },
    destroy() {},
  };
}

export function createGalaxy(canvas: HTMLCanvasElement, primes: Uint32Array): Galaxy | null {
  return webgl(canvas, primes) ?? flat(canvas, primes);
}
