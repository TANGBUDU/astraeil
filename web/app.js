/* Live2D-style rig viewer.
 * Each layer is a textured grid mesh; every frame its vertices are moved on the CPU and drawn with WebGL2.
 *  - head: a pseudo-3D deformer (the whole head shifts, and features / fringe / back hair shift by depth)
 *  - mouth shapes and closed eyes: drawn patches that cross-fade, nothing is stretched into shape
 *  - hair, ribbon, earrings and sheer cloth: one chain of rigid bones per lock, simulated as a pendulum
 *    chain; every vertex rides rigidly on the nearest bones (linear blend skinning)
 *  - a hop: the whole figure rises and lands as one rigid piece; only the chains trail behind
 */
(() => {
'use strict';

// the page's ?v= (on this script's address) goes on the model's files too: a phone that kept an old body.png with a new
// model.json would get a mesh its binding does not fit
const VER = document.currentScript ? new URL(document.currentScript.src).search : '';
const DEG = Math.PI / 180, TAU = 2 * Math.PI;
const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { let t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const FD = window.FaceDrive || null;              // face capture (track.js); the viewer also works without it
const QUERY = new URLSearchParams(location.search);
const UI = window.AstraeilUI;
const { translate: tr } = UI;
// ?mdir=/__work/…/ loads another build of the model from the local test server (tools/serve.py), to compare versions
const MODEL_DIR = /^\/__work\/[\w\-\/]+\/$/.test(QUERY.get('mdir') || '') ? QUERY.get('mdir') : 'model/';
// the mouth: one drawn by the program that changes continuously (mouth.js), or with ?mouth=draw the eight drawings one at a time
const MOUTH_LIVE = !!window.LiveMouth && QUERY.get('mouth') !== 'draw';
// what the camera drives, added on top of expressions and motions (eyelids and mouth opening are handled separately)
const TRACKED = ['angleX', 'angleY', 'angleZ', 'bodyX', 'bodyZ', 'gazeX', 'gazeY', 'browY', 'browA', 'browDY', 'browIn', 'mouthO', 'mouthWide', 'mouthSmile',
  'mouthFrown', 'eyeSmile', 'eyeWide', 'lidAngle', 'blush'];
// framings: the canvas rows [top, top + h] and at least w canvas px across must fit the stage
const FRAMES = { full: null, bust: { top: 36, h: 1010, w: 900 }, face: { top: 70, h: 660, w: 640 } };
const FRAME_NAMES = [['full', '全身'], ['bust', '半身'], ['face', '特写']];

// Move each image's focal point toward its anchor in the visible stage.
const SCENES = new Map([
  ['terrace', { zoom: 1.12, focus: [0.5, 0.28], anchor: [0.46, 0.20], tint: [0.93, 0.95, 0.99], motes: [1.0, 0.83, 0.62] }],
  ['observatory', { zoom: 1, focus: [0.5, 0.5], anchor: [0.5, 0.5], tint: [0.96, 0.96, 1.0], motes: [1.0, 0.78, 0.51] }],
  ['meadow', { zoom: 1, focus: [0.43, 0.5], anchor: [0.5, 0.5], tint: [0.92, 0.90, 0.98], motes: [0.87, 0.78, 1.0] }],
]);

const PARAMS = [
  { id: 'angleX', label: '头 X (左右转)', min: -30, max: 30, def: 0 },
  { id: 'angleY', label: '头 Y (抬头/低头)', min: -30, max: 30, def: 0 },
  { id: 'angleZ', label: '头 Z (歪头)', min: -30, max: 30, def: 0 },
  { id: 'eyeL', label: '左眼 开闭 (画面左)', min: 0, max: 1, def: 1 },
  { id: 'eyeR', label: '右眼 开闭 (画面右)', min: 0, max: 1, def: 1 },
  { id: 'eyeSmile', label: '笑眼 (闭眼变成 ^ 形)', min: 0, max: 1, def: 0 },
  { id: 'eyeWide', label: '瞪眼', min: 0, max: 1, def: 0 },
  { id: 'lidAngle', label: '眼睑斜度 (+凶 / -垂)', min: -1, max: 1, def: 0 },
  { id: 'pupil', label: '瞳孔大小', min: 0.8, max: 1.1, def: 1 },
  { id: 'gazeX', label: '视线 X', min: -1, max: 1, def: 0 },
  { id: 'gazeY', label: '视线 Y', min: -1, max: 1, def: 0 },
  { id: 'browY', label: '眉 高低', min: -1, max: 1, def: 0 },
  { id: 'browA', label: '眉 角度 (+生气 / -困扰)', min: -1, max: 1, def: 0 },
  { id: 'browIn', label: '眉 往中间皱', min: 0, max: 1, def: 0 },
  { id: 'browDY', label: '单边挑眉 (+左眉 / -右眉)', min: -1, max: 1, def: 0 },
  { id: 'mouthOpen', label: '嘴 张开 (闭→半开→张开)', min: 0, max: 1, def: 0 },
  { id: 'mouthSmile', label: '嘴 笑 (张开时变成大笑)', min: 0, max: 1, def: 0 },
  { id: 'mouthO', label: '嘴 圆 (小开 u / 大开 o)', min: 0, max: 1, def: 0 },
  { id: 'mouthWide', label: '嘴 扁 (小开 i / 大开 e)', min: 0, max: 1, def: 0 },
  { id: 'mouthFrown', label: '嘴角 下撇', min: 0, max: 1, def: 0 },
  { id: 'blush', label: '脸红', min: 0, max: 1, def: 0 },
  { id: 'fxAnger', label: '符号 怒筋', min: 0, max: 1, def: 0 },
  { id: 'fxSweat', label: '符号 汗', min: 0, max: 1, def: 0 },
  { id: 'fxGloom', label: '符号 黑线', min: 0, max: 1, def: 0 },
  { id: 'fxTears', label: '符号 眼泪', min: 0, max: 1, def: 0 },
  { id: 'bodyX', label: '身体 X (重心)', min: -10, max: 10, def: 0 },
  { id: 'bodyZ', label: '身体 Z (倾斜)', min: -10, max: 10, def: 0 },
  { id: 'breath', label: '呼吸幅度', min: 0, max: 2, def: 1 },
  { id: 'hairPhys', label: '头发/丝带/耳坠 摆动强度', min: 0, max: 1.5, def: 1 },
  { id: 'clothPhys', label: '薄纱 摆动强度', min: 0, max: 1.5, def: 1 },
  { id: 'chestPhys', label: '胸部摇动强度', min: 0, max: 2, def: 1 },
  { id: 'wind', label: '风', min: 0, max: 1, def: 0 },
  { id: 'idle', label: '待机动作幅度', min: 0, max: 2, def: 1 },
];

// expression = offsets added on top of the sliders (and of the camera). The first ten are on the keys 1..9, 0 (EXPR_KEYS);
// a smile is taken away where it would undo the expression (mouthSmile -1)
const EXPRESSIONS = {
  '通常': {},
  '开心': { eyeL: -1, eyeR: -1, eyeSmile: 1, mouthOpen: 1, mouthSmile: 1, browY: 0.35, blush: 0.25 },
  '生气': { browA: 1, browY: -0.45, browIn: 0.7, lidAngle: 0.85, eyeL: -0.1, eyeR: -0.1, mouthFrown: 0.85, mouthSmile: -1, fxAnger: 1, angleY: -3 },
  '难过': { browA: -0.9, browY: 0.15, browIn: 0.5, lidAngle: -0.75, eyeL: -0.15, eyeR: -0.15, mouthFrown: 0.6, mouthSmile: -1, gazeY: -0.35, angleY: -5, angleZ: 3 },
  '惊讶': { mouthO: 1, mouthOpen: 0.7, browY: 1, eyeWide: 0.7, pupil: -0.13, angleY: 2 },
  '害羞': { eyeL: -0.22, eyeR: -0.22, eyeSmile: 0.3, browY: 0.3, browA: -0.6, blush: 1, gazeX: -0.45, gazeY: -0.35, angleY: -5, angleZ: 4 },
  '哭': { browA: -1, browY: 0.3, browIn: 0.7, lidAngle: -0.85, eyeL: -0.42, eyeR: -0.42, mouthFrown: 1, mouthOpen: 0.3, mouthSmile: -1, fxTears: 1, blush: 0.45, angleY: -6 },
  '嫌弃': { browA: 0.4, browY: -0.25, browIn: 0.4, eyeL: -0.42, eyeR: -0.42, mouthFrown: 0.55, mouthSmile: -1, fxGloom: 0.85, gazeX: 0.45, angleX: -6, angleZ: -3 },
  '得意': { eyeL: -0.32, eyeR: -0.32, eyeSmile: 0.55, mouthSmile: 1, browA: 0.3, browY: 0.1, angleY: 5, angleZ: 4 },
  '震惊': { browY: 1, browA: -0.35, eyeWide: 1, pupil: -0.22, mouthOpen: 0.6, mouthO: 0.55, mouthSmile: -1, fxGloom: 1, fxSweat: 1, angleY: 3 },
  '尴尬': { browA: -0.65, browY: 0.2, eyeSmile: 0.35, eyeL: -0.15, eyeR: -0.15, mouthSmile: 0.45, mouthWide: 0.3, fxSweat: 1, blush: 0.25, angleZ: 5 },
  '俏皮': { eyeL: -1, eyeSmile: 1, browY: 0.25, blush: 0.2, angleZ: -6, angleX: 4 },
  '温柔': { eyeL: -0.3, eyeR: -0.3, eyeSmile: 0.5, browY: 0.15, browA: -0.25, blush: 0.2, angleZ: 3 },
  '睡着': { eyeL: -1, eyeR: -1, browY: -0.2, angleY: -9, angleZ: 6 },
};
const EXPR_KEYS = '1234567890';
// the symbols, each on a button and a key, on top of any expression
const FX_TOGGLES = [['fxAnger', '怒筋', 'Q'], ['fxSweat', '汗', 'W'], ['fxGloom', '黑线', 'E'], ['fxTears', '眼泪', 'R'], ['blush', '脸红', 'T']];

const MOTIONS = {
  '点头': { dur: 1.3, fn: (u, t, o) => { o.angleY += -14 * Math.sin(u * Math.PI * 4) * Math.sin(u * Math.PI); } },
  '歪头': { dur: 2.0, fn: (u, t, o) => { const w = smooth(0, 0.25, u) * (1 - smooth(0.75, 1, u)); o.angleZ += 13 * w; o.angleX += 5 * w; } },
  '说话': { dur: 3.3, fn: (u, t, o) => {
    const env = smooth(0, 0.06, u) * (1 - smooth(0.92, 1, u));
    const syl = 0.5 - 0.5 * Math.cos(TAU * (3.3 * t + 0.3 * Math.sin(TAU * 0.9 * t)));     // one open-and-close per syllable
    const loud = 0.6 + 0.4 * Math.pow(Math.sin(TAU * 0.63 * t + 0.6), 2);
    o.mouthOpen += env * syl * loud;
    o.mouthO += env * smooth(0.55, 0.9, Math.sin(TAU * 0.45 * t + 3.9));
    o.mouthWide += env * smooth(0.45, 0.85, Math.sin(TAU * 0.71 * t + 0.8));
    o.angleY += 1.5 * Math.sin(TAU * 1.7 * t) * env;
  } },
  '微风': { dur: 5.0, fn: (u, t, o) => { o.wind += 0.85 * smooth(0, 0.2, u) * (1 - smooth(0.7, 1, u)); } },
  '跳一下': { hop: true },
  '自动演示': { demo: true },
};

// wireframe colour (r, g, b, opacity) per layer, back to front
const MESH_COLORS = [
  ['back_hair', [0.45, 0.75, 1.0, 0.30]], ['neck', [1.0, 0.7, 0.6, 0.35]], ['neck_shade', [0.7, 0.6, 1.0, 0.3]], ['body', [0.4, 1.0, 0.75, 0.32]], ['face_base', [1.0, 0.85, 0.4, 0.4]],
  ['front_hair', [0.55, 0.85, 1.0, 0.38]], ['eye_white', [1.0, 1.0, 1.0, 0.3]], ['lash', [1.0, 0.5, 0.8, 0.4]],
  ['iris', [0.4, 0.7, 1.0, 0.35]], ['brow', [1.0, 0.6, 0.3, 0.5]], ['mouth_closed', [1.0, 0.45, 0.45, 0.5]],
  ['ribbon', [0.85, 0.6, 1.0, 0.5]], ['earrings', [0.8, 0.7, 1.0, 0.5]],
];

/* How each kind of swinging part behaves.
 * f0 / D0: swing frequency (Hz) at the root, and the length (px) over which a lock gets slower towards its tip
 * zeta / drag: damping relative to the bone above, and against the air
 * kx / ky: how much of the anchor's sideways / vertical travel the lock has to catch up with by itself
 * wind: how far a full-strength wind leans a bone over (rad); maxDev: how far a bone may swing from where it wants to be (rad)
 * inDev: for parts that hang beside the face, how far a bone may swing towards the face (rad): the cheek is in the way.
 *   A filmed head shake is much quicker than the scripted motions and throws an earring right across the face otherwise.
 * inh: how much a bone leans along with the bone above it
 * rot / rotD: how firmly a bone keeps its place on the anchor (1) rather than hanging as drawn (0), fading over rotD px */
const CHAIN_CFG = {
  back_hair: { f0: 1.45, D0: 150, zeta: 0.34, drag: 0.5, kx: 0.9, ky: 0.4, wind: 0.30, maxDev: 0.75, inh: 0.3, rot: 0.85, rotD: 320, str: 'hairPhys' },
  front_hair: { f0: 2.4, D0: 130, zeta: 0.42, drag: 0.6, kx: 0.85, ky: 0.35, wind: 0.20, maxDev: 0.7, inh: 0.3, rot: 1.0, rotD: 420, str: 'hairPhys' },
  ribbon: { f0: 1.9, D0: 90, zeta: 0.22, drag: 0.5, kx: 1.0, ky: 0.5, wind: 0.45, maxDev: 1.2, inh: 0.25, rot: 0.3, rotD: 200, str: 'hairPhys' },
  earrings: { f0: 2.3, D0: 90, zeta: 0.11, drag: 0.25, kx: 1.0, ky: 0.5, wind: 0.22, maxDev: 1.3, inDev: 0.3, inh: 0.15, rot: 0.0, rotD: 100, str: 'hairPhys' },
  body: { f0: 1.3, D0: 130, zeta: 0.36, drag: 0.8, kx: 0.9, ky: 0.55, wind: 0.26, maxDev: 0.6, inh: 0.3, rot: 1.0, rotD: 1e6, str: 'clothPhys' },
};

function showErr(e) { $('#err').textContent = String(e && e.stack || e); console.error(e); }

// ---------------------------------------------------------------- WebGL helpers
const VS = `#version 300 es
layout(location=0) in vec2 a_pos;
layout(location=1) in vec2 a_uv;
uniform vec2 u_shift;
uniform vec2 u_vscale, u_voff;
uniform float u_psize;
out vec2 v_uv, v_clip;
void main() {
  v_clip = (a_pos + u_shift) * u_vscale + u_voff;
  gl_Position = vec4(v_clip, 0.0, 1.0);
  gl_PointSize = u_psize;
  v_uv = a_uv;
}`;
const FS = `#version 300 es
precision highp float;
in vec2 v_uv, v_clip;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform vec2 u_res;
uniform vec2 u_fade;     // screen rows (from the top) between which the figure fades out: its legs are cropped
uniform float u_alpha;
uniform int u_mode;      // 0 normal, 1 eye mask, 2 shadow, 3 coverage, 4 flat colour, 5 joint, 6 backdrop, 7 mote, 8 multiplier
uniform vec4 u_color;
out vec4 o;
void main() {
  if (u_mode == 5) { vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard; o = u_color; return; }
  if (u_mode == 4) { o = u_color; return; }
  if (u_mode == 7) {
    float radius = 2.0 * length(gl_PointCoord - 0.5);
    float glow = 0.24 * (1.0 - smoothstep(0.15, 1.0, radius));
    float core = 0.76 * (1.0 - smoothstep(0.0, 0.35, radius));
    o = u_color * (core + glow);
    return;
  }
  vec4 c = texture(u_tex, v_uv);
  if (u_mode == 6) {
    vec2 edge = v_clip * vec2(0.85, 0.65);
    float vignette = 1.0 - 0.14 * smoothstep(0.1, 1.0, dot(edge, edge));
    float floorShade = 1.0 - 0.23 * smoothstep(0.12, 1.0, -v_clip.y);
    o = vec4(c.rgb * u_color.rgb * vignette * floorShade, 1.0);
    return;
  }
  if (u_mode == 8) {   // how much of the light gets through (premultiplied: 1 where the layer is empty), on the neck only
    o = vec4(mix(vec3(1.0), vec3(1.0 - c.a) + c.rgb, texture(u_mask, gl_FragCoord.xy / u_res).b), 1.0);
    return;
  }
  if (u_mode == 1) c *= texture(u_mask, gl_FragCoord.xy / u_res).r;
  else if (u_mode == 2) c = u_color * (c.a * texture(u_mask, gl_FragCoord.xy / u_res).g);
  else if (u_mode == 3) { o = vec4(c.a); return; }
  o = c * (u_alpha * (1.0 - smoothstep(u_fade.x, u_fade.y, u_res.y - gl_FragCoord.y)));
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function makeProgram(gl) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (const n of ['u_shift', 'u_vscale', 'u_voff', 'u_psize', 'u_tex', 'u_mask', 'u_res', 'u_fade', 'u_alpha', 'u_mode', 'u_color']) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}
/** Loads through fetch + blob URL so the pixels stay readable (WebGL, getImageData) even in a sandboxed frame. */
async function loadImage(src) {
  const res = await fetch(src);
  if (!res.ok) throw new Error(tr('图片加载失败: ') + src + ' (' + res.status + ')');
  const url = URL.createObjectURL(await res.blob());
  try {
    return await new Promise((ok, bad) => {
      const im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error(tr('图片解码失败: ') + src)); im.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
}
function makeTexture(gl, source) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return t;
}
/** Which cells of an nx-by-ny grid over the image contain visible pixels (grown by one cell). */
function alphaCells(img, nx, ny) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, w, h).data, hit = new Uint8Array(nx * ny), col = new Uint16Array(w);
  for (let x = 0; x < w; x++) col[x] = Math.min(nx - 1, (x * nx / w) | 0);
  for (let y = 0; y < h; y++) {
    const rowCell = Math.min(ny - 1, (y * ny / h) | 0) * nx, row = y * w * 4 + 3;
    for (let x = 0; x < w; x++) if (d[row + x * 4] > 4) hit[rowCell + col[x]] = 1;
  }
  const keep = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let any = 0;
    for (let b = -1; b <= 1 && !any; b++) for (let a = -1; a <= 1; a++) {
      const x = i + a, y = j + b;
      if (x >= 0 && y >= 0 && x < nx && y < ny && hit[y * nx + x]) { any = 1; break; }
    }
    keep[j * nx + i] = any;
  }
  return keep;
}
/** Grid mesh over one or more rectangles (canvas px); each rectangle maps the whole texture.
 *  `keep` (optional) drops the empty cells; `lineStep` thins the wireframe of very dense grids. */
function makeMesh(gl, rects, nx, ny, keep, lineStep) {
  const per = (nx + 1) * (ny + 1), n = per * rects.length;
  const rest = new Float32Array(n * 2), uv = new Float32Array(n * 2);
  const tris = [], lins = [];
  const sx = lineStep ? lineStep[0] : 1, sy = lineStep ? lineStep[1] : 1;
  const on = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && (!keep || keep[j * nx + i]);
  let k = 0;
  rects.forEach((R, ri) => {
    const base = per * ri;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      rest[k] = R.x + R.w * i / nx; rest[k + 1] = R.y + R.h * j / ny; uv[k] = i / nx; uv[k + 1] = j / ny; k += 2;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!on(i, j)) continue;
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      tris.push(a, c, b, b, c, d);
    }
    for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) {
      const edge = on(i, j) !== on(i, j - 1);
      if ((on(i, j) || on(i, j - 1)) && (edge || j % sy === 0)) { const a = base + j * (nx + 1) + i; lins.push(a, a + 1); }
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) {
      const edge = on(i, j) !== on(i - 1, j);
      if ((on(i, j) || on(i - 1, j)) && (edge || i % sx === 0)) { const a = base + j * (nx + 1) + i; lins.push(a, a + nx + 1); }
    }
  });
  const tri = new Uint16Array(tris), lin = new Uint16Array(lins);
  const pos = new Float32Array(rest);
  const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
  const ubo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ubo); gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
  const vao = (idx) => {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ubo); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return v;
  };
  return { n, rest, pos, vbo, vaoT: vao(tri), vaoL: vao(lin), nT: tri.length, nL: lin.length };
}

// ---------------------------------------------------------------- springs
/** A point on a spring that trails its anchor (chest, hand). */
function makeUnit(f, z) { return { w: TAU * f, z, init: false, px: 0, py: 0, x: 0, y: 0, vx: 0, vy: 0, qx: 0, qy: 0 }; }
function stepUnit(u, X, Y, dt, steps) {
  if (!u.init) { u.x = u.px = X; u.y = u.py = Y; u.vx = u.vy = 0; u.init = true; }
  const h = dt / steps;
  for (let s = 1; s <= steps; s++) {
    const ax = lerp(u.px, X, s / steps), ay = lerp(u.py, Y, s / steps);
    u.vx += (-u.w * u.w * (u.x - ax) - 2 * u.z * u.w * u.vx) * h; u.x += u.vx * h;
    u.vy += (-u.w * u.w * (u.y - ay) - 2 * u.z * u.w * u.vy) * h; u.y += u.vy * h;
  }
  u.px = X; u.py = Y; u.qx = u.x - X; u.qy = u.y - Y;
}
/** Bone chains of one layer, from the joints the build step traced along each lock (root first). */
function makeChains(sk, cfg, seed) {
  return sk.chains.map((pts, ci) => {
    const n = pts.length - 1, F = () => new Float32Array(n + 1);
    const c = { n, rx: F(), ry: F(), dx: F(), dy: F(), len: F(), ang0: F(), dist: F(), w: F(), f: F(), total: 0,
      px: F(), py: F(), vx: F(), vy: F(), sx: F(), sy: F(), qx: F(), qy: F(), ca: new Float32Array(n), sa: new Float32Array(n),
      prx: 0, pry: 0, init: false, phase: seed * 1.9 + ci * 2.4 };
    for (let j = 0; j <= n; j++) { c.rx[j] = pts[j][0]; c.ry[j] = pts[j][1]; }
    for (let j = 1; j <= n; j++) {
      c.dx[j] = c.rx[j] - c.rx[j - 1]; c.dy[j] = c.ry[j] - c.ry[j - 1];
      c.len[j] = Math.hypot(c.dx[j], c.dy[j]); c.ang0[j] = Math.atan2(c.dy[j], c.dx[j]); c.dist[j] = c.dist[j - 1] + c.len[j];
    }
    c.total = c.dist[n];
    for (let j = 1; j <= n; j++) { c.w[j] = TAU * cfg.f0 / Math.sqrt(1 + c.dist[j] / cfg.D0); c.f[j] = cfg.rot * Math.exp(-c.dist[j] / cfg.rotD); }
    return c;
  });
}

// ---------------------------------------------------------------- main
async function main() {
  $('#info').textContent = tr('加载中…');
  const getJson = async (f) => { const r = await fetch(MODEL_DIR + f + VER); if (!r.ok) throw new Error(tr('加载失败: ') + f); return r.json(); };
  const [model, SK] = await Promise.all([getJson('model.json'), getJson('skin.json')]);
  const [W, H] = model.canvas;
  const BOT = H - 128, FADE0 = BOT - 160;        // the cropped legs fade out above the bottom edge, so a hop never shows the cut
  const canvas = $('#stage');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error(tr('这个浏览器不支持 WebGL2'));
  const prog = makeProgram(gl);

  const backgroundSelect = $('#bg'), backgroundStatus = $('#bg-status'), stageWrap = $('#stageWrap');
  UI.onChange(() => { if (backgroundStatus.textContent) backgroundStatus.textContent = tr('背景加载失败，已切回深色'); });
  const backdropMesh = makeMesh(gl, [{ x: 0, y: 0, w: 1, h: 1 }], 1, 1);
  const sceneCache = new Map();
  let activeScene = null;
  function loadScene(name) {
    const scene = SCENES.get(name);
    if (!scene) return Promise.resolve(null);
    if (!sceneCache.has(name)) {
      const pending = loadImage(`backgrounds/${name}.webp`).then((img) => ({
        ...scene, aspect: img.naturalWidth / img.naturalHeight, tex: makeTexture(gl, img), mesh: backdropMesh,
      })).catch((error) => {
        sceneCache.delete(name);
        throw error;
      });
      sceneCache.set(name, pending);
    }
    return sceneCache.get(name);
  }
  if (QUERY.has('bg') && [...backgroundSelect.options].some((o) => o.value === QUERY.get('bg'))) backgroundSelect.value = QUERY.get('bg');
  async function changeBackground() {
    const name = backgroundSelect.value;
    const isScene = SCENES.has(name);
    stageWrap.className = isScene ? 'bg-dark has-scene' : name;
    document.documentElement.classList.toggle('transparent', name === 'bg-none');     // nothing behind the figure: for layering in OBS
    backgroundStatus.textContent = '';
    activeScene = null;
    if (!isScene) return;
    try {
      const scene = await loadScene(name);
      if (backgroundSelect.value === name) activeScene = scene;
    } catch (error) {
      if (backgroundSelect.value !== name) return;
      console.warn('背景加载失败', error);
      backgroundSelect.value = stageWrap.className = 'bg-dark';
      backgroundStatus.textContent = tr('背景加载失败，已切回深色');
    }
  }
  backgroundSelect.addEventListener('change', changeBackground);
  void changeBackground();

  // ---- rig constants (measured by the build step)
  const F = model.face, KP = model.keypoints;
  const fcx = F.cx, fcy = F.cy, frx = F.rx, fry = F.ry, chinY = F.box[3];
  const neckY = KP.neck_base[1];
  const Nx = fcx, Ny = chinY + 16;                                           // head roll pivot (inside the neck)
  const waistY = KP.waist_center[1], hipX = KP.waist_center[0], hipY = waistY + 280;   // the upper body sways about the hips
  const chestY = (KP.left_breast_center[1] + KP.right_breast_center[1]) / 2;
  const E = model.eyes, BR = model.brows;
  const ZU = 0.30, ZUY = 0.22;                    // how far the whole head travels when it turns / nods
  const ZG_FACE = 0.55, ZB_FEAT = 0.02, ZG_FEAT = 0.62;
  const BROW_TURN = 15;                           // degrees the brows turn at browA = ±1
  // nodding: the face is flat (travels as one piece) below PITCH_FLAT and curves back to the crown over PITCH_CROWN (in face
  // half-heights); PITCH_SIDE = how much less the sides of the face travel; PITCH_KEY = the end that tips towards the viewer widens
  const PITCH_FLAT = -0.4, PITCH_CROWN = 0.75, PITCH_SIDE = 0.35, PITCH_KEY = 0.06;
  const HAIR_B = [-0.10, -0.10, 1.2], HAIR_F = [0.10, 0.48, 1.15];
  // looking up, the head turns rather than lifts: the shared travel is dropped and the depth parallax kept at this share, so the
  // chin rises about 22 px instead of 51 and the short neck the picture has is not pulled long (exposed as __rig.tune for tests)
  const TUNE = { upMove: 0, upDepth: 0.42 };

  // ---- layers
  const layers = {};
  let totalVerts = 0;
  await Promise.all(model.layers.map(async (L) => {
    const img = await loadImage(MODEL_DIR + L.file + VER);
    const step = (L.name === 'eye_white' || L.name === 'lash') ? [2, 4] : L.name === 'iris' ? [2, 2] : null;
    layers[L.name] = { ...L, tex: makeTexture(gl, img), mesh: makeMesh(gl, [L], L.nx, L.ny, alphaCells(img, L.nx, L.ny), step) };
  }));
  // blush: two soft pink patches on the cheeks, painted here
  {
    const c = document.createElement('canvas'); c.width = 160; c.height = 96;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(80, 48, 2, 80, 48, 78);
    gr.addColorStop(0, 'rgba(255,104,122,0.5)'); gr.addColorStop(0.35, 'rgba(255,108,126,0.36)');
    gr.addColorStop(0.7, 'rgba(255,116,132,0.12)'); gr.addColorStop(1, 'rgba(255,120,136,0)');
    g.save(); g.translate(80, 48); g.scale(1, 0.6); g.translate(-80, -48); g.fillStyle = gr; g.fillRect(0, -40, 160, 176); g.restore();
    const eh = E[0].y1 - E[0].y0, bw = 176, bh = 100;
    const rects = E.map((e, i) => ({ x: e.cx + (i ? 10 : -10) - bw / 2, y: e.y1 + eh * 0.72 - bh / 2, w: bw, h: bh }));
    layers.blush = { name: 'blush', tex: makeTexture(gl, c), mesh: makeMesh(gl, rects, 6, 4) };
  }

  /* Manga symbols, painted here on canvases that go with the head: the anger mark (fxAnger), a sweat drop (fxSweat), gloom
   * (fxGloom: lines hanging over the forehead, the upper face shaded), tears (fxTears: wet eyes, streams down the cheeks, flowing)
   * and the lines a strong blush is drawn with (blush above 0.55). Each shows at its parameter's strength. */
  function fxLayer(name, rects, cw, ch, paint, nx, ny) {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const g = c.getContext('2d');
    if (paint) paint(g, cw, ch);
    const L = { name, tex: makeTexture(gl, c), mesh: makeMesh(gl, rects, nx || 2, ny || 2), c, g, rects };
    layers[name] = L;
    return L;
  }
  const FXP = {                                   // where they go (model pixels): centres and sizes
    anger: { cx: 990, cy: 268, s: 76 },
    sweat: { cx: 724, cy: 318, w: 52, h: 78 },
    gloom: { x: 742, y: 250, w: 270, h: 215 },
    shade: { x: 690, y: 190, w: 372, h: 300 },
  };
  // the anger mark: four bent veins around a cross-shaped gap, red with a dark rim
  fxLayer('fx_anger', [{ x: FXP.anger.cx - FXP.anger.s / 2, y: FXP.anger.cy - FXP.anger.s / 2, w: FXP.anger.s, h: FXP.anger.s }], 192, 192, (g, W) => {
    const R = W * 0.42, C = W / 2;
    g.lineCap = 'round'; g.lineJoin = 'round';
    const vein = () => { g.beginPath(); g.moveTo(0.98 * R, 0.30 * R); g.quadraticCurveTo(0.26 * R, 0.26 * R, 0.30 * R, 0.98 * R); };
    for (const [w, col] of [[0.34, '#6e0b18'], [0.22, '#ff2f45'], [0.07, 'rgba(255,190,195,0.9)']]) {
      for (let q = 0; q < 4; q++) {
        g.save(); g.translate(C, C); g.rotate(q * Math.PI / 2);
        if (w < 0.1) g.translate(-0.03 * R, -0.03 * R);        // the shine sits towards the gap
        vein(); g.lineWidth = w * R; g.strokeStyle = col; g.stroke();
        g.restore();
      }
    }
  });
  // a sweat drop: pointed top, round bottom, light blue with a dark blue rim and a white shine
  fxLayer('fx_sweat', [{ x: FXP.sweat.cx - FXP.sweat.w / 2, y: FXP.sweat.cy - FXP.sweat.h / 2, w: FXP.sweat.w, h: FXP.sweat.h }], 112, 168, (g, W, H) => {
    const cx = W / 2, top = H * 0.05, r = W * 0.37, cy = H - r - H * 0.06, mid = top + (cy - top) * 0.45;
    g.beginPath(); g.moveTo(cx, top);
    g.bezierCurveTo(cx + r * 0.3, mid, cx + r, cy - r * 0.6, cx + r, cy);
    g.arc(cx, cy, r, 0, Math.PI);
    g.bezierCurveTo(cx - r, cy - r * 0.6, cx - r * 0.3, mid, cx, top);
    g.closePath();
    const gr = g.createLinearGradient(0, top, 0, cy + r);
    gr.addColorStop(0, 'rgba(232,248,255,0.96)'); gr.addColorStop(1, 'rgba(128,200,246,0.96)');
    g.fillStyle = gr; g.fill();
    g.lineWidth = W * 0.055; g.strokeStyle = 'rgba(38,92,168,0.95)'; g.stroke();
    g.beginPath(); g.ellipse(cx - r * 0.4, cy - r * 0.2, r * 0.15, r * 0.34, 0.35, 0, 2 * Math.PI); g.fillStyle = 'rgba(255,255,255,0.95)'; g.fill();
  });
  // gloom: lines hanging from above, heavy at the top and fading out down the face; a pale rim keeps them apart from the dark hair
  fxLayer('fx_gloom', [{ x: FXP.gloom.x, y: FXP.gloom.y, w: FXP.gloom.w, h: FXP.gloom.h }], 540, 430, (g, W, H) => {
    const n = 8;
    for (let i = 0; i < n; i++) {
      const x = W * (0.06 + 0.88 * i / (n - 1)) + ((i * 7) % 5 - 2) * 7, len = H * (0.5 + 0.45 * (((i * 37) % 11) / 10)), w0 = W * 0.011;
      const line = (w, col0, col1) => {
        const gr = g.createLinearGradient(0, 0, 0, len);
        gr.addColorStop(0, col0); gr.addColorStop(0.65, col1); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.beginPath(); g.moveTo(x - w, 0); g.lineTo(x + w, 0); g.lineTo(x + w * 0.35, len); g.lineTo(x - w * 0.35, len); g.closePath();
        g.fillStyle = gr; g.fill();
      };
      line(w0 + 3, 'rgba(225,215,255,0.55)', 'rgba(225,215,255,0.4)');
      line(w0, 'rgba(46,28,98,0.95)', 'rgba(46,28,98,0.8)');
    }
  });
  // its shade: dark at the top of the face, gone by the cheeks (drawn on the face only, under the hair)
  fxLayer('fx_shade', [{ x: FXP.shade.x, y: FXP.shade.y, w: FXP.shade.w, h: FXP.shade.h }], 64, 64, (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.75)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  });
  // wet eyes: a light blue sheen rising from the lower lid, a bright line on it and two glints; on the eye whites' patch, with
  // their lids (deform.eye), masked by them
  {
    const W0 = layers.eye_white, SC = 2;
    fxLayer('fx_pool', [{ x: W0.x, y: W0.y, w: W0.w, h: W0.h }], W0.w * SC, W0.h * SC, (g) => {
      g.scale(SC, SC); g.translate(-W0.x, -W0.y);
      for (const e of E) {
        const n = e.bot.length, X = (k) => e.x0 + k;
        const band = (dy) => { g.beginPath(); for (let k = 0; k < n; k++) { const y = e.bot[k] + dy; if (k) g.lineTo(X(k), y); else g.moveTo(X(k), y); } };
        g.save();
        band(-15); for (let k = n - 1; k >= 0; k--) g.lineTo(X(k), e.bot[k] + 2); g.closePath();
        const gr = g.createLinearGradient(0, e.y1 - 22, 0, e.y1);
        gr.addColorStop(0, 'rgba(150,210,255,0)'); gr.addColorStop(0.6, 'rgba(160,215,255,0.45)'); gr.addColorStop(1, 'rgba(200,235,255,0.75)');
        g.fillStyle = gr; g.fill();
        band(-4); g.lineWidth = 1.6; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.stroke();
        for (const [f, rr] of [[0.35, 2.6], [0.62, 1.8]]) {
          const k = Math.round(f * (n - 1));
          g.beginPath(); g.arc(X(k), e.bot[k] - 7, rr, 0, 2 * Math.PI); g.fillStyle = 'rgba(255,255,255,0.95)'; g.fill();
        }
        g.restore();
      }
    }, W0.nx, W0.ny);
  }
  // tears down the cheeks: one stream drawn again every frame while it shows (the glints run down it), used for both sides
  const STREAM = { w: 20, h: 120, at: 0.4 };       // model pixels; where along the lower lid it starts, from the outer corner
  fxLayer('fx_stream', E.map((e) => {
    const n = e.bot.length, k = Math.round((e.cx < fcx ? STREAM.at : 1 - STREAM.at) * (n - 1));
    return { x: e.x0 + k - STREAM.w / 2, y: e.bot[k] - 6, w: STREAM.w, h: STREAM.h };
  }), 48, 288, null, 2, 8);
  function paintStream(t) {
    const L = layers.fx_stream, g = L.g, W = L.c.width, H = L.c.height;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
    const xs = (y) => W / 2 + W * 0.08 * Math.sin(y / H * 7 + 0.5) * (y / H), ws = (y) => W * (0.06 + 0.07 * Math.min(1, y / H / 0.4));
    const end = H * 0.9;
    g.beginPath();
    for (let y = 0; y <= end; y += 4) g.lineTo(xs(y) + ws(y), y);
    g.arc(xs(end), end, ws(end), 0, Math.PI);
    for (let y = end; y >= 0; y -= 4) g.lineTo(xs(y) - ws(y), y);
    g.closePath();
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, 'rgba(175,225,255,0.35)'); gr.addColorStop(0.15, 'rgba(165,218,255,0.62)'); gr.addColorStop(1, 'rgba(150,210,255,0.55)');
    g.fillStyle = gr; g.fill();
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(70,140,210,0.6)'; g.stroke();
    g.beginPath(); for (let y = 6; y <= end; y += 4) g.lineTo(xs(y) - ws(y) * 0.4, y); g.lineWidth = 1.3; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.stroke();
    for (let j = 0; j < 3; j++) {                 // glints running down
      const y = ((t * 0.55 + j / 3) % 1) * end;
      g.beginPath(); g.ellipse(xs(y) - ws(y) * 0.15, y, ws(y) * 0.4, H * 0.03, 0, 0, 2 * Math.PI); g.fillStyle = 'rgba(255,255,255,0.85)'; g.fill();
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, L.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, L.c);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  paintStream(0);
  // where the brows say something, the fringe over them is drawn see-through, as drawn brows often are: a soft patch of skin
  // under each brow (made from the brow drawing, thickened and blurred), over the hair and under the see-through brow, with it
  {
    const B = layers.brow, img = await loadImage(MODEL_DIR + B.file + VER);
    fxLayer('fx_browskin', [{ x: B.x, y: B.y, w: B.w, h: B.h }], B.w, B.h, (g, W, H) => {
      g.filter = 'blur(4px)';
      for (let r = 0; r < 3; r++) for (const [dx, dy] of [[0, 0], [0, -4], [0, 4], [-5, 0], [5, 0]]) g.drawImage(img, dx, dy, W, H);
      g.filter = 'none';
      g.globalCompositeOperation = 'source-in'; g.fillStyle = 'rgb(255,239,226)'; g.fillRect(0, 0, W, H);
    }, B.nx, B.ny);
  }
  // a strong blush is drawn with short slanted lines over it (on the blush's patches)
  fxLayer('fx_blush', E.map((e, i) => ({ x: e.cx + (i ? 10 : -10) - 88, y: e.y1 + (E[0].y1 - E[0].y0) * 0.72 - 50, w: 176, h: 100 })), 176, 100, (g, W, H) => {
    g.lineCap = 'round'; g.strokeStyle = 'rgba(218,72,98,0.72)'; g.lineWidth = 2.1;
    for (const f of [0.38, 0.5, 0.62]) { g.beginPath(); g.moveTo(W * f - 5, H * 0.62); g.lineTo(W * f + 5, H * 0.4); g.stroke(); }
  }, 4, 4);
  const mouthLayers = model.mouths.map((n) => layers['mouth_' + n]);
  // where each mouth drawing sits in that list (a model built before the i / u / e drawings existed shows the nearest one),
  // and how open each is: 0 shut, 1 a little, 2 wide (where the hysteresis in mouthLevel starts from)
  const MI = {};
  model.mouths.forEach((n, i) => { MI[n] = i; });
  for (const [n, alt] of [['i', 'half'], ['u', 'o'], ['e', 'a']]) if (MI[n] === undefined) MI[n] = MI[alt];
  const MOUTH_LV = model.mouths.map((n) => ({ closed: 0, half: 1, i: 1, u: 1 })[n] ?? 2);
  // the live mouth: drawn at 4x into a texture on the same patch (face_base has bare skin there), again whenever its shape changes
  const live = MOUTH_LIVE ? (() => {
    const R = model.layers.find((l) => l.name === 'mouth_closed'), S = 4;
    const c = document.createElement('canvas'); c.width = LiveMouth.PW * S; c.height = LiveMouth.PH * S;
    const L = { name: 'mouth_live', x: R.x, y: R.y, w: R.w, h: R.h, tex: makeTexture(gl, c), mesh: makeMesh(gl, [R], R.nx, R.ny) };
    layers.mouth_live = L;
    return { L, c, g: c.getContext('2d'), S, F: LiveMouth.blank(), u: 0, r: 0, d: 0, h: 0, f: 0, drawn: '', gap: 0 };
  })() : null;
  const lidLayers = [[layers.eyeL_closed, layers.eyeL_smile], [layers.eyeR_closed, layers.eyeR_smile]];
  /* A shut eye shows one of its two drawings at a time, the calm line or the smiling arc (as the mouth shows one drawing).
   * Mixed by eyeSmile, a half smile showed both lid lines, one through the other ("笑的时候眼皮似乎有点闪现重影"): each
   * drawing covers the whole open eye, so a mix of the two is the only way two lid lines show. The arc is taken above
   * eyeSmile 0.6 and left below 0.4 (no flicker at a threshold); while a shut drawing shows a swap takes 60 ms, with both eyes
   * open it is made at once. The open eye shuts onto the line of the drawing taken (blinkY). */
  const lidSm = { pick: 0, mix: 0 };
  function lidPick(dt) {
    if (P.eyeSmile > 0.6) lidSm.pick = 1; else if (P.eyeSmile < 0.4) lidSm.pick = 0;
    const d = lidSm.pick - lidSm.mix, s = dt / 0.06;
    lidSm.mix = Math.min(P.eyeL, P.eyeR) >= 0.2 || Math.abs(d) <= s ? lidSm.pick : lidSm.mix + Math.sign(d) * s;
  }
  for (const k in layers) totalVerts += layers[k].mesh.n;

  // ---- mask target (R: eye whites, G: face, B: neck)
  const maskTex = gl.createTexture(), maskFbo = gl.createFramebuffer();
  function allocMask() {
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, maskTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---- state
  const base = {}, P = {}, exprCur = {}, off = {};
  for (const p of PARAMS) { base[p.id] = p.def; P[p.id] = p.def; exprCur[p.id] = 0; off[p.id] = 0; }
  const toggles = { blink: true, idle: true, follow: true, shadow: true, mesh: false, bones: false };
  let exprName = '通常';
  const motions = [];
  let T = 0;                                   // simulation time (s)
  let demoT = -1;
  const hop = { phase: 0, t: 0, y: 0, v: 0, nod: 0, nodV: 0 };
  const blink = { next: 1.8, t0: -1, v: 1 };
  // the mouth drawing on show (its place in model.mouths), how long it has been, and the weights the drawings are drawn with;
  // the lip shape of the syllable (closed, pout, plain, wide, round, happy), how long the mouth has been open, the corrections
  // made since it opened, and a different shape the camera shows (and for how long)
  let voxW = 0, voxEase = 0.02, uTau = 0.03;     // how much the voice gives the lip shape now (track.js vw), how quickly it is eased; the opening's easing
  const mouthSel = { cur: MI.closed, since: 1, w: new Float32Array(mouthLayers.length), fam: 'closed', openT: 0, fixes: 0, pend: '', pendT: 0 };
  mouthSel.w[MI.closed] = 1;
  const sac = { gx: 0, gy: 0, next: 1.0 };
  const fol = { ax: 0, ay: 0, gx: 0, gy: 0 };
  const ptr = { x: 0, y: 0, active: false, last: -99, down: false };
  const view = { zoom: 1, panX: 0, panY: 0, S: 1, OX: 0, OY: 0, s0: 1, stageW: 1, stageH: 1, fixed: null, frame: null, frameName: 'full' };
  const capture = { block: false, offlineFace: false, w: 0, renderInterval: 0 };      // block: the scripted showcase ignores the camera
  let hidden = null;                   // names of layers a snapshot leaves out (__rig.snapshot, o.hide)
  let rngState = 12345;
  const rnd = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 4294967296; };

  const units = { chestL: makeUnit(3.0, 0.30), chestR: makeUnit(3.15, 0.29), hand: makeUnit(2.2, 0.35) };
  const HP = model.hand.pivot, HA = model.hand.axis;
  const roots = { chestL: KP.left_breast_center, chestR: KP.right_breast_center, hand: HP };
  const chestK = 1 / (2 * Math.pow(model.breast_radius * 0.8, 2));
  const chest = [{ x: roots.chestL[0], y: roots.chestL[1], ox: 0, oy: 0 }, { x: roots.chestR[0], y: roots.chestR[1], ox: 0, oy: 0 }];

  // ---- per-frame derived values shared by the deformers
  let sYaw = 0, cYaw = 1, sPitch = 0, cPitch = 1, sRoll = 0, cRoll = 1, rollA = 0, headOffX = 0, headOffY = 0;
  let sway = 0, lean = 0, breathV = 0, breathPx = 0, windNow = 0, handA = 0, handC = 1, handS = 0;
  let ox = 0, oy = 0, bdx = 0, bdy = 0;

  /** Body: the upper half sways and leans about the hips, the chest rises with the breath; a hop lifts everything. */
  function bodyD(x, y) {
    const wU = smooth(hipY + 150, neckY, y);
    const a = lean * wU, rx = x - hipX, ry = y - hipY, ca = Math.cos(a), sa = Math.sin(a);
    const wB = smooth(waistY, chestY, y);
    bdx = sway * Math.pow(wU, 1.3) + (rx * ca - ry * sa - rx) + rx * 0.004 * breathV * wB;
    bdy = (rx * sa + ry * ca - ry) - breathPx * wB + hop.y;
  }
  /** Where a point of the body layer goes before any cloth swings: body, chest bounce, and the raised hand turning at its wrist. */
  function bodyBase(x, y) {
    bodyD(x, y);
    const c0 = chest[0], c1 = chest[1];
    let ex = x - c0.x, ey = y - c0.y; const w0 = Math.exp(-(ex * ex + ey * ey) * chestK);
    ex = x - c1.x; ey = y - c1.y; const w1 = Math.exp(-(ex * ex + ey * ey) * chestK);
    let dx = bdx + c0.ox * w0 + c1.ox * w1, dy = bdy + c0.oy * w0 + c1.oy * w1;
    const hx = x - HP[0], hy = y - HP[1], al = hx * HA[0] + hy * HA[1];
    if (al > -30 && al < 470) {
      const w = smooth(-30, 60, al) * (1 - smooth(380, 470, al)) * (1 - smooth(170, 230, Math.abs(hx * HA[1] - hy * HA[0])));
      if (w > 0) { dx += (hx * (handC - 1) - hy * handS) * w; dy += (hx * handS + hy * (handC - 1)) * w; }
    }
    ox = x + dx; oy = y + dy;
  }
  /** Pseudo-3D head: the whole head travels a little, and every point travels further the closer it is to the viewer.
   *  Turning (yaw): the head is round from side to side, so the middle of the face travels and the outline stays.
   *  Nodding (pitch): from the brows down to the chin the face is one upright surface, so it travels as a whole and the chin
   *  goes with the mouth; only the cranium above it curves back, and the sides (jaw corners, ears) sit a little further back.
   *  Looking up keeps only part of that travel (TUNE): the picture has a short neck, so a chin that lifts as far as it drops
   *  pulls the neck out long.
   *  Hair that hangs below the chin just rides along with the head. */
  function headT(x, y, zB, zG, rs) {
    const u = (x - fcx) / (frx * rs), v = (y - fcy) / (fry * rs);
    const uu = clamp(u, -1.25, 1.25), vv = clamp(v, -1.25, 1.25), u2 = Math.min(1, u * u);
    const bx = Math.max(0, 1 - u * u) * (1 - 0.2 * Math.min(1, v * v));
    const tc = clamp((PITCH_FLAT - v) / PITCH_CROWN, 0, 1);
    const by = (1 - tc * tc) * (1 - smooth(1.05, 1.6, v)) * (1 - PITCH_SIDE * u2);
    const px = x + frx * (sYaw * (ZU + zB + zG * bx) + uu * (cYaw - 1) * 0.9) + (x - fcx) * PITCH_KEY * sPitch * vv;
    const up = sPitch > 0;
    const py = y - fry * sPitch * (ZUY * (up ? TUNE.upMove : 1) + (zB + zG * by) * (up ? TUNE.upDepth : 1)) + vv * fry * (cPitch - 1) * 0.9;
    const dx = px - Nx, dy = py - Ny;
    ox = Nx + dx * cRoll - dy * sRoll + headOffX;
    oy = Ny + dx * sRoll + dy * cRoll + headOffY;
  }
  /** Eyelid motion for one column of an eye. The opening [top, bot] closes onto the line where the drawn closed lid sits
   *  (a calm line, or a raised arc when smiling): by smile while open, by shutSmile (the drawing taken, lidSm) near shut.
   *  The upper lid is slanted by lidAngle (+ lower towards the nose: a glare; - lower towards the outer corner: sad, droopy
   *  eyes) and lifted by eyeWide, both on the open part of the eye only (a shut eye is the drawing). */
  function blinkY(e, x, y, open, smile, shutSmile) {
    const k = x - e.x0, n = e.top.length;
    if (k <= 0 || k >= n - 1) return y;
    const i = k | 0, f = k - i;
    const top = e.top[i] * (1 - f) + e.top[i + 1] * f, bot = e.bot[i] * (1 - f) + e.bot[i + 1] * f;
    const gap = bot - top;
    if (gap < 0.05) return y;
    const mc = e.meetC[i] * (1 - f) + e.meetC[i + 1] * f, ms = e.meetS[i] * (1 - f) + e.meetS[i + 1] * f;
    const c = 1 - open, sm = smile + (shutSmile - smile) * smooth(0.6, 0.95, c);
    const meet = clamp(mc + (ms - mc) * sm, top, bot);
    const q = k / (n - 1), inner = e.cx < fcx ? q : 1 - q, la = P.lidAngle;   // inner: 0 at the outer corner, 1 at the one by the nose
    const sl = (la > 0 ? 0.42 * la * Math.pow(inner, 1.4) : -0.34 * la * Math.pow(1 - inner, 1.4)) - 0.16 * P.eyeWide;
    const up = top + (meet - top) * clamp(c + (1 - c) * sl, -0.3, 1);                                // upper lid
    const lo = bot - (bot - meet) * clamp(c + 0.3 * smile + (1 - c) * 0.16 * Math.max(0, la), 0, 1); // lower lid
    if (y <= top) return y + (up - top) * (1 - smooth(14, 52, top - y));
    if (y < bot) return up + (y - top) * (lo - up) / gap;
    return y - (bot - lo) * (1 - smooth(8, 46, y - bot));
  }

  // ---- bone chains
  const sets = {};
  const anchors = {
    back_hair: (x, y) => headT(x, y, HAIR_B[0], HAIR_B[1], HAIR_B[2]),
    front_hair: (x, y) => headT(x, y, HAIR_F[0], HAIR_F[1], HAIR_F[2]),
    ribbon: (x, y) => headT(x, y, HAIR_F[0], HAIR_F[1], HAIR_F[2]),
    earrings: (x, y) => headT(x, y, 0, ZG_FACE, 1),
    body: bodyBase,
  };
  let totalBones = 0, totalChains = 0;
  Object.keys(CHAIN_CFG).forEach((name, si) => {
    const sk = SK[name], m = layers[name].mesh;
    if (!sk || sk.a.length !== m.n) throw new Error(tr('绑定数据和网格对不上: ') + name);
    const set = { name, cfg: CHAIN_CFG[name], anchor: anchors[name], chains: makeChains(sk, CHAIN_CFG[name], si),
      a: Float32Array.from(sk.a), c0: Uint8Array.from(sk.c0), c1: Uint8Array.from(sk.c1), w1: Float32Array.from(sk.w1),
      s0: Float32Array.from(sk.s0), s1: Float32Array.from(sk.s1) };
    sets[name] = set; totalChains += set.chains.length;
    for (const c of set.chains) totalBones += c.n;
  });
  UI.bind($('#info'), '{layers} 层 · {vertices} 顶点 · {chains} 条骨骼链', 'textContent',
    { layers: model.layers.length, vertices: totalVerts, chains: totalChains });

  /** One frame of the pendulum chains of a layer. The root rides on the anchor; every other joint is pulled towards where
   *  it hangs at rest below the joint above it, keeps its distance to that joint, and trails behind when the anchor moves. */
  function stepSet(set, dt, steps) {
    const cfg = set.cfg, anchor = set.anchor, h = dt / steps, str = P[cfg.str], wind = windNow * cfg.wind;
    for (const c of set.chains) {
      const n = c.n, inSign = cfg.inDev === undefined ? 0 : (c.rx[0] < fcx ? -1 : 1);            // the turn that swings a hanging bone towards the face
      for (let j = 0; j <= n; j++) { anchor(c.rx[j], c.ry[j]); c.sx[j] = ox; c.sy[j] = oy; }      // where the joints are if the lock is stiff
      if (!c.init) { c.px.set(c.sx); c.py.set(c.sy); c.vx.fill(0); c.vy.fill(0); c.prx = c.sx[0]; c.pry = c.sy[0]; c.init = true; }
      const X = c.sx[0], Y = c.sy[0];
      for (let s = 1; s <= steps; s++) {
        const k = s / steps, nx = lerp(c.prx, X, k), ny = lerp(c.pry, Y, k);
        const dxr = nx - c.px[0], dyr = ny - c.py[0];
        c.px[0] = nx; c.py[0] = ny;
        const shx = (1 - cfg.kx) * dxr, shy = (1 - cfg.ky) * dyr;        // the share of the anchor's travel the lock simply rides along with
        let pvx = cfg.kx * dxr / h, pvy = cfg.ky * dyr / h, dev = 0;
        for (let j = 1; j <= n; j++) {
          const x = c.px[j] + shx, y = c.py[j] + shy, f = c.f[j], L = c.len[j];
          const tdx = c.dx[j] + (c.sx[j] - c.sx[j - 1] - c.dx[j]) * f, tdy = c.dy[j] + (c.sy[j] - c.sy[j - 1] - c.dy[j]) * f;
          const At = Math.atan2(tdy, tdx) + cfg.inh * dev;
          const tx = c.px[j - 1] + L * Math.cos(At), ty = c.py[j - 1] + L * Math.sin(At);
          const w = c.w[j], dmp = 2 * cfg.zeta * w;
          const ph = c.phase + 2.9 * T - 0.0105 * c.dist[j];
          const gust = wind * w * w * L * (0.55 + 0.75 * c.dist[j] / c.total) * (1 + 0.5 * Math.sin(ph) + 0.25 * Math.sin(2.3 * ph + 1.3));
          c.vx[j] += (w * w * (tx - x) - dmp * (c.vx[j] - pvx) - cfg.drag * c.vx[j] + gust) * h;
          c.vy[j] += (w * w * (ty - y) - dmp * (c.vy[j] - pvy) - cfg.drag * c.vy[j] - 0.12 * gust) * h;
          let qx = x + c.vx[j] * h, qy = y + c.vy[j] * h;
          let ang = Math.atan2(qy - c.py[j - 1], qx - c.px[j - 1]) - At;
          ang -= TAU * Math.round(ang / TAU);
          let lo = -cfg.maxDev, hi = cfg.maxDev;
          if (inSign) { if (inSign * Math.sin(At) > 0) hi = cfg.inDev; else lo = -cfg.inDev; }
          ang = clamp(ang, lo, hi);
          qx = c.px[j - 1] + L * Math.cos(At + ang); qy = c.py[j - 1] + L * Math.sin(At + ang);   // a bone never stretches
          c.vx[j] = (qx - x) / h; c.vy[j] = (qy - y) / h;
          c.px[j] = qx; c.py[j] = qy;
          pvx = c.vx[j]; pvy = c.vy[j]; dev = cfg.inh * dev + ang;
        }
      }
      c.prx = X; c.pry = Y;
      for (let j = 0; j <= n; j++) { c.qx[j] = c.sx[j] + (c.px[j] - c.sx[j]) * str; c.qy[j] = c.sy[j] + (c.py[j] - c.sy[j]) * str; }
      for (let k = 0; k < n; k++) {
        const a = Math.atan2(c.qy[k + 1] - c.qy[k], c.qx[k + 1] - c.qx[k]) - c.ang0[k + 1];
        c.ca[k] = Math.cos(a); c.sa[k] = Math.sin(a);
      }
    }
  }
  /** A rest point carried rigidly by the bone at chain coordinate s (blended with the next bone around each joint). */
  let cpx = 0, cpy = 0;
  function chainPoint(c, s, x, y) {
    let k = s | 0; if (k > c.n - 1) k = c.n - 1;
    const t = s - k;
    let dx = x - c.rx[k], dy = y - c.ry[k];
    cpx = c.qx[k] + dx * c.ca[k] - dy * c.sa[k]; cpy = c.qy[k] + dx * c.sa[k] + dy * c.ca[k];
    let m = -1, w = 0;
    if (t < 0.5 && k > 0) { m = k - 1; w = 0.5 - t; } else if (t > 0.5 && k < c.n - 1) { m = k + 1; w = t - 0.5; }
    if (m >= 0) {
      dx = x - c.rx[m]; dy = y - c.ry[m];
      cpx += (c.qx[m] + dx * c.ca[m] - dy * c.sa[m] - cpx) * w; cpy += (c.qy[m] + dx * c.sa[m] + dy * c.ca[m] - cpy) * w;
    }
  }
  function skinLayer(name) {
    const set = sets[name], m = layers[name].mesh, r = m.rest, p = m.pos, anchor = set.anchor, ch = set.chains;
    for (let i = 0, v = 0; i < r.length; i += 2, v++) {
      const x = r[i], y = r[i + 1], a = set.a[v];
      anchor(x, y);
      if (a > 0.002) {
        chainPoint(ch[set.c0[v]], set.s0[v], x, y);
        let qx = cpx, qy = cpy;
        const w1 = set.w1[v];
        if (w1 > 0) { chainPoint(ch[set.c1[v]], set.s1[v], x, y); qx += (cpx - qx) * w1; qy += (cpy - qy) * w1; }
        ox += (qx - ox) * a; oy += (qy - oy) * a;
      }
      p[i] = ox; p[i + 1] = oy;
    }
  }

  const deform = {
    face(m) {
      const r = m.rest, p = m.pos;
      for (let i = 0; i < r.length; i += 2) { headT(r[i], r[i + 1], 0, ZG_FACE, 1); p[i] = ox; p[i + 1] = oy; }
    },
    surface(m) {
      const r = m.rest, p = m.pos;
      for (let i = 0; i < r.length; i += 2) { headT(r[i], r[i + 1], ZB_FEAT, ZG_FEAT, 1); p[i] = ox; p[i + 1] = oy; }
    },
    eye(m) {
      const r = m.rest, p = m.pos;
      for (let i = 0; i < r.length; i += 2) {
        const x = r[i], y = r[i + 1], left = x < fcx;
        headT(x, blinkY(left ? E[0] : E[1], x, y, left ? P.eyeL : P.eyeR, P.eyeSmile, lidSm.mix), ZB_FEAT, ZG_FEAT, 1);
        p[i] = ox; p[i + 1] = oy;
      }
    },
    iris(m) {
      const r = m.rest, p = m.pos, gx = P.gazeX * 8.5, gy = -P.gazeY * 6, s = P.pupil;
      for (let i = 0; i < r.length; i += 2) {
        const x = r[i], y = r[i + 1], c = E[x < fcx ? 0 : 1].iris;
        headT(c.cx + (x - c.cx) * s + gx, c.cy + (y - c.cy) * s + gy, ZB_FEAT, ZG_FEAT, 1); p[i] = ox; p[i + 1] = oy;
      }
    },
    /** The neck (a layer of its own behind the body; a model built before it had none) stays with the body; its top goes
     *  on behind the face, lit, for a head that goes up. The shadow the jaw casts on it is another layer (neck_shade),
     *  which goes with the head as the face does and is drawn as a multiplier on the neck only (draw). */
    neck(m) {
      const r = m.rest, p = m.pos;
      for (let i = 0; i < r.length; i += 2) { bodyBase(r[i], r[i + 1]); p[i] = ox; p[i + 1] = oy; }
    },
    /** The brows: up and down (browY, and browDY for one of them), turned (browA: + the inner ends down, angry; - up, troubled)
     *  about a point towards the outer end, so that the inner end does most of the moving as drawn brows do, and drawn together
     *  (browIn: the inner ends towards the nose and a little down, a frown). */
    brow(m) {
      const r = m.rest, p = m.pos;
      for (let i = 0; i < r.length; i += 2) {
        const x = r[i], y = r[i + 1], s = x < fcx ? 0 : 1, b = BR[s], hw = (b.box[2] - b.box[0]) / 2, inw = s ? -1 : 1;   // inw: towards the nose
        const lift = P.browY + (s ? Math.max(0, -P.browDY) : Math.max(0, P.browDY));
        const a = P.browA * BROW_TURN * DEG * inw, ca = Math.cos(a), sa = Math.sin(a);
        const px = b.cx - inw * 0.35 * hw, rx = x - px, ry = y - b.cy;
        const pull = P.browIn * smooth(-0.6, 1, clamp((x - b.cx) * inw / hw, -1, 1));
        headT(px + rx * ca - ry * sa + inw * 7 * pull, b.cy + rx * sa + ry * ca - 10 * lift + 2.5 * pull, ZB_FEAT, ZG_FEAT, 1);
        p[i] = ox; p[i + 1] = oy;
      }
    },
  };

  // ---------------------------------------------------------------- parameters
  function startMotion(name) {
    const m = MOTIONS[name];
    if (m.hop) { if (hop.phase === 0 || hop.phase === 4) { hop.phase = 1; hop.t = 0; } return; }
    if (m.demo) { demoT = demoT < 0 ? 0 : -1; if (demoT < 0) { exprName = '通常'; demoMesh = false; } syncButtons(); return; }
    motions.push({ name, t0: T, dur: m.dur, fn: m.fn });
  }
  /** A hop is a rigid up-and-down of the whole figure: a small dip, a push, free flight, and legs that give on landing. */
  function stepHop(dt) {
    const n = Math.max(1, Math.ceil(dt * 480)), h = dt / n;
    for (let i = 0; i < n; i++) {
      let a = 0;
      if (hop.phase === 1) { a = -1400 * (hop.y - 10) - 75 * hop.v; hop.t += h; if (hop.t >= 0.13) { hop.phase = 2; hop.t = 0; } }
      else if (hop.phase === 2) { a = -860 / 0.06; hop.t += h; if (hop.t >= 0.06) hop.phase = 3; }
      else if (hop.phase === 3) { a = 4200; if (hop.y >= 0 && hop.v > 0) hop.phase = 4; }
      else if (hop.phase === 4) {
        a = -324 * hop.y - 36 * hop.v;
        if (Math.abs(hop.y) < 0.15 && Math.abs(hop.v) < 3) { hop.phase = 0; hop.y = 0; hop.v = 0; a = 0; }
      }
      hop.v += a * h; hop.y += hop.v * h;
      hop.nodV += (-225 * hop.nod - 16.5 * hop.nodV + 0.16 * a) * h; hop.nod += hop.nodV * h;     // the head gives a little
    }
  }
  // scripted showcase: head sweep, expressions, talking, hops, wind, then the same rig with its mesh and bones shown
  const DEMO_LEN = 33.4;
  const DEMO = [
    [9.2, () => { exprName = '开心'; }], [10.7, () => { exprName = '俏皮'; }], [12.1, () => { exprName = '惊讶'; }],
    [13.5, () => { exprName = '温柔'; }], [14.7, () => { exprName = '通常'; }], [15.2, () => startMotion('说话')],
    [19.9, () => startMotion('跳一下')], [21.3, () => startMotion('跳一下')], [23.3, () => startMotion('微风')],
    [30.6, () => startMotion('跳一下')], [DEMO_LEN, () => { demoT = -1; }],
  ];
  let demoIdx = 0, demoMesh = false;
  function demoStep(dt, o) {
    if (demoT === 0) demoIdx = 0;
    const t = demoT;
    const a = smooth(3.0, 3.3, t) * (1 - smooth(6.3, 6.6, t));            // look right, then left
    o.angleX += 26 * Math.sin((t - 3.0) * TAU / 3.6) * a; o.gazeX += 0.8 * Math.sin((t - 3.0) * TAU / 3.6) * a;
    o.bodyX += 3 * Math.sin((t - 3.0) * TAU / 3.6) * a;
    const b = smooth(6.6, 6.9, t) * (1 - smooth(8.1, 8.4, t));            // up, then down
    o.angleY += 18 * Math.sin((t - 6.6) * TAU / 1.8) * b; o.gazeY += 0.7 * Math.sin((t - 6.6) * TAU / 1.8) * b;
    const m = smooth(28.6, 29.0, t) * (1 - smooth(32.6, 33.0, t));        // mesh view: sweep again in a breeze
    o.angleX += 22 * Math.sin((t - 28.6) * TAU / 2.6) * m; o.angleZ += 6 * Math.sin((t - 28.6) * TAU / 3.9) * m;
    o.bodyX += 4 * Math.sin((t - 28.6) * TAU / 2.6) * m; o.wind += 0.5 * m;
    demoMesh = t >= 28.4 && t < 33.0;
    while (demoIdx < DEMO.length && DEMO[demoIdx][0] <= t) { DEMO[demoIdx][1](); demoIdx++; syncButtons(); }
    if (demoT >= 0) demoT += dt; else demoMesh = false;
  }

  function updateParams(dt) {
    for (const p of PARAMS) off[p.id] = 0;
    // expression (smoothed)
    const ex = EXPRESSIONS[exprName], kE = 1 - Math.exp(-dt * 9);
    for (const p of PARAMS) { exprCur[p.id] += ((ex[p.id] || 0) - exprCur[p.id]) * kE; off[p.id] += exprCur[p.id]; }
    // scripted demo and one-shot motions
    if (demoT >= 0) demoStep(dt, off);
    for (let i = motions.length - 1; i >= 0; i--) {
      const m = motions[i], u = (T - m.t0) / m.dur;
      if (u >= 1) motions.splice(i, 1); else m.fn(u, T - m.t0, off);
    }
    // face capture: tw = how much the camera is being followed (it fades when the face is lost)
    const fd = FD && !capture.block ? FD.update(dt, capture.offlineFace) : null, tw = fd ? fd.w : 0;
    capture.w = tw;
    capture.renderInterval = fd ? fd.renderInterval : 0;
    if (fd) {
      // During capture the lips belong to the performer. Keep the expression's
      // corners, eyes and effects, but do not add a fixed opening (e.g. 开心 = 1)
      // or the canned 说话 rhythm to the measured lips.
      if (fd.captureMouth) {
        // Cancel the corresponding manual sliders for this frame only.
        off.mouthOpen = -base.mouthOpen; off.mouthO = -base.mouthO; off.mouthWide = -base.mouthWide;
        off.mouthSmile *= 1 - 0.75 * fd.vw;
      }
      for (const k of TRACKED) off[k] += (fd[k] || 0) * tw;          // (a channel the tracker does not give is left alone)
      off.mouthOpen += live && fd.lipOpen !== undefined ? fd.lipOpen : fd.mouthOpen;    // already weighted: the face, or the microphone alone
      // Mix the vowel with the current lip shape using the contact-aware weight from track.js.
      if (fd.vw > 0) { off.mouthO += (fd.voiceO - fd.mouthO * tw) * fd.vw; off.mouthWide += (fd.voiceWide - fd.mouthWide * tw) * fd.vw; }
    }
    voxW = fd && fd.vw > 0 ? fd.vw : 0; if (fd && fd.vEase) voxEase = fd.vEase; if (fd && fd.uTau) uTau = fd.uTau;
    // idle sway (a person in front of the camera moves by themselves: only a trace of it stays)
    if (toggles.idle) {
      const A = base.idle * (1 - 0.8 * tw);
      off.angleX += A * (2.2 * Math.sin(0.53 * T) + 1.2 * Math.sin(0.91 * T + 1.3));
      off.angleY += A * (1.6 * Math.sin(0.41 * T + 2.1) + 0.8 * Math.sin(1.13 * T));
      off.angleZ += A * (1.8 * Math.sin(0.37 * T + 0.5) + 0.7 * Math.sin(0.77 * T + 2.0));
      off.bodyX += A * 1.2 * Math.sin(0.31 * T + 1.0); off.bodyZ += A * 0.8 * Math.sin(0.27 * T);
      if (T > sac.next) { sac.gx = (rnd() - 0.5) * 0.5; sac.gy = (rnd() - 0.5) * 0.3; sac.next = T + 1.2 + rnd() * 3; }
      off.gazeX += A * sac.gx * (1 - Math.abs(fol.gx)); off.gazeY += A * sac.gy * (1 - Math.abs(fol.gy));
    }
    off.angleY += hop.nod;
    // pointer follow
    let tx = 0, ty = 0;
    if (toggles.follow && demoT < 0 && ptr.active && (ptr.down || T - ptr.last < 4)) {
      const hx = fcx * view.S + view.OX, hy = fcy * view.S + view.OY, span = 0.38 * Math.min(canvas.width, canvas.height * 1.4);
      tx = clamp((ptr.x - hx) / span, -1, 1) * (1 - tw); ty = clamp((hy - ptr.y) / span, -1, 1) * (1 - tw);
    }
    const kF = 1 - Math.exp(-dt * 7), kG = 1 - Math.exp(-dt * 14);
    fol.ax += (tx - fol.ax) * kF; fol.ay += (ty - fol.ay) * kF; fol.gx += (tx - fol.gx) * kG; fol.gy += (ty - fol.gy) * kG;
    off.angleX += fol.ax * 26; off.angleY += fol.ay * 20; off.gazeX += fol.gx * 0.9; off.gazeY += fol.gy * 0.8;
    off.bodyX += fol.ax * 3; off.angleZ += fol.ax * -3;
    // blink
    let bv = 1;
    if (toggles.blink) {
      if (blink.t0 < 0 && T >= blink.next) blink.t0 = T;
      if (blink.t0 >= 0) {
        const t = T - blink.t0;
        if (t < 0.075) bv = 1 - smooth(0, 0.075, t); else if (t < 0.12) bv = 0; else if (t < 0.27) bv = smooth(0.12, 0.27, t);
        else { blink.t0 = -1; blink.next = T + (rnd() < 0.18 ? 0.12 : 1.8 + rnd() * 3.6); }
      }
    }
    blink.v = bv;
    for (const p of PARAMS) P[p.id] = clamp(base[p.id] + off[p.id], p.min, p.max);
    P.eyeL *= fd ? lerp(bv, fd.eyeL, tw) : bv; P.eyeR *= fd ? lerp(bv, fd.eyeR, tw) : bv;      // the person's own blinks replace the automatic ones
    P.wind = clamp(base.wind + off.wind, 0, 1.5);
    mouthStep(dt, fd);
    lidPick(dt);
  }

  /* The mouth is a set of drawings on one footprint: shut; a little and wide open with relaxed lips (half, a), with spread lips
   * (i, e) and with rounded lips (u, o); and the open laugh. One is shown at a time, the way anime lip flaps are drawn: a mouth
   * mixed half way between two drawings shows both, a double mouth. How open follows mouthOpen, with some hysteresis (no flicker
   * at a threshold); the lips follow mouthO (round), mouthWide (spread) and mouthSmile.
   * One lip shape per syllable: it is chosen when the mouth opens, and while the mouth stays open only how far it opens changes
   * (half / a, i / e, u / o). The camera sees the lips about a tenth of a second after the microphone hears the syllable, so in
   * the first 0.2 s one correction is allowed; a long open vowel (over 0.35 s) can still change, on clear evidence only. A
   * smile with the mouth a little open is the grin (i); the laugh needs a wide open mouth. Each drawing stays 90 ms at least
   * (lip flaps change drawings every second or third film frame) and the swap takes 30 ms.
   * On the test clips (tools/capture_quality.py) the drawing changes 5.8-7.1 times a second while talking instead of 6.3-7.6
   * (5.2-7.0 instead of 6.3-7.4 at 15 pictures a second), no drawing flashes up for two frames any more (0.7-1.1 a second
   * before on the 30-a-second clips), and the syllables that open the mouth stay the same (one fewer of 54 on one clip). */
  const DRAW = { plain: ['half', 'a'], wide: ['i', 'e'], round: ['u', 'o'], happy: ['i', 'happy'] };   // [a little open, wide open]
  const mouthLevel = (was, m) => (was === 0 ? (m > 0.62 ? 2 : m > 0.22 ? 1 : 0) : was === 1 ? (m > 0.62 ? 2 : m < 0.14 ? 0 : 1) : (m < 0.14 ? 0 : m < 0.5 ? 1 : 2));
  /** The lip shape the camera shows. Leaving the current one asks for clearer evidence than staying in it; `strict` for more. */
  function lipShape(fam, o, w, sm, lv, strict) {
    let r = fam === 'round' ? 0.4 : 0.6, h = fam === 'happy' ? (lv === 2 ? 0.38 : 0.5) : (lv === 2 ? 0.5 : 0.62), d = fam === 'wide' ? 0.35 : 0.55;
    if (strict) { if (fam !== 'round') r = 0.75; if (fam !== 'happy') h = 0.7; if (fam !== 'wide') d = 0.7; }
    return o > r ? 'round' : sm > h ? 'happy' : w > d ? 'wide' : 'plain';
  }
  // Camera-confirmed contact closes promptly. The corners and vowel shape can
  // finish their slower transition independently of the vertical opening.
  function liveStep(dt, timing) {
    const m = clamp(P.mouthOpen, 0, 1);
    const tau = m > live.u ? uTau : (timing && timing.closeTau) || lerp(0.05, voxEase, voxW);
    live.u += (m - live.u) * (1 - Math.exp(-dt / tau));
    const r = clamp(P.mouthO, 0, 1), sm = clamp(P.mouthSmile, 0, 1), h = sm * (1 - r), d = clamp(P.mouthWide, 0, 1) * (1 - r) * (1 - sm);
    const k = 1 - Math.exp(-dt / ((timing && timing.shapeTau) || lerp(0.07, voxEase, voxW)));
    live.r += (r - live.r) * k; live.h += (h - live.h) * k; live.d += (d - live.d) * k;
    live.f += ((clamp(P.mouthFrown, 0, 1) * (1 - sm) || 0) - live.f) * (1 - Math.exp(-dt / 0.08));     // corners down: a smile wins
  }
  /** Draws the live mouth again if its shape has changed, into its texture. */
  function liveTexture() {
    const key = Math.round(live.u * 500) + ',' + Math.round(live.r * 300) + ',' + Math.round(live.d * 300) + ',' + Math.round(live.h * 300) + ',' + Math.round(live.f * 300);
    if (key === live.drawn) return;
    live.drawn = key;
    const g = LiveMouth.draw(live.g, LiveMouth.shape(live.u, live.r, live.d, live.h, live.F, live.f), live.S);
    live.gap = g.gap;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, live.L.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, live.c);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  function mouthStep(dt, timing) {
    if (live) { liveStep(dt, timing); return; }
    const s = mouthSel, m = P.mouthOpen, o = P.mouthO, w = P.mouthWide, sm = P.mouthSmile;
    const shut = (f) => f === 'closed' || f === 'pout';
    s.since += dt;
    const lv = mouthLevel(MOUTH_LV[s.cur], m);
    let fam = s.fam, want;
    if (lv === 0) {
      fam = o > (s.cur === MI.u ? 0.5 : 0.75) ? 'pout' : 'closed';               // a pout with closed lips: the pursed u
      want = fam === 'pout' ? MI.u : MI.closed;
    } else {
      if (shut(s.fam)) fam = lipShape('plain', o, w, sm, lv, false);              // opening: the shape seen now
      else {
        const seen = lipShape(s.fam, o, w, sm, lv, s.openT >= 0.35);
        if (seen !== s.fam) { s.pendT = s.pend === seen ? s.pendT + dt : dt; s.pend = seen; } else { s.pend = ''; s.pendT = 0; }
        if (seen !== s.fam && s.pendT >= 0.03 && ((s.openT < 0.2 && !s.fixes) || s.openT >= 0.35)) fam = seen;
      }
      want = MI[DRAW[fam][lv - 1]];
    }
    if (want !== s.cur && s.since >= 0.09 - dt / 2) {
      if (shut(fam) || shut(s.fam)) { s.openT = 0; s.fixes = 0; }
      else if (fam !== s.fam) { s.fixes++; if (s.openT >= 0.35) s.openT = 0.2; }
      s.fam = fam; s.cur = want; s.since = 0; s.pend = ''; s.pendT = 0;
    }
    if (!shut(s.fam)) s.openT += dt;
    const k = Math.min(1, dt / 0.03);
    for (let i = 0; i < s.w.length; i++) s.w[i] += clamp((i === s.cur ? 1 : 0) - s.w[i], -k, k);
  }

  function updateRig(dt) {
    const yaw = P.angleX * DEG * 0.55, pitch = P.angleY * DEG * 0.5; rollA = P.angleZ * DEG * 0.5;
    sYaw = Math.sin(yaw); cYaw = Math.cos(yaw); sPitch = Math.sin(pitch); cPitch = Math.cos(pitch); sRoll = Math.sin(rollA); cRoll = Math.cos(rollA);
    breathV = 0.5 - 0.5 * Math.cos(TAU * T / 3.7); breathPx = 3.5 * P.breath * breathV;
    sway = P.bodyX * 2.6 + P.angleX * 0.25; lean = (P.bodyZ * 0.25 + P.angleZ * 0.04) * DEG;
    bodyD(Nx, Ny); headOffX = bdx; headOffY = bdy;
    // wind: steady push plus gusts; a faint ambient breeze keeps the hair alive
    const wOsc = 0.55 * Math.sin(1.7 * T) + 0.3 * Math.sin(3.9 * T + 1.1) + 0.15 * Math.sin(7.3 * T + 2.0);
    windNow = P.wind * (0.75 + 0.5 * wOsc) + 0.06 * wOsc;
    const steps = Math.max(1, Math.ceil(dt * 120));
    // chest and hand trail the body on springs
    for (const k in units) { const r = roots[k]; bodyD(r[0], r[1]); stepUnit(units[k], r[0] + bdx, r[1] + bdy, dt, steps); }
    const lim = 7 * P.chestPhys, cs = 0.45 * P.chestPhys;
    chest[0].ox = lim ? lim * Math.tanh(units.chestL.qx * cs / lim) : 0; chest[0].oy = lim ? lim * Math.tanh(units.chestL.qy * cs / lim) : 0;
    chest[1].ox = lim ? lim * Math.tanh(units.chestR.qx * cs / lim) : 0; chest[1].oy = lim ? lim * Math.tanh(units.chestR.qy * cs / lim) : 0;
    handA = clamp(units.hand.qy * 0.0022 - units.hand.qx * 0.0012, -0.1, 0.1);
    if (toggles.idle) handA += base.idle * DEG * (2.0 * Math.sin(0.83 * T + 0.4) + 0.9 * Math.sin(1.37 * T + 1.1));
    handC = Math.cos(handA); handS = Math.sin(handA);
    for (const k in sets) stepSet(sets[k], dt, steps);

    skinLayer('back_hair');
    skinLayer('body');
    if (layers.neck) deform.neck(layers.neck.mesh);
    if (layers.neck_shade) deform.face(layers.neck_shade.mesh);
    deform.face(layers.face_base.mesh);
    deform.surface(layers.blush.mesh);
    deform.eye(layers.eye_white.mesh);
    deform.iris(layers.iris.mesh);
    deform.eye(layers.lash.mesh);
    for (const pair of lidLayers) for (const L of pair) deform.surface(L.mesh);
    if (live) { deform.surface(live.L.mesh); liveTexture(); } else for (const L of mouthLayers) deform.surface(L.mesh);
    deform.brow(layers.brow.mesh);
    fxStep();
    skinLayer('front_hair');
    skinLayer('ribbon');
    skinLayer('earrings');
    for (const k in layers) { const m = layers[k].mesh; gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.pos); }
  }

  /** The symbols go with the head; the anger mark beats, the sweat drop bobs a little, the tears run (redrawn while they show). */
  function fxPlace(L, sc, dx, dy) {
    const r = L.mesh.rest, p = L.mesh.pos, R = L.rects[0], cx = R.x + R.w / 2, cy = R.y + R.h / 2;
    for (let i = 0; i < r.length; i += 2) { headT(cx + (r[i] - cx) * sc + dx, cy + (r[i + 1] - cy) * sc + dy, ZB_FEAT, ZG_FEAT, 1); p[i] = ox; p[i + 1] = oy; }
  }
  function fxStep() {
    const beat = Math.pow(0.5 + 0.5 * Math.sin(TAU * 1.5 * T), 3);
    fxPlace(layers.fx_anger, 0.94 + 0.12 * beat + 0.25 * (1 - smooth(0, 1, P.fxAnger)), 0, 0);
    fxPlace(layers.fx_sweat, 1, 0, 2.5 * Math.sin(TAU * 0.6 * T) - 10 * (1 - smooth(0, 1, P.fxSweat)));
    deform.surface(layers.fx_gloom.mesh); deform.surface(layers.fx_shade.mesh);
    deform.surface(layers.fx_stream.mesh); deform.surface(layers.fx_blush.mesh);
    deform.eye(layers.fx_pool.mesh);
    deform.brow(layers.fx_browskin.mesh);
    if (P.fxTears > 0.005) paintStream(T);
  }

  // ---------------------------------------------------------------- drawing
  function layout() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let w, h, availW, availH;
    if (view.fixed) { w = availW = view.fixed[0]; h = availH = view.fixed[1]; }
    else {
      w = availW = Math.max(2, Math.round(canvas.clientWidth * dpr)); h = availH = Math.max(2, Math.round(canvas.clientHeight * dpr));
      const panel = $('#panel');
      if (!panel.classList.contains('hidden')) {
        // the panel sits on the right on wide screens and at the bottom on narrow ones
        if (panel.offsetWidth >= canvas.clientWidth * 0.9) availH = Math.max(h * 0.3, h - panel.offsetHeight * dpr);
        else availW = Math.max(w * 0.3, w - panel.offsetWidth * dpr);
      }
    }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; allocMask(); }
    view.stageW = Math.round(availW); view.stageH = Math.round(availH);
    view.s0 = Math.min(availW / W, availH / BOT) * 0.97;
    if (view.frame && (!view.fixed || view.fixedFrame)) {              // a chosen framing: its rows start at the top edge and its width fits
      const f = view.frame;
      view.zoom = Math.min(availH / (view.s0 * f.h), availW / (view.s0 * f.w));
      view.panX = 0; view.panY = view.s0 * view.zoom * (BOT - f.top) - availH;
    }
    view.S = view.s0 * view.zoom;
    // the figure stands on the bottom edge (its legs fade out there)
    view.OX = availW / 2 - W * view.S / 2 + view.panX; view.OY = availH - BOT * view.S + view.panY;
  }
  function drawLayer(L, mode, alpha, shiftX, shiftY) {
    if (hidden && hidden.has(L.name)) return;
    const u = prog.u;
    gl.uniform1i(u.u_mode, mode); gl.uniform1f(u.u_alpha, alpha); gl.uniform2f(u.u_shift, shiftX || 0, shiftY || 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, L.tex);
    gl.bindVertexArray(L.mesh.vaoT); gl.drawElements(gl.TRIANGLES, L.mesh.nT, gl.UNSIGNED_SHORT, 0);
  }
  const BACKDROP_FOLLOW = 0.35;                    // how much of a camera move the backdrop takes part in (1 = glued to the figure)
  const stillBackdrop = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motePositions = new Float32Array(40);
  const moteVbo = gl.createBuffer(), moteVao = gl.createVertexArray();
  gl.bindVertexArray(moteVao); gl.bindBuffer(gl.ARRAY_BUFFER, moteVbo);
  gl.bufferData(gl.ARRAY_BUFFER, motePositions.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  function drawBackdrop(scene) {
    const u = prog.u, w = view.stageW, h = view.stageH;
    // the backdrop is far behind the figure: when the camera closes in or pans, it follows only part of the way
    const far = 1 + Math.max(0, view.zoom - 1) * BACKDROP_FOLLOW;
    const height = Math.max(h, w / scene.aspect) * scene.zoom * far, width = height * scene.aspect;
    const ax = w * scene.anchor[0], ay = h * scene.anchor[1];
    const mx = (ax - (w / 2 - W * view.s0 / 2)) / view.s0, my = (ay - (h - BOT * view.s0)) / view.s0;   // the point of the figure in front of the anchor
    const fx = ax + (mx * view.S + view.OX - ax) * BACKDROP_FOLLOW, fy = ay + (my * view.S + view.OY - ay) * BACKDROP_FOLLOW;
    const x = clamp(fx - width * scene.focus[0], w - width, 0);
    const y = clamp(fy - height * scene.focus[1], h - height, 0);
    gl.viewport(0, canvas.height - h, w, h);
    gl.uniform2f(u.u_vscale, 2 * width / w, -2 * height / h);
    gl.uniform2f(u.u_voff, 2 * x / w - 1, 1 - 2 * y / h);
    gl.uniform4f(u.u_color, ...scene.tint, 1);
    drawLayer(scene, 6, 1);

    const time = stillBackdrop.matches ? 0 : T;
    for (let i = 0; i < motePositions.length; i += 2) {
      const seed = i / 2 + 1;
      const phase = seed * 2.4 + time * (0.32 + 0.045 * (seed % 5));
      motePositions[i] = 0.055 + 0.89 * (seed * 0.618 % 1) + 0.018 * Math.sin(phase);
      motePositions[i + 1] = 0.13 + 0.81 * (seed * 0.754 % 1) + 0.038 * Math.cos(phase);
    }
    gl.bindVertexArray(moteVao); gl.bindBuffer(gl.ARRAY_BUFFER, moteVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, motePositions);
    gl.uniform2f(u.u_vscale, 2, -2); gl.uniform2f(u.u_voff, -1, 1);
    gl.uniform1f(u.u_psize, clamp(Math.min(w, h) * 0.009, 3, 12));
    const [r, g, b] = scene.motes, alpha = 0.72;
    gl.uniform4f(u.u_color, r * alpha, g * alpha, b * alpha, alpha);
    gl.uniform1i(u.u_mode, 7); gl.drawArrays(gl.POINTS, 0, motePositions.length / 2);
  }
  // bones overlay: every bone as a thin quad, every joint as a dot
  const boneVbo = gl.createBuffer(), boneVao = gl.createVertexArray();
  gl.bindVertexArray(boneVao); gl.bindBuffer(gl.ARRAY_BUFFER, boneVbo); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  const boneBuf = new Float32Array(totalBones * 12 + (totalBones + totalChains) * 2);
  function drawBones() {
    const u = prog.u, px = canvas.width / 900, hw = 1.5 * px / view.S;
    let k = 0;
    for (const name in sets) for (const c of sets[name].chains) for (let j = 0; j < c.n; j++) {
      const ax = c.qx[j], ay = c.qy[j], bx = c.qx[j + 1], by = c.qy[j + 1], l = Math.hypot(bx - ax, by - ay) || 1;
      const nx = -(by - ay) / l * hw, ny = (bx - ax) / l * hw;
      boneBuf[k++] = ax + nx; boneBuf[k++] = ay + ny; boneBuf[k++] = ax - nx; boneBuf[k++] = ay - ny; boneBuf[k++] = bx + nx; boneBuf[k++] = by + ny;
      boneBuf[k++] = bx + nx; boneBuf[k++] = by + ny; boneBuf[k++] = ax - nx; boneBuf[k++] = ay - ny; boneBuf[k++] = bx - nx; boneBuf[k++] = by - ny;
    }
    const nTri = k / 2;
    let nRoot = 0;
    for (const name in sets) for (const c of sets[name].chains) { boneBuf[k++] = c.qx[0]; boneBuf[k++] = c.qy[0]; nRoot++; }
    for (const name in sets) for (const c of sets[name].chains) for (let j = 1; j <= c.n; j++) { boneBuf[k++] = c.qx[j]; boneBuf[k++] = c.qy[j]; }
    gl.bindVertexArray(boneVao); gl.bindBuffer(gl.ARRAY_BUFFER, boneVbo); gl.bufferData(gl.ARRAY_BUFFER, boneBuf.subarray(0, k), gl.DYNAMIC_DRAW);
    gl.uniform1f(u.u_alpha, 1); gl.uniform2f(u.u_shift, 0, 0);
    gl.uniform1i(u.u_mode, 4); gl.uniform4f(u.u_color, 1.0, 0.86, 0.2, 1); gl.drawArrays(gl.TRIANGLES, 0, nTri);
    gl.uniform1i(u.u_mode, 5); gl.uniform1f(u.u_psize, 7.5 * px);
    gl.uniform4f(u.u_color, 0.25, 0.85, 1.0, 1); gl.drawArrays(gl.POINTS, nTri + nRoot, k / 2 - nTri - nRoot);
    gl.uniform1f(u.u_psize, 9.5 * px);
    gl.uniform4f(u.u_color, 1.0, 0.3, 0.35, 1); gl.drawArrays(gl.POINTS, nTri, nRoot);
    gl.uniform4f(u.u_color, 1, 1, 1, 1);
  }
  function draw(bg, scene) {
    const u = prog.u, w = canvas.width, h = canvas.height;
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (bg) gl.clearColor(bg[0], bg[1], bg[2], 1); else gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(u.u_tex, 0); gl.uniform1i(u.u_mask, 1);
    if (scene) drawBackdrop(scene);

    gl.viewport(0, 0, w, h);
    gl.uniform2f(u.u_vscale, 2 * view.S / w, -2 * view.S / h); gl.uniform2f(u.u_voff, 2 * view.OX / w - 1, 1 - 2 * view.OY / h);
    gl.uniform2f(u.u_fade, FADE0 * view.S + view.OY, BOT * view.S + view.OY);
    gl.uniform2f(u.u_res, w, h); gl.uniform1f(u.u_psize, 1);
    gl.uniform4f(u.u_color, 1, 1, 1, 1);
    // masks
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo);
    gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.colorMask(false, true, false, false); drawLayer(layers.face_base, 3, 1);
    gl.colorMask(true, false, false, false); drawLayer(layers.eye_white, 3, 1);
    if (layers.neck) { gl.colorMask(false, false, true, false); drawLayer(layers.neck, 3, 1); }
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex);
    // character
    gl.enable(gl.BLEND);
    drawLayer(layers.back_hair, 0, 1);
    if (layers.neck) drawLayer(layers.neck, 0, 1);
    if (layers.neck_shade) {     // the jaw's shadow, with the head: it multiplies what is drawn, where the neck is
      gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE);
      drawLayer(layers.neck_shade, 8, 1);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    drawLayer(layers.body, 0, 1);
    drawLayer(layers.face_base, 0, 1);
    if (P.blush > 0.005) drawLayer(layers.blush, 0, P.blush);
    const blushLines = smooth(0.55, 0.95, P.blush);
    if (blushLines > 0.005) drawLayer(layers.fx_blush, 0, blushLines);
    if (P.fxGloom > 0.005) {     // the upper face in shadow (on the face only)
      gl.uniform4f(u.u_color, 0.17 * 0.55, 0.12 * 0.55, 0.38 * 0.55, 0.55);
      drawLayer(layers.fx_shade, 2, P.fxGloom);
      gl.uniform4f(u.u_color, 1, 1, 1, 1);
    }
    drawLayer(layers.eye_white, 0, 1);
    drawLayer(layers.iris, 1, 1);
    if (P.fxTears > 0.005) drawLayer(layers.fx_pool, 1, P.fxTears);
    drawLayer(layers.lash, 0, 1);
    // closed eyes are drawings (calm line / smiling arc) that fade in over the last part of the lid's travel
    for (let s = 0; s < 2; s++) {
      const A = 1 - smooth(0.05, 0.20, s ? P.eyeR : P.eyeL);
      if (A < 0.004) continue;
      const a2 = A * lidSm.mix, a1 = a2 > 0.999 ? 0 : A * (1 - lidSm.mix) / (1 - a2);
      if (a1 > 0.004) drawLayer(lidLayers[s][0], 0, a1);
      if (a2 > 0.004) drawLayer(lidLayers[s][1], 0, a2);
    }
    // mouth: the live one, or the drawing on show (see mouthStep), two of them only while one is swapped for the next
    if (live) drawLayer(live.L, 0, 1);
    else {
      const MW = mouthSel.w;
      let cum = 0;
      for (let i = 0; i < MW.length; i++) if (MW[i] > 0.002) { cum += MW[i]; drawLayer(mouthLayers[i], 0, MW[i] / cum); }
    }
    if (P.fxTears > 0.005) drawLayer(layers.fx_stream, 0, P.fxTears);
    if (toggles.shadow) {   // soft shadow of the fringe on the face
      gl.uniform4f(u.u_color, 0.50 * 0.2, 0.27 * 0.2, 0.36 * 0.2, 0.2);
      drawLayer(layers.front_hair, 2, 1, -1.5, 8);
      gl.uniform4f(u.u_color, 1, 1, 1, 1);
    }
    drawLayer(layers.brow, 0, 1);
    drawLayer(layers.front_hair, 0, 1);
    // brows show through the fringe, as in the illustration; more when they say something, and the fringe around them goes see-through
    const browSay = smooth(0.15, 0.8, Math.max(Math.abs(P.browA), P.browIn, Math.abs(P.browDY)));
    if (browSay > 0.005) drawLayer(layers.fx_browskin, 0, 0.55 * browSay);
    drawLayer(layers.brow, 0, 0.5 + 0.4 * browSay);
    drawLayer(layers.ribbon, 0, 1);
    drawLayer(layers.earrings, 0, 1);
    if (P.fxGloom > 0.005) drawLayer(layers.fx_gloom, 0, P.fxGloom);
    if (P.fxSweat > 0.005) drawLayer(layers.fx_sweat, 0, P.fxSweat);
    if (P.fxAnger > 0.005) drawLayer(layers.fx_anger, 0, P.fxAnger);
    if (toggles.mesh || demoMesh) {
      gl.uniform1i(u.u_mode, 4); gl.uniform1f(u.u_alpha, 1); gl.uniform2f(u.u_shift, 0, 0);
      for (const [k, c] of MESH_COLORS) {
        if (!layers[k]) continue;
        gl.uniform4f(u.u_color, c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]);
        gl.bindVertexArray(layers[k].mesh.vaoL); gl.drawElements(gl.LINES, layers[k].mesh.nL, gl.UNSIGNED_SHORT, 0);
      }
      gl.uniform4f(u.u_color, 1, 1, 1, 1);
    }
    if (toggles.bones || demoMesh) drawBones();
    gl.bindVertexArray(null);
  }
  function stepSim(dt) { T += dt; stepHop(dt); updateParams(dt); updateRig(dt); }
  function resetPhysics() {
    for (const k in units) units[k].init = false;
    for (const k in sets) for (const c of sets[k].chains) c.init = false;
    Object.assign(hop, { phase: 0, t: 0, y: 0, v: 0, nod: 0, nodV: 0 });
  }

  // ---------------------------------------------------------------- UI
  const outs = {};
  const paramBox = $('#params');
  for (const p of PARAMS) {
    const row = document.createElement('div'); row.className = 'row';
    const lab = document.createElement('label'); UI.bind(lab, p.label);
    const out = document.createElement('output');
    const inp = document.createElement('input'); inp.type = 'range'; inp.min = p.min; inp.max = p.max; inp.step = (p.max - p.min) / 200; inp.value = p.def;
    inp.addEventListener('input', () => { base[p.id] = parseFloat(inp.value); });
    row.append(lab, out, inp); paramBox.append(row); outs[p.id] = { out, inp, dec: p.max - p.min > 5 ? 1 : 2 };
  }
  const exprBtns = {}, motionBtns = {}, fxBtns = {};
  Object.keys(EXPRESSIONS).forEach((name, i) => {
    const b = document.createElement('button'); b.className = 'b'; UI.bind(b, name);
    if (i < EXPR_KEYS.length) UI.bind(b, '键盘 {key}', 'title', { key: EXPR_KEYS[i] });
    b.addEventListener('click', () => { exprName = name; syncButtons(); }); $('#exprs').append(b); exprBtns[name] = b;
  });
  /** A symbol on or off (its slider goes with it). */
  function toggleFx(id) {
    const p = PARAMS.find((q) => q.id === id), on = base[id] > (p.max - p.min) / 2;
    base[id] = on ? p.def : p.max; outs[id].inp.value = base[id]; syncButtons();
  }
  if ($('#fx')) for (const [id, label, key] of FX_TOGGLES) {
    const b = document.createElement('button'); b.className = 'b'; UI.bind(b, label); UI.bind(b, '键盘 {key}', 'title', { key });
    b.addEventListener('click', () => toggleFx(id)); $('#fx').append(b); fxBtns[id] = b;
  }
  // keys: 1..9, 0 the first ten expressions (the one on show again: back to 通常), Q W E R T the symbols
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target && e.target.closest && e.target.closest('input[type=text], textarea, select'))) return;
    const ei = EXPR_KEYS.indexOf(e.key), names = Object.keys(EXPRESSIONS);
    if (ei >= 0 && ei < names.length) { exprName = exprName === names[ei] ? '通常' : names[ei]; syncButtons(); e.preventDefault(); return; }
    const fx = FX_TOGGLES.find((f) => f[2] === e.key.toUpperCase());
    if (fx) { toggleFx(fx[0]); e.preventDefault(); }
  });
  for (const name of Object.keys(MOTIONS)) {
    const b = document.createElement('button'); b.className = 'b'; UI.bind(b, name);
    b.addEventListener('click', () => startMotion(name)); $('#motions').append(b); motionBtns[name] = b;
  }
  function syncButtons() {
    for (const n in exprBtns) exprBtns[n].classList.toggle('on', n === exprName);
    for (const id in fxBtns) fxBtns[id].classList.toggle('on', base[id] > 0.5);
    motionBtns['自动演示'].classList.toggle('on', demoT >= 0);
  }
  syncButtons();
  for (const [id, label] of [['blink', '自动眨眼'], ['idle', '待机动作'], ['follow', '鼠标跟随'], ['shadow', '刘海阴影'], ['mesh', '显示网格'], ['bones', '显示骨骼链']]) {
    const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = toggles[id];
    c.addEventListener('change', () => { toggles[id] = c.checked; });
    const text = document.createTextNode(''); UI.bind(text, label); l.append(c, text); $('#checks').append(l);
  }
  $('#toggle').addEventListener('click', () => $('#panel').classList.toggle('hidden'));
  $('#reset').addEventListener('click', () => {
    for (const p of PARAMS) { base[p.id] = p.def; outs[p.id].inp.value = p.def; }
    exprName = '通常'; demoT = -1; demoMesh = false; motions.length = 0; setFrame('full'); syncButtons();
  });

  // ---- framing and the bare stage (nothing but the figure: for OBS, a phone, a recording)
  const frameBtns = {};
  function setFrame(name) {
    view.frame = FRAMES[name] || null; view.frameName = name in FRAMES ? name : '';
    if (name === 'full') { view.zoom = 1; view.panX = view.panY = 0; }
    for (const n in frameBtns) frameBtns[n].classList.toggle('on', n === view.frameName);
  }
  const freeFrame = () => { if (view.frame || view.frameName) { view.frame = null; view.frameName = ''; for (const n in frameBtns) frameBtns[n].classList.remove('on'); } };
  for (const [name, label] of FRAME_NAMES) {
    const b = document.createElement('button'); b.className = 'b'; UI.bind(b, label);
    b.addEventListener('click', () => setFrame(name)); $('#frames').append(b); frameBtns[name] = b;
  }
  const html = document.documentElement, LOCKED = QUERY.get('clean') === '1';       // ?clean=1: the stage stays bare (an OBS browser source)
  let panelWasHidden = false, unstageT = 0;
  function setClean(on) {
    if (on === html.classList.contains('clean')) return;
    if (on) panelWasHidden = $('#panel').classList.contains('hidden');
    html.classList.toggle('clean', on);
    $('#panel').classList.toggle('hidden', on || panelWasHidden);
    if (on) { showUnstage(); if (!LOCKED && html.requestFullscreen) html.requestFullscreen().catch(() => {}); }
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  function showUnstage() { $('#unstage').classList.add('show'); clearTimeout(unstageT); unstageT = setTimeout(() => $('#unstage').classList.remove('show'), 2600); }
  $('#stage-btn').addEventListener('click', () => setClean(true));
  $('#unstage').addEventListener('click', () => setClean(false));
  window.addEventListener('pointerdown', () => { if (html.classList.contains('clean') && !LOCKED) showUnstage(); }, true);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !LOCKED) setClean(false); });
  if (LOCKED) { html.classList.add('locked'); setClean(true); }
  setFrame(QUERY.get('frame') in FRAMES ? QUERY.get('frame') : (LOCKED ? 'bust' : 'full'));

  // ---- face capture controls
  const fdStatus = $('#fd-status'), fdMeter = $('#fd-meter i');
  let refreshCapture = () => {};
  if (!FD) $('#capture').hidden = true;
  else {
    const S = FD.settings, startBtn = $('#fd-start'), calBtn = $('#fd-cal'), camSel = $('#fd-cam'), micSel = $('#fd-micsel');
    const lipLang = $('#fd-language');
    lipLang.addEventListener('change', () => FD.setLipLanguage(lipLang.value));
    const box = (id, key, apply) => {
      const c = $(id); c.checked = !!S[key];
      c.addEventListener('change', () => { S[key] = c.checked; FD.saveSettings(); if (apply) apply(c.checked); });
      return c;
    };
    const showCam = () => { FD.video.classList.toggle('show', !!S.preview); FD.video.classList.toggle('mirror', !!S.mirror); };
    box('#fd-mirror', 'mirror', showCam); box('#fd-preview', 'preview', showCam); box('#fd-mic', 'mic', (on) => FD.setMic(on)); box('#fd-smile', 'smileEyes');
    showCam();
    for (const [key, label, min, max] of [
      ['headGain', '头部幅度', 0.4, 1.8], ['gazeGain', '眼神幅度', 0, 2],
      ['mouthGain', '嘴的灵敏度', 0.5, 2], ['lipStability', '口型防抖', 0, 1],
      ['smoothing', '头部和表情平滑', 0, 1],
    ]) {
      const row = document.createElement('div'); row.className = 'row';
      const lab = document.createElement('label'); UI.bind(lab, label);
      const out = document.createElement('output'); out.textContent = Number(S[key]).toFixed(2);
      const inp = document.createElement('input'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = 0.01; inp.value = S[key];
      inp.id = 'fd-' + key; lab.htmlFor = inp.id;
      if (key === 'lipStability') UI.bind(row, '越高越稳，快速说话时也会稍慢。默认 0.70', 'title');
      inp.addEventListener('input', () => { S[key] = parseFloat(inp.value); out.textContent = S[key].toFixed(2); FD.saveSettings(); });
      row.append(lab, out, inp); $('#fd-sliders').append(row);
    }
    const fill = (sel, list, current, first) => {
      sel.textContent = '';
      for (const d of list) {
        const o = document.createElement('option');
        o.value = d.id; o.dataset.device = d.label; o.textContent = tr(first) + d.label; sel.append(o);
      }
      if (current && list.some(d => d.id === current)) sel.value = current;
      sel.hidden = list.length < 2;                       // nothing to choose with one device
    };
    UI.onChange(() => {
      for (const [sel, prefix] of [[camSel, '摄像头：'], [micSel, '麦克风：']]) {
        for (const o of sel.options) o.textContent = tr(prefix) + o.dataset.device;
      }
    });
    async function listDevices() {
      try {
        const d = await FD.devices();
        if (FD.status().source !== 'camera') return;
        fill(camSel, d.cams, d.cam, '摄像头：'); fill(micSel, d.mics, d.mic, '麦克风：');
      } catch (e) { /* the lists stay empty */ }
    }
    camSel.addEventListener('change', async () => { await FD.chooseDevice('cam', camSel.value); listDevices(); });
    micSel.addEventListener('change', async () => { await FD.chooseDevice('mic', micSel.value); listDevices(); });
    const began = (ok) => { if (ok) { listDevices(); if (view.frameName === 'full') setFrame('bust'); } };      // a face is what is being shown now
    startBtn.addEventListener('click', () => {
      if (FD.status().running) { FD.stop(); return; }
      FD.start().then(began);
    });
    calBtn.addEventListener('click', () => FD.recalibrate());
    $('#fd-filebtn').addEventListener('click', () => $('#fd-file').click());
    $('#fd-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) FD.startFile(f).then(began); });
    refreshCapture = () => {
      const s = FD.status();
      $('#fd-mic').checked = S.mic;
      $('#fd-mic').disabled = s.loading;
      lipLang.value = s.lipLanguage;
      lipLang.disabled = !S.mic;
      lipLang.title = tr(S.mic ? '只说一种语言时可选对应语言' : '请先打开「麦克风辅助口型」');
      camSel.hidden = s.source !== 'camera' || camSel.options.length < 2;
      micSel.hidden = s.source !== 'camera' || !S.mic || micSel.options.length < 2;
      startBtn.textContent = tr(s.loading ? '启动中…' : s.running ? '停止捕捉' : '开始捕捉');
      startBtn.classList.toggle('on', s.running); startBtn.disabled = s.loading; calBtn.disabled = !s.running;
      fdStatus.textContent = s.state === 'idle' ? tr('点“开始捕捉”并允许使用摄像头。画面只在本机处理，不上传。') : s.text;
      fdStatus.className = s.state;
      fdMeter.style.width = (s.mic ? Math.round(s.micLevel * 100) : 0) + '%';
    };
    FD.onchange = refreshCapture;
    refreshCapture();
    // a copy of the page published without the face model (the online preview, where the camera is not allowed either) says so
    // at once instead of failing at the first click
    fetch(FD.vendor + 'face_landmarker.task', { method: 'HEAD' }).then((r) => {
      if (r.ok && !/text\/html/.test(r.headers.get('content-type') || '')) return;
      for (const el of $('#capture').querySelectorAll('button, input, select')) el.disabled = true;
      refreshCapture = () => { fdStatus.textContent = tr('这个页面缺少人脸识别模型（vendor/mediapipe），用不了摄像头驱动。'); fdStatus.className = 'noface'; };
      FD.onchange = refreshCapture; refreshCapture();
    }).catch(() => {});
    if (QUERY.get('live') === '1') FD.start().then(began);
    if (QUERY.get('report') === '1') {                      // a page nobody can look at (an OBS source) reports how it is doing
      setInterval(() => {
        const s = FD.status();
        fetch('/__save/live_status.json', { method: 'POST', body: JSON.stringify({ time: new Date().toISOString(), state: s.state, text: s.text, w: +s.w.toFixed(2),
          fps: +s.fps.toFixed(1), latency: Math.round(s.latency), engine: s.engine, delegate: s.delegate, cam: s.camLabel, camMode: s.camMode, camFps: +s.camFps.toFixed(1), luma: Math.round(s.luma), mic: s.mic, micLabel: s.micLabel,
          micLevel: +s.micLevel.toFixed(2), canvas: [canvas.width, canvas.height], frame: view.frameName, renderFps: $('#fps').textContent }) }).catch(() => {});
      }, 2000);
    }
  }

  // ---- recording the stage (with the microphone when it is on)
  const recBtn = $('#rec');
  let rec = null;
  UI.onChange(() => {
    refreshCapture();
    recBtn.textContent = tr(rec ? '停止录制' : '录制');
  });
  if (!window.MediaRecorder || !canvas.captureStream) recBtn.hidden = true;
  recBtn.addEventListener('click', () => {
    if (rec) { rec.stop(); return; }
    const stream = canvas.captureStream(30), micTrack = FD && FD._debug.mic.stream ? FD._debug.mic.stream.getAudioTracks()[0] : null;
    if (micTrack) stream.addTrack(micTrack.clone());
    const type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const chunks = [];
    try { rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6e6 }); } catch (e) { showErr(e); return; }
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || type }), a = document.createElement('a'), d = new Date(), p = (n) => String(n).padStart(2, '0');
      a.href = URL.createObjectURL(blob);
      a.download = `astraeil_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${/mp4/.test(blob.type) ? 'mp4' : 'webm'}`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      rec = null; recBtn.textContent = tr('录制'); recBtn.classList.remove('on');
    };
    rec.start(1000); recBtn.textContent = tr('停止录制'); recBtn.classList.add('on');
  });

  // pointer: move = look, click/tap = hop, right or middle drag = pan, wheel or two-finger pinch = zoom
  const dprOf = () => canvas.width / Math.max(1, canvas.clientWidth);
  function zoomAt(mx, my, z1) {            // the canvas point under (mx, my) stays put
    freeFrame();
    const cx = (mx - view.OX) / view.S, cy = (my - view.OY) / view.S;
    view.zoom = clamp(z1, 0.4, 6); layout();
    view.panX += mx - (cx * view.S + view.OX); view.panY += my - (cy * view.S + view.OY);
  }
  const touches = new Map();
  let drag = null, pinch = null;
  canvas.addEventListener('pointermove', (e) => {
    const d = dprOf();
    if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2 * d, my = (a[1] + b[1]) / 2 * d;
      if (pinch) { zoomAt(mx, my, view.zoom * dist / Math.max(1, pinch.dist)); view.panX += mx - pinch.mx; view.panY += my - pinch.my; }
      pinch = { dist, mx, my }; if (drag) drag.moved = 99;
      return;
    }
    ptr.x = e.offsetX * d; ptr.y = e.offsetY * d; ptr.active = true; ptr.last = T;
    if (drag && drag.pan) { view.panX = drag.px + (e.clientX - drag.x) * d; view.panY = drag.py + (e.clientY - drag.y) * d; }
    if (drag) drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x, e.clientY - drag.y));
  });
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size > 1) { if (drag) drag.moved = 99; return; }
    const d = dprOf(); ptr.x = e.offsetX * d; ptr.y = e.offsetY * d; ptr.active = true; ptr.last = T;
    if (e.button !== 0) freeFrame();
    drag = { x: e.clientX, y: e.clientY, px: view.panX, py: view.panY, pan: e.button !== 0, moved: 0, t: performance.now() };
    if (e.button === 0) ptr.down = true;
  });
  const release = (e) => {
    touches.delete(e.pointerId); pinch = null;
    if (touches.size) return;
    if (e.type === 'pointerup' && drag && !drag.pan && drag.moved < 5 && performance.now() - drag.t < 350) startMotion('跳一下');
    drag = null; ptr.down = false;
    if (e.pointerType !== 'mouse') ptr.active = false;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { ptr.active = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', () => setFrame('full'));
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const d = dprOf();
    zoomAt(e.offsetX * d, e.offsetY * d, view.zoom * Math.exp(-e.deltaY * 0.0012));
  }, { passive: false });

  // ---------------------------------------------------------------- loop
  let paused = false, last = performance.now(), fAcc = 0, fN = 0, uiT = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (paused) { last = now; return; }
    if (now - last < capture.renderInterval) return;
    const elapsed = Math.max(0.0005, (now - last) / 1000), dt = Math.min(0.05, elapsed); last = now;
    layout(); stepSim(dt); draw(rec && !activeScene ? BG : null, activeScene);        // a recording needs a painted background
    fAcc += elapsed; fN++; uiT += dt;
    if (fAcc > 0.5) { $('#fps').textContent = Math.round(fN / fAcc); fAcc = 0; fN = 0; refreshCapture(); }
    if (uiT > 0.08) { uiT = 0; for (const p of PARAMS) outs[p.id].out.textContent = P[p.id].toFixed(outs[p.id].dec); }
  }
  layout(); allocMask();
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------- offline export (frames -> local server)
  const BG = [0.118, 0.129, 0.184];
  const saveFrame = async (name, src) => {
    // toDataURL is synchronous; toBlob waits for idle time and crawls when the page is not being shown
    const url = (src || canvas).toDataURL('image/jpeg', 0.94), bin = atob(url.slice(url.indexOf(',') + 1));
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    for (let k = 0; ; k++) {
      try {
        const res = await fetch('/__save/' + name, { method: 'POST', body: buf });
        if (res.ok) return;
        throw new Error(tr('保存失败 ') + res.status);
      } catch (e) {
        if (k >= 4) throw e;
        await new Promise((r) => setTimeout(r, 250 * (k + 1)));
      }
    }
  };
  // camera of the exported showcase: [time, zoom, canvas y at the top of the frame (null = whole figure)]
  const CAM = [[0, 1, null], [2.0, 1, null], [3.0, 1.9, 90], [8.3, 1.9, 90], [9.1, 3.0, 150], [18.5, 3.0, 150], [19.5, 1, null],
    [23.0, 1, null], [24.0, 1.3, 30], [27.8, 1.3, 30], [28.6, 1, null], [DEMO_LEN, 1, null]];
  const panFor = (zoom, top, height) => view.s0 * zoom * (BOT - top) - height;
  function camAt(t, height) {
    let i = 0; while (i < CAM.length - 2 && t >= CAM[i + 1][0]) i++;
    const a = CAM[i], b = CAM[i + 1], w = smooth(a[0], b[0], t);
    const pan = (k) => (k[2] === null ? 0 : panFor(k[1], k[2], height));
    view.zoom = lerp(a[1], b[1], w); view.panX = 0; view.panY = lerp(pan(a), pan(b), w);
  }
  // captions burnt into the exported frames: [from, to, text]
  const CAPS = [
    [0.3, 2.0, '一张立绘 → Nano Banana 3 免费拆成 10 层 + 6 张表情图'],
    [3.0, 8.3, '转头：整个头带位移，五官 / 刘海 / 后发按深度错开'],
    [9.2, 15.0, live ? '表情：闭眼是画好的形状，嘴按原画的八个嘴型连续变形' : '表情：嘴型和闭眼是画好的形状，不靠拉扯网格'],
    [15.2, 18.5, live ? '说话：同一张嘴连续变形，张多大、圆扁笑都是连续的' : '说话：闭 / 半开 / 张开 / 圆嘴，手绘口型切换'],
    [19.6, 23.0, '跳一下：整个人刚体起落，不压扁、不拉长'],
    [23.3, 28.0, '风：每缕头发、丝带、薄纱各是一条骨骼链'],
    [28.5, 33.1, '同一套绑定：网格 + 骨骼链'],
  ];
  const comp = document.createElement('canvas'), cctx = comp.getContext('2d');
  function composeFrame(t) {
    if (comp.width !== canvas.width || comp.height !== canvas.height) { comp.width = canvas.width; comp.height = canvas.height; }
    cctx.globalAlpha = 1; cctx.drawImage(canvas, 0, 0);
    const k = comp.width / 900;
    for (const [a, b, caption] of CAPS) {
      const al = smooth(a, a + 0.25, t) * (1 - smooth(b - 0.25, b, t));
      if (al <= 0.001) continue;
      const text = tr(caption);
      cctx.font = `600 ${Math.round(27 * k)}px "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
      cctx.textAlign = 'center'; cctx.textBaseline = 'middle';
      const tw = Math.min(cctx.measureText(text).width, comp.width - 80 * k), bw = tw + 44 * k, bh = 54 * k, x = comp.width / 2, y = comp.height - 58 * k;
      cctx.globalAlpha = al * 0.72; cctx.fillStyle = '#0d0f16';
      cctx.beginPath(); cctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, 14 * k); cctx.fill();
      cctx.globalAlpha = al; cctx.fillStyle = '#f2f4fa'; cctx.fillText(text, x, y + 1 * k, tw);
    }
    cctx.globalAlpha = 1;
    return comp;
  }
  const status = { busy: false, done: 0, total: 0, error: '' };
  let job = null;
  /** Fixed-size view for stills: `top` = canvas y at the top edge, `cx` = canvas x at the centre. */
  function fixView(o) {
    view.fixed = [o.width || 760, o.height || 760]; view.zoom = o.zoom || 1; view.panX = o.panX || 0; view.panY = o.panY || 0;
    layout();
    if (o.top !== undefined) view.panY = panFor(view.zoom, o.top, view.fixed[1]);
    if (o.cx !== undefined) view.panX = view.S * (W / 2 - o.cx);
  }
  window.__rig = {
    P, base, view, toggles, units, sets, hop, status, tune: TUNE,
    setExpr(n) { exprName = n; syncButtons(); },
    motion: startMotion,
    /** Offline render of the scripted showcase at a fixed time step; every frame is posted to /__save/.
     *  exportBegin() sets it up, exportChunk(n) renders the next n frames (call it until it reports done). */
    exportBegin(o) {
      if (job) return 'busy';
      o = o || {};
      const fps = o.fps || 30, width = o.width || 900, height = o.height || 1200;
      job = { i: 0, n: Math.round((o.seconds || DEMO_LEN) * fps), fps, height, prefix: o.prefix || 'f_', captions: o.captions !== false,
        background: backgroundSelect.value, sb: { ...base }, tg: { ...toggles } };
      Object.assign(status, { busy: true, done: 0, total: job.n, error: '' });
      paused = true; capture.block = true;
      for (const p of PARAMS) base[p.id] = p.def;
      Object.assign(toggles, { blink: true, idle: true, follow: false, shadow: true, mesh: false, bones: false });
      view.fixed = [width, height]; view.zoom = 1; view.panX = view.panY = 0;
      exprName = '通常'; motions.length = 0; demoT = -1; demoMesh = false; rngState = 12345; T = 0;
      for (const p of PARAMS) exprCur[p.id] = 0;
      resetPhysics();
      for (let i = 0; i < 90; i++) { layout(); stepSim(1 / fps); }              // let the physics settle
      demoT = 0; blink.next = T + 1.3; blink.t0 = -1; sac.next = T + 0.8;
      return job.n;
    },
    async exportChunk(count) {
      if (!job) return 'no job';
      if (job.writing) return 'busy';
      job.writing = true;
      status.error = '';
      const end = Math.min(job.n, job.i + (count || job.n));
      try {
        const scene = await loadScene(job.background);
        for (; job.i < end; job.i++) {
          if (!job.drawn) {
            layout(); camAt(job.i / job.fps, job.height); layout(); stepSim(1 / job.fps); draw(BG, scene);
            if (job.captions) composeFrame(job.i / job.fps);
            job.drawn = true;
          }
          await saveFrame(job.prefix + String(job.i).padStart(4, '0') + '.jpg', job.captions ? comp : canvas);
          job.drawn = false; status.done = job.i + 1;
        }
      } catch (e) { status.error = String(e); return 'error at ' + job.i + ': ' + status.error; }   // the next call saves this frame again
      finally { job.writing = false; }
      if (job.i < job.n) return job.i + '/' + job.n;
      Object.assign(base, job.sb); Object.assign(toggles, job.tg); job = null;
      view.fixed = null; view.zoom = 1; view.panX = view.panY = 0; demoT = -1; demoMesh = false; exprName = '通常';
      paused = false; capture.block = false; status.busy = false; syncButtons();
      return 'done';
    },
    /** One still frame with parameter overrides, for checking poses. o.hide: layers to leave out, o.bg: the colour behind
     *  ([r, g, b], 0–1), o.probe: return where the canvas puts a point of the model (x * S + OX, y * S + OY) and how far the
     *  body under the head has moved (off), to find things on the saved picture; o.pts: points of the face ([x, y] at rest),
     *  returned (pts) where the head has taken them. */
    async snapshot(name, overrides, o) {
      o = o || {};
      paused = true; capture.block = true;
      const sb = { ...base }, tg = { ...toggles }, en = exprName;
      Object.assign(base, overrides || {});
      Object.assign(toggles, { blink: false, idle: false, follow: false, mesh: !!o.mesh, bones: !!o.bones });
      if (o.expr) exprName = o.expr;
      fixView(o);
      const n = o.settle === undefined ? 200 : o.settle;
      for (let i = 0; i < n; i++) { layout(); stepSim(1 / 60); }
      layout(); hidden = o.hide ? new Set(o.hide) : null;
      draw(o.bg || BG, o.scene ? await loadScene(o.scene) : null);
      hidden = null;
      const probe = o.probe ? { S: view.S, OX: view.OX, OY: view.OY, off: [headOffX, headOffY],
        pts: (o.pts || []).map(([x, y]) => { headT(x, y, 0, ZG_FACE, 1); return [ox, oy]; }) } : null;
      let err = '';
      try { await saveFrame(name + '.jpg'); } catch (e) { err = String(e); }
      Object.assign(base, sb); Object.assign(toggles, tg); exprName = en;
      view.fixed = null; view.zoom = 1; view.panX = view.panY = 0; paused = false; capture.block = false;
      return probe ? { name, err, ...probe } : (err || name);
    },
    /** A run of frames (every `every`-th of `count` steps at `fps`), after `motion` starts or the `then` overrides are applied. */
    async seq(name, o) {
      o = o || {};
      paused = true;
      const sb = { ...base }, tg = { ...toggles }, en = exprName;
      Object.assign(base, o.overrides || {});
      Object.assign(toggles, { blink: false, idle: !!o.idle, follow: false, mesh: !!o.mesh, bones: !!o.bones });
      if (o.expr) exprName = o.expr;
      fixView(o);
      for (let i = 0; i < (o.settle === undefined ? 200 : o.settle); i++) { layout(); stepSim(1 / 60); }
      if (o.motion) startMotion(o.motion);
      if (o.then) Object.assign(base, o.then);
      if (o.thenExpr) exprName = o.thenExpr;
      const fps = o.fps || 30, every = o.every || 2, total = (o.count || 12) * every, log = [];
      let err = '';
      for (let i = 0; i < total && !err; i++) {
        layout(); stepSim(1 / fps);
        if (i % every === every - 1) {
          draw(BG); log.push(Math.round(hop.y));
          try { await saveFrame(name + '_' + String((i / every) | 0).padStart(2, '0') + '.jpg'); } catch (e) { err = String(e); }
        }
      }
      Object.assign(base, sb); Object.assign(toggles, tg); exprName = en; motions.length = 0;
      view.fixed = null; view.zoom = 1; view.panX = view.panY = 0; paused = false; capture.block = false;
      return err || (name + ' hopY=' + log.join(','));
    },
    capture, setFrame, setClean,
    /** Offline run of the face capture (a check, and the side-by-side clip): each picture is held for `hold` seconds as if it
     *  were the camera, at a fixed time step. Frames (picture | figure) go to /__save/ as <name>_0000.jpg …
     *  shots: [{ img, hold, label }]; for a filmed clip, one shot per frame. Options besides the look of the clip:
     *    rms          loudness per frame, as the microphone would hear it
     *    voice        the sound's front-end frames for the vowels ([t, le, 40 mel bands] each, window.VoiceFront), each given
     *                 once the whole of its window has been heard by the start of the frame
     *    detectEvery  look at every n-th frame only, and
     *    lag          apply what was seen that many frames late (both as a slow machine would)
     *    trace        return what was measured at every frame instead of the summary per shot
     *    saveFrom, saveTo   save only the frames from .. to (indices; the whole clip is still run, for the state at the start)
     *  Returns what was measured and where the rig ended up at the end of every shot. */
    async trackSeq(name, shots, o) {
      o = o || {};
      const fps = o.fps || 30, width = o.width || 640, height = o.height || 720, S = FD.settings;
      const detectEvery = Math.max(1, o.detectEvery | 0), lag = Math.max(0, o.lag | 0);
      paused = true;
      const tg = { ...toggles }, en = exprName, fr = view.frameName, keep = { ...S };
      Object.assign(toggles, { blink: false, idle: o.idle !== false, follow: false, mesh: false, bones: false });
      if (o.mirror !== undefined) S.mirror = o.mirror;
      exprName = '通常'; view.fixed = [width, height]; view.fixedFrame = true; setFrame(o.frame || 'bust');
      const log = [], trace = [], ring = [];
      let err = '';
      try {
        const scene = o.scene ? await loadScene(o.scene) : null;
        FD.offline.end();
        const voiceOn = o.voice ? await FD.offline.voiceReady() : false, vox = FD._debug.vox;
        let vi = 0;
        const rnd3 = (v) => Math.round(v * 1000) / 1000;
        const F_KEYS = ['yaw', 'pitch', 'roll', 'jaw', 'lip', 'smile', 'mw', 'pucker', 'blinkL', 'blinkR', 'earL', 'earR', 'lookH', 'lookV', 'browIn', 'browDown',
          'funnel', 'close', 'lowerDown', 'upperUp', 'stretch', 'press', 'squintL', 'squintR', 'lookDown',
          'browOut', 'browDownL', 'browDownR', 'browOutL', 'browOutR', 'wideL', 'wideR', 'frown', 'sneer', 'puff', 'smileL', 'smileR', 'rollIn', 'shrug',
          'bIn', 'bMid', 'bOut'];
        const P_KEYS = ['angleX', 'angleY', 'angleZ', 'mouthOpen', 'mouthO', 'mouthSmile', 'eyeL', 'eyeR', 'eyeSmile', 'gazeX', 'gazeY', 'browY', 'mouthWide',
          'browA', 'browIn', 'browDY', 'eyeWide', 'lidAngle', 'mouthFrown'];
        let t = 0, k = 0, r = null;
        for (let si = 0; si < shots.length && !err; si++) {
          const n = Math.max(1, Math.round((shots[si].hold || 1) * fps)), im = await loadImage(shots[si].img);
          for (let i = 0; i < n && !err; i++, k++) {
            t += 1 / fps;
            ring.push(im); if (ring.length > lag + 1) ring.shift();
            if (o.rms) FD.offline.mic(o.rms[k] || 0, 1 / fps);
            if (voiceOn) { const fr = []; while (vi < o.voice.length && o.voice[vi][0] + 0.016 <= t - 1 / fps + 1e-9) fr.push(o.voice[vi++]); FD.offline.voice(fr); }
            if (k % detectEvery === 0) { r = await FD.offline.frame(ring[0], t); capture.offlineFace = r.face; }
            layout(); stepSim(1 / fps); draw(BG, scene);
            if (o.trace) {
              trace.push([r.face ? 1 : 0, ...F_KEYS.map((key) => r.f ? rnd3(r.f[key]) : 0), ...P_KEYS.map((key) => rnd3(P[key])), rnd3(FD.status().micLevel),
                ...(live ? [live.u, live.r, live.d, live.h, live.F.hw, live.gap].map(rnd3) : Array.from(mouthSel.w, rnd3)),
                rnd3(1 - smooth(0.05, 0.20, P.eyeL)), rnd3(1 - smooth(0.05, 0.20, P.eyeR)), ...[vox.w, vox.round, vox.spread, vox.open, vox.gate, vox.speech].map(rnd3), rnd3(lidSm.mix),
                ...[FD._debug.mic.fast, FD._debug.mic.slow, FD._debug.mic.loc, vox.amp || 0, vox.shut].map(rnd3), FD._debug.st.still ? 1 : 0]);
            }
            if (o.save === false || (o.every && k % o.every) || (o.saveFrom !== undefined && (k < o.saveFrom || k >= o.saveTo))) continue;
            // the photo fills a 4:3 panel on the left (cropped to fit), shown the way the person would see it (mirrored or not)
            const pw = Math.round(height * 2 / 3) * 2, Wc = pw + width, fit = Math.max(pw / im.naturalWidth, height / im.naturalHeight);
            if (comp.width !== Wc || comp.height !== height) { comp.width = Wc; comp.height = height; }
            cctx.save(); cctx.beginPath(); cctx.rect(0, 0, pw, height); cctx.clip();
            if (S.mirror) { cctx.translate(pw, 0); cctx.scale(-1, 1); }
            cctx.drawImage(im, (pw - im.naturalWidth * fit) / 2, (height - im.naturalHeight * fit) / 2, im.naturalWidth * fit, im.naturalHeight * fit); cctx.restore();
            cctx.drawImage(canvas, pw, 0);
            const pill = (text, x, y, size) => {
              cctx.font = `600 ${Math.round(size)}px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`; cctx.textAlign = 'center'; cctx.textBaseline = 'middle';
              const bw = cctx.measureText(text).width + size * 1.5, bh = size * 1.9;
              cctx.globalAlpha = 0.72; cctx.fillStyle = '#0d0f16'; cctx.beginPath(); cctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, bh / 4); cctx.fill();
              cctx.globalAlpha = 1; cctx.fillStyle = '#f2f4fa'; cctx.fillText(text, x, y + 1);
            };
            if (o.titles) { pill(o.titles[0], pw / 2, height * 0.06, height / 34); pill(o.titles[1], pw + width / 2, height * 0.06, height / 34); }
            if (shots[si].label) pill(shots[si].label, Wc / 2, height * 0.93, height / 24);
            try { await saveFrame(name + '_' + String(o.every ? (k / o.every) | 0 : k).padStart(4, '0') + '.jpg', comp); } catch (e) { err = String(e); }
          }
          if (o.trace) continue;
          const f = {}, p = {};
          if (r && r.f) for (const key in r.f) f[key] = rnd3(r.f[key]);
          for (const key of [...TRACKED, 'mouthOpen', 'eyeL', 'eyeR']) p[key] = rnd3(P[key]);
          log.push({ shot: shots[si].label || shots[si].img, face: !!(r && r.face), w: rnd3(capture.w), f, P: p });
        }
        // the mouth: the drawings' weights (mw0, mw1, … in the order of model.mouths), or the live mouth's opening, lip shape weights,
        // half width and the gap between the lips in the middle (patch pixels)
        const MK = live ? ['lu', 'lr', 'ld', 'lh', 'lW', 'lG'] : model.mouths.map((n, i) => 'mw' + i);
        if (o.trace) log.push({ keys: ['face', ...F_KEYS, ...P_KEYS, 'mic', ...MK, 'eaL', 'eaR', 'vw', 'vR', 'vS', 'vOpen', 'vGate', 'vSpeech', 'lsm', 'mF', 'mS', 'mL', 'vAmp', 'vShut', 'still'], mouths: model.mouths, live: !!live, voice: voiceOn, rows: trace });
      } catch (e) { err = String(e && e.stack || e); }
      FD.offline.end(); capture.offlineFace = false;
      Object.assign(S, keep); Object.assign(toggles, tg); exprName = en;
      view.fixed = null; view.fixedFrame = false; setFrame(fr || 'full'); paused = false;
      return err ? { error: err, log } : log;
    },
  };
}

main().catch(showErr);
})();
