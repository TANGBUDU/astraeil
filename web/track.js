/* Face capture for the rig: a camera (or a video file) drives the head, eyelids, gaze, brows and mouth; a microphone adds
 * loudness and Mandarin, Japanese or English speech shapes (voice.js). Everything runs in this page: no frame
 * and no sound is sent anywhere.
 *
 *   camera frame -> MediaPipe Face Landmarker (in a worker when possible) -> head pose + 52 expression scores
 *     -> minus the resting values (calibration: taken when capture starts, then drifting slowly)
 *     -> rig units, with a soft limit at the rig's range -> One Euro filter per channel -> eased to the display rate
 *        (the head, while it turns, carried on from the last detection at the speed it was turning)
 *
 * In dim light a webcam slows down to 15 pictures a second; where the browser allows it, the exposure is then held short enough
 * for 30 (see "camera exposure" below).
 *
 * The rig calls FaceDrive.update(dt) once per rendered frame and adds what it returns on top of its own motion.
 * `w` (0..1) says how much a face is being followed: it fades out when the face is lost, and the rig's idle motion
 * and automatic blinking fade back in.
 */
(() => {
'use strict';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { let t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const softsat = (x, L) => L * Math.tanh(x / L);
const dead = (x, d) => (Math.abs(x) <= d ? 0 : x - Math.sign(x) * d);
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
const RAD2DEG = 180 / Math.PI;
const HERE = document.currentScript.src;
const VENDOR = new URL('vendor/mediapipe/', HERE).href;
const Q = new URLSearchParams(location.search);

// ---------------------------------------------------------------- settings (kept in this browser)
const S = { mirror: true, mic: true, preview: false, smileEyes: true, headGain: 1, gazeGain: 1, mouthGain: 1, smoothing: 0.5, camId: '', micId: '' };
try { Object.assign(S, JSON.parse(localStorage.getItem('facedrive.v1') || '{}')); } catch (e) { /* storage may be unavailable */ }
S.lipStability = Number.isFinite(S.lipStability) ? clamp(S.lipStability, 0, 1) : 0.70;
const saveSettings = () => { try { localStorage.setItem('facedrive.v1', JSON.stringify(S)); } catch (e) { /* ignore */ } };
if (Q.has('mirror')) S.mirror = Q.get('mirror') !== '0';
if (Q.has('mic')) S.mic = Q.get('mic') !== '0';
const LIP_LANGS = { auto: '中日英混说', zh: '普通话', ja: '日语', en: '英语' };
const validLang = (key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(LIP_LANGS, key);
if (!validLang(S.lipLanguage)) S.lipLanguage = 'auto';
if (validLang(Q.get('lipLang'))) S.lipLanguage = Q.get('lipLang');

// ---------------------------------------------------------------- One Euro filter (little smoothing when moving fast, more at rest)
const alphaOf = (cutoff, dt) => { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); };
class OneEuro {
  constructor(minCutoff, beta) { this.mc = minCutoff; this.beta = beta; this.x = null; this.dx = 0; this.t = 0; this.v = 0; }
  reset() { this.x = null; this.v = 0; }
  f(x, t, k) {
    if (this.x === null) { this.x = x; this.dx = 0; this.v = 0; this.t = t; return x; }
    const dt = Math.max(1e-3, t - this.t), prev = this.x; this.t = t;
    this.dx += ((x - this.x) / dt - this.dx) * alphaOf(1, dt);
    this.x += (x - this.x) * alphaOf(this.mc * k + this.beta * Math.abs(this.dx), dt);
    this.v += ((this.x - prev) / dt - this.v) * alphaOf(3, dt);          // how fast the output moves: to carry the head on with
    return this.x;
  }
}
// channel: [min cutoff (Hz), beta, time constant of the easing to the display rate (s)]
// lidL/lidR are the levels between blinks. Lip aperture has its own timing in liveStep.
const CH = {
  angleX: [1.0, 0.07, 0.035], angleY: [1.0, 0.07, 0.035], angleZ: [1.0, 0.07, 0.035],
  bodyX: [0.6, 0.02, 0.09], bodyZ: [0.6, 0.02, 0.09],
  gazeX: [1.6, 1.2, 0.03], gazeY: [1.6, 1.2, 0.03],
  browY: [1.5, 1.0, 0.05], browA: [1.2, 0.8, 0.07], browIn: [1.2, 0.8, 0.07], browDY: [1.2, 0.8, 0.07],
  eyeWide: [1.5, 1.0, 0.06], lidAngle: [1.2, 0.8, 0.07], mouthFrown: [1.2, 0.8, 0.07],
  mouthO: [2.2, 1.5, 0.045], mouthWide: [2.2, 1.5, 0.045], mouthSmile: [1.5, 1.0, 0.06],
  lidL: [1.5, 0.8, 0], lidR: [1.5, 0.8, 0], eyeSmile: [1.5, 1.0, 0.08], blush: [0.8, 0.3, 0.25],
};
const filt = {}, tgt = {}, cur = {};
for (const k in CH) { filt[k] = new OneEuro(CH[k][0], CH[k][1]); tgt[k] = cur[k] = (k === 'lidL' || k === 'lidR') ? 1 : 0; }
// the channels that are carried on between detections while they move (see update())
const AHEAD = { angleX: true, angleY: true, angleZ: true };

// ---------------------------------------------------------------- eyelids: a held level, and whole drawn blinks
/* The figure's lids do two things. Most of the time they hold a level: open, or narrowed with a smile, a squint or a look down.
 * It changes slowly, and near open it stays fully open, so the small wobble of the measurement does not show. A blink is not
 * followed picture by picture: once one is seen (both lids drop fast with the blink score up, or an eye is shut), the figure
 * plays a whole drawn blink: closing in 50 ms at most, staying shut while the person's eye is shut and at least 45 ms, then
 * opening in 130 ms, quickly at first. A blink caught only half way down (a quick one, or a slow camera) is still a whole blink, and the
 * lids never sit half shut between two pictures, where the shut drawing and the open eye would both show. */
const LID = { close: 0.05, hold: 0.045, open: 0.13, shutBelow: 0.3, openAbove: 0.4 };
// the rig's eyeL (left of the screen) and eyeR; m is the last measured opening. A blink seen half way down starts half way down
const lid = [0, 1].map(() => ({ shut: false, v: 1, m: 1, phase: 'open', t: 0, from: 1 }));
/** One rendered frame of one lid. A phase that ends within the frame hands the rest of the frame to the next one, so that the
 *  blink moves on in the very frame its picture arrives (at 25 or 30 frames a second every frame counts). */
function lidStep(e, level, dt) {
  if (e.shut && (e.phase === 'open' || e.phase === 'opening')) { e.phase = 'closing'; e.t = 0; e.from = Math.max(0.01, Math.min(e.v, Math.max(0.35, e.m))); }
  e.t += dt;
  if (e.phase === 'closing') {                        // a blink that has started always closes
    const dur = LID.close * Math.max(0.35, e.from), u = Math.min(1, e.t / dur);
    e.v = e.from * (1 - u * u);
    if (u < 1) return e.v;
    e.phase = 'closed'; e.t -= dur;
  }
  if (e.phase === 'closed') {
    e.v = 0;
    if (e.shut) { e.t = Math.min(e.t, LID.hold); return 0; }
    if (e.t < LID.hold) return 0;
    e.phase = 'opening'; e.t = Math.min(e.t - LID.hold, dt);
  }
  if (e.phase === 'opening') {
    const u = Math.min(1, e.t / LID.open);
    e.v = level * (1 - Math.pow(1 - u, 2.5));
    if (u >= 1) e.phase = 'open';
    return e.v;
  }
  e.v += (level - e.v) * ease(dt, 0.06);
  return e.v;
}
function resetMouth() {
  for (const k of ['mouthO', 'mouthWide', 'mouthSmile', 'mouthFrown']) {
    filt[k].reset(); cur[k] = tgt[k] = 0;
  }
  st.lipSpan = 0.29; st.lipGap = st.lipWidth = st.gate = st.gateRaw = st.fall = st.talkW = 0;
  st.lips = null;
  st.still = false; st.movBuf = [];
  st.stillT = st.gateT = st.lastTalk = -1e9;
}
const resetFilters = () => {
  for (const k in filt) filt[k].reset();
  for (const e of lid) Object.assign(e, { shut: false, v: 1, m: 1, phase: 'open', t: 0, from: 1 });
  st.eyeWas = 1; st.eyeT = -1e9; st.dtDet = 1 / 30;
  resetMouth();
  st.ex = exprState();
};
// the expressions' own state (see ingest): how far each is let in, the brows' usual difference, the lids' usual gap
const exprState = () => ({ t: -1, raise: 0, frown: 0, worry: 0, one: 0, wide: 0, mouth: 0, asymBase: null, gapL: null, gapR: null });
// expressions are let in over `rise` seconds and let go over `fall`; one brow up from `one` (the difference of the two against
// its usual), eyes wide from `wide` (the lid gap against its usual); see ingest
// gRaise / gUp / gWide: the brows' height by the landmarks (features bMid) against its rest, for faces whose "up" scores do not
// move (RAVDESS actors 1 and 2 both). gPitch: only with the head this near its resting pitch (a nod changes the height too)
const EXPR = { rise: 0.2, fall: 0.35, one: [0.22, 0.4], wide: [1.2, 1.45], gRaise: [0.08, 0.3], gUp: [0.16, 0.26], gWide: [1.08, 1.2], gPitch: 8 };

// ---------------------------------------------------------------- state
const st = {
  running: false, loading: false, source: '', error: '', note: '',
  face: false, faceWall: -1e9, lastT: -1e9, w: 0,
  fps: 0, fpsN: 0, fpsT: 0, latency: 0, aspect: 4 / 3, f: null, raw: null, gate: 0, gateRaw: 0, offline: false, fails: 0, wait: '',
  eyeWas: 1, eyeT: -1e9, camN: 0, camFps: 0, luma: -1, tDet: -1e9, dtDet: 1 / 30, lipGap: 0, lipSpan: 0.29, lipWidth: 0, talkW: 0, movBuf: [], still: false, stillT: -1e9,
  gateT: -1e9, lastTalk: -1e9, fall: 0, lips: null,
  clock: 0, detClock: 0, startT: 0, lastTick: 0, renderInterval: 0,      // times in seconds except startT, lastTick and renderInterval (ms)
  ex: null,
};
// A mouth that has not moved for a moment is not talking, whatever the microphone hears (someone else, a breath, a phone's own
// noise processing): the figure's mouth then shows the camera's alone. Still: within the last `win` seconds the opening fell
// less than `on` of its top. Moving again: any change above `off` of the top, or, still for `hold` seconds or more (`rise`),
// only a rise above `off` from the lowest point of the window: a held mouth shutting is not talking (let in there, someone
// else's voice opened the figure's mouth again after it shut; a moment of stillness while talking keeps the old way out).
const STILL = { win: 0.4, on: 0.2, off: 0.3, rise: true, hold: 0.3 };
const out = { w: 0, eyeL: 1, eyeR: 1 };
for (const k in CH) out[k] = cur[k];
let onchange = null;
const changed = () => { if (onchange) try { onchange(); } catch (e) { console.error(e); } };

// ---------------------------------------------------------------- engine: worker first, main thread as the fallback
const eng = { mode: '', worker: null, lm: null, ready: false, busy: false, delegate: '', idx: null, pending: new Map(), seq: 0, lastTs: 0, promise: null, wasm: '' };
// Every frame is detected on its own ("IMAGE" mode), and the smoothing is done here, per channel (One Euro). MediaPipe's "VIDEO"
// mode smooths its own output: measured on filmed faces it arrives 10-25 ms later and loses about a quarter of the quick blinks,
// and after an abrupt change (a cut, a still picture) it needs a third of a second to settle. ?mp=video switches to it.
const MP_MODE = Q.get('mp') === 'video' ? 'VIDEO' : 'IMAGE';
const LM_OPTIONS = (delegate) => ({
  baseOptions: { modelAssetPath: VENDOR + 'face_landmarker.task', delegate },
  runningMode: MP_MODE, numFaces: 1,
  minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
});
/** URL of MediaPipe's WASM binary. It is 15 MB, and many servers send it uncompressed, so a gzipped copy (4 MB) is kept next to
 *  it under a neutral name: that one is fetched and inflated here when the browser can; otherwise the plain file is used. */
async function wasmBinary() {
  if (Q.get('wasm') !== 'plain' && typeof DecompressionStream === 'function') {
    try {
      const res = await fetch(VENDOR + 'vision_wasm_internal.wasm.gz.bin');
      if (res.ok) {
        let buf = await res.arrayBuffer();
        const head = new Uint8Array(buf, 0, 4);
        if (head[0] === 0x1f && head[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        if (new Uint8Array(buf, 0, 4).join() === '0,97,115,109') return URL.createObjectURL(new Blob([buf], { type: 'application/wasm' }));
      }
    } catch (e) { console.warn('FaceDrive: gzipped WASM not usable —', e.message); }
  }
  return VENDOR + 'vision_wasm_internal.wasm';
}
function initWorker() {
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(new URL('track-worker.js', HERE)); } catch (e) { reject(e); return; }
    const timer = setTimeout(() => { w.terminate(); reject(new Error('worker timeout')); }, 45000);
    w.onerror = (e) => { clearTimeout(timer); w.terminate(); reject(new Error(e.message || 'worker error')); };
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'ready') { clearTimeout(timer); eng.worker = w; eng.mode = 'worker'; eng.delegate = m.delegate; resolve(); }
      else if (m.type === 'error') { clearTimeout(timer); w.terminate(); reject(new Error(m.message)); }
      else if (m.type === 'result') { const p = eng.pending.get(m.id); if (p) { eng.pending.delete(m.id); p(m); } }
    };
    w.postMessage({ type: 'init', base: VENDOR, wasm: eng.wasm, model: VENDOR + 'face_landmarker.task', delegate: Q.get('delegate') || 'GPU', mode: MP_MODE });
  });
}
async function initMain() {
  const send = window.fetch;      // MediaPipe's usage log is not sent (see track-worker.js)
  window.fetch = (to, how) => (/^https:\/\/odml\.pa\.googleapis\.com\//.test((to && to.url) || to) ? Promise.resolve(new Response('')) : send.call(window, to, how));
  const vision = await import(VENDOR + 'vision_bundle.js');
  const fileset = { wasmLoaderPath: VENDOR + 'vision_wasm_internal.js', wasmBinaryPath: eng.wasm };
  if (Q.get('delegate') !== 'CPU') {
    try { eng.lm = await vision.FaceLandmarker.createFromOptions(fileset, LM_OPTIONS('GPU')); eng.delegate = 'GPU'; } catch (e) { eng.lm = null; }
  }
  if (!eng.lm) { eng.lm = await vision.FaceLandmarker.createFromOptions(fileset, LM_OPTIONS('CPU')); eng.delegate = 'CPU'; }
  eng.mode = 'main';
}
function initEngine() {
  if (!eng.promise) {
    eng.promise = (async () => {
      if (!eng.wasm) eng.wasm = await wasmBinary();
      if (Q.get('worker') !== '0' && typeof Worker === 'function' && typeof createImageBitmap === 'function') {
        try { await initWorker(); } catch (e) { console.warn('FaceDrive: worker unavailable, running on the main thread —', e.message); }
      }
      if (!eng.mode) await initMain();
      eng.ready = true;
    })().catch((e) => { eng.promise = null; throw e; });
  }
  return eng.promise;
}
/** One detection. `ts` (ms) must increase from call to call. Resolves to { face, bs, mat, lm, names? }. */
async function detect(source, ts) {
  ts = Math.max(Math.round(ts), eng.lastTs + 1); eng.lastTs = ts;
  if (eng.mode === 'worker') {
    const bitmap = await createImageBitmap(source);
    return new Promise((resolve) => {
      const id = ++eng.seq;
      eng.pending.set(id, resolve);
      eng.worker.postMessage({ type: 'frame', bitmap, ts, id }, [bitmap]);
    });
  }
  const t0 = performance.now();
  const r = MP_MODE === 'VIDEO' ? eng.lm.detectForVideo(source, ts) : eng.lm.detect(source);
  const ms = performance.now() - t0;
  const face = r.faceLandmarks.length > 0 && r.faceBlendshapes.length > 0 && r.facialTransformationMatrixes.length > 0;
  if (!face) return { face: false, ts, ms };
  const cats = r.faceBlendshapes[0].categories, pts = r.faceLandmarks[0];
  const bs = new Float32Array(cats.length); for (let i = 0; i < cats.length; i++) bs[i] = cats[i].score;
  const lm = new Float32Array(pts.length * 3);
  for (let i = 0; i < pts.length; i++) { lm[i * 3] = pts[i].x; lm[i * 3 + 1] = pts[i].y; lm[i * 3 + 2] = pts[i].z; }
  return { face: true, ts, ms, bs, lm, mat: r.facialTransformationMatrixes[0].data, names: eng.idx ? null : cats.map((c) => c.categoryName) };
}

// ---------------------------------------------------------------- what a detection says about the face
/** Raw measurements: head angles in degrees (yaw + = nose towards the right of the image, pitch + = nodding down,
 *  roll + = tilting towards the left of the image), head position in the model's cm, and expression scores. */
function features(r) {
  if (r.names && !eng.idx) { eng.idx = {}; r.names.forEach((n, i) => { eng.idx[n] = i; }); }
  const b = r.bs, I = eng.idx, m = r.mat, lm = r.lm, asp = st.aspect;
  const g = (n) => b[I[n]] || 0;
  const sx = Math.hypot(m[0], m[1], m[2]) || 1, sy = Math.hypot(m[4], m[5], m[6]) || 1, sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const pitch = Math.asin(clamp(-m[9] / sz, -1, 1)) * RAD2DEG, yaw = Math.atan2(m[8] / sz, m[10] / sz) * RAD2DEG;
  const roll = Math.atan2(m[1] / sx, m[5] / sy) * RAD2DEG;
  // distances in the picture, between landmarks of the face mesh (33/263 outer eye corners, 61/291 mouth corners, 13/14 inner lips,
  // 133/362 inner eye corners, 159-145 and 386-374 the lids, 468/473 the iris centres)
  const X = (i) => lm[i * 3] * asp, Y = (i) => lm[i * 3 + 1], D = (a, c) => Math.hypot(X(a) - X(c), Y(a) - Y(c));
  const eyes = D(33, 263) || 0.05, wR = D(33, 133) || 0.02, wL = D(362, 263) || 0.02;
  const iris = lm.length >= 478 * 3 ? ((X(468) - (X(33) + X(133)) / 2) / wR + (X(473) - (X(362) + X(263)) / 2) / wL) / 2 : 0;
  const lookBs = ((g('eyeLookOutLeft') + g('eyeLookInRight')) - (g('eyeLookInLeft') + g('eyeLookOutRight'))) / 2;
  // the brows by the landmarks (the scores miss them on some faces: on heavy brows "down" rests at 0.6 and "up" never leaves 0):
  // the height above the line through the eye's corners, over the eye distance, of the brow's inner end (107 / 336), middle
  // (105 / 334) and outer end (70 / 300), the two sides averaged
  const above = (a, c, p) => Math.abs((X(c) - X(a)) * (Y(p) - Y(a)) - (Y(c) - Y(a)) * (X(p) - X(a))) / (D(a, c) || 0.02) / eyes;
  const bIn = (above(33, 133, 107) + above(362, 263, 336)) / 2, bMid = (above(33, 133, 105) + above(362, 263, 334)) / 2;
  const bOut = (above(33, 133, 70) + above(362, 263, 300)) / 2;
  return {
    yaw, pitch, roll, tx: m[12], ty: m[13], tz: m[14],
    jaw: g('jawOpen'), lip: D(13, 14) / (D(61, 291) || 0.05), mw: D(61, 291) / eyes,      // lip gap over mouth width; mouth width over eye distance
    smile: (g('mouthSmileLeft') + g('mouthSmileRight')) / 2, pucker: g('mouthPucker'), funnel: g('mouthFunnel'),
    browIn: g('browInnerUp'), browOut: (g('browOuterUpLeft') + g('browOuterUpRight')) / 2, browDown: (g('browDownLeft') + g('browDownRight')) / 2,
    blinkL: g('eyeBlinkLeft'), blinkR: g('eyeBlinkRight'), earL: D(386, 374) / wL, earR: D(159, 145) / wR,      // "Left" = the person's left eye
    lookH: 0.5 * lookBs + 2.25 * iris,      // + = towards the person's left; the score and the iris position, half each (about -1..1)
    lookV: ((g('eyeLookUpLeft') + g('eyeLookUpRight')) - (g('eyeLookDownLeft') + g('eyeLookDownRight'))) / 2,
    lookDown: (g('eyeLookDownLeft') + g('eyeLookDownRight')) / 2, stretch: (g('mouthStretchLeft') + g('mouthStretchRight')) / 2,
    // only looked at by the offline checks (tools/capture_quality.py)
    close: g('mouthClose'), lowerDown: (g('mouthLowerDownLeft') + g('mouthLowerDownRight')) / 2, upperUp: (g('mouthUpperUpLeft') + g('mouthUpperUpRight')) / 2,
    press: (g('mouthPressLeft') + g('mouthPressRight')) / 2,
    squintL: g('eyeSquintLeft'), squintR: g('eyeSquintRight'),
    // the expressions (brows, eyes and mouth below), per side where it can differ ("Left" = the person's left)
    browDownL: g('browDownLeft'), browDownR: g('browDownRight'), browOutL: g('browOuterUpLeft'), browOutR: g('browOuterUpRight'),
    wideL: g('eyeWideLeft'), wideR: g('eyeWideRight'), frown: (g('mouthFrownLeft') + g('mouthFrownRight')) / 2,
    sneer: (g('noseSneerLeft') + g('noseSneerRight')) / 2, puff: g('cheekPuff'), smileL: g('mouthSmileLeft'), smileR: g('mouthSmileRight'),
    rollIn: (g('mouthRollLower') + g('mouthRollUpper')) / 2, shrug: g('mouthShrugLower'),
    bIn, bMid, bOut,
  };
}

// ---------------------------------------------------------------- calibration: the resting pose and face
const CAL_POSE = ['yaw', 'pitch', 'roll', 'tx', 'ty', 'tz', 'lookH', 'lookV'];
const CAL_MIN = ['jaw', 'lip', 'blinkL', 'blinkR', 'browDown', 'stretch'];                   // at rest these are at their lowest
const CAL_REST = ['smile', 'pucker', 'funnel', 'browIn', 'browOut', 'mw', 'earL', 'earR', 'bIn', 'bMid', 'bOut'];   // these rest somewhere in the middle
const CAL_ALL = [...CAL_POSE, ...CAL_MIN, ...CAL_REST];
const DARK = 14;                         // average picture brightness (0..255) below which the lens is taken as covered, or the room as too dark
const CAL_T = 0.8;                       // seconds of a steady head that make a calibration
const cal = { ready: false, buf: [], t0: 0, steady: 0, tPrev: 0, prev: null };
function median(a) { const s = Float64Array.from(a).sort(), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
function calibrate(f, t) {
  const dt = clamp(t - cal.tPrev, 0, 0.25), p = cal.prev;
  cal.tPrev = t; cal.prev = f;
  if (!cal.ready) {
    // the resting values are the medians of the last steady stretch; a head that never holds still is taken as it is after 2.5 s
    if (!cal.buf.length) { cal.t0 = t; cal.steady = t; }
    if (p && dt > 0 && Math.hypot(f.yaw - p.yaw, f.pitch - p.pitch, f.roll - p.roll) / dt > 35) cal.steady = t;
    cal.buf.push({ t, f });
    const from = Math.max(cal.steady, t - 1.0);
    let run = cal.buf.filter((s) => s.t >= from);
    if (run.length < 3) run = cal.buf.slice(-3);
    for (const k of CAL_ALL) cal[k] = median(run.map((s) => s.f[k]));
    if ((t - cal.steady >= CAL_T && run.length >= 6) || t - cal.t0 >= 2.5) {
      // A person already talking during calibration can have the lips open on
      // most frames. Estimate rest from the lower end, ignoring isolated outliers.
      for (const key of ['jaw', 'lip']) {
        const values = Float64Array.from(cal.buf, s => s.f[key]).sort();
        const low = values[Math.floor(values.length * 0.12)];
        const high = values[Math.floor(values.length * 0.88)];
        // Even the low end can be an open vowel if capture starts mid-sentence.
        // Preserve a steady, naturally parted rest, but cap a moving estimate.
        if (key === 'lip' && high - low > 0.055) cal.lip = Math.min(low, 0.055);
        else if (cal[key] - low > 0.03) cal[key] = lerp(cal[key], low, 0.65);
      }
      cal.ready = true; cal.buf = []; resetMouth(); changed();
    }
    return;
  }
  // slow drift, only while the head is near its resting pose: a new way of sitting is taken over in about half a minute
  if (Math.abs(f.yaw - cal.yaw) < 10 && Math.abs(f.pitch - cal.pitch) < 10 && Math.abs(f.roll - cal.roll) < 8) {
    for (const key of CAL_POSE) cal[key] += (f[key] - cal[key]) * dt / 35;
    // the resting face only while the face is at rest: mouth shut, no smile, eyes open
    if (f.jaw - cal.jaw < 0.05 && f.smile - cal.smile < 0.1 && Math.max(f.blinkL - cal.blinkL, f.blinkR - cal.blinkR) < 0.12) {
      for (const key of CAL_REST) cal[key] += (f[key] - cal[key]) * dt / 120;
    }
  }
  // Recover from a steady open-mouth calibration once a real closure arrives.
  if ((cal.lip > 0.07 || f.lip < 0.025) && f.lip < cal.lip - 0.035)
    cal.lip += (f.lip - cal.lip) * ease(dt, 0.065);
  for (const key of CAL_MIN) cal[key] += (f[key] - cal[key]) * dt / (f[key] < cal[key] ? 2 : 900);
}
function recalibrate() {
  cal.ready = false; cal.buf = []; cal.prev = null;
  resetMouth(); voxReset();
  changed();
}

// ---------------------------------------------------------------- measurements -> rig channels
/** Eyelid opening, 1 open .. 0 shut. It follows how far apart the lids are in the picture, compared with their usual gap: shut
 *  below a third of it, half-lidded around 0.55 (narrowed eyes stay narrowed instead of flickering between open and shut),
 *  open from 0.88. The blink score only confirms a blink; in between it is too noisy, more so behind glasses. */
function eyeOpen(blink, rest, lookDown, ear, earRest) {
  const r = ear / Math.max(0.12, earRest);
  const byGap = r < 0.55 ? 0.45 * smooth(0.33, 0.55, r) : 0.45 + 0.55 * clamp((r - 0.55) / 0.33, 0, 1);
  const byScore = 1 - smooth(rest + 0.30, rest + 0.52, blink - 0.15 * Math.max(0, lookDown - 0.15));
  return Math.min(byGap, byScore);
}
// Once per camera picture, independent of the display and audio clocks. Average
// adjacent measurements to cancel alternating landmark errors. Within a small
// dead band keep the previous value. A clear motion can cross the band at once.
function trackLips(gap, width, t) {
  const p = st.lips, k = S.lipStability;
  if (!p || t - p.t > 0.2 || t <= p.t) {
    st.lips = { t, gap, width, w: width, dg: 0, dw: 0, dt: 0,
      lastOpen: gap > 0.05 ? t : -1e9, onset: false, blip: -1e9 };
    st.lipGap = gap;
    return;
  }
  const dt = t - p.t;
  // At low frame rates give the newest picture more weight.
  const mix = Math.min(0.5, 0.66 * k) * clamp(0.036 / dt, 0, 1);
  const follow = (x, prev, delta, y, unit) => {
    const clear = smooth(1.8, 3.6, Math.abs(x - y) / unit);
    // An immediate reversal of similar size is a common tracking error, even
    // when the jump is large. Average the pair until motion is consistent.
    let weight = mix * (1 - 0.78 * clear);
    const dx = x - prev;
    if (dx * delta < 0 && dt + p.dt < 0.145) {
      const reversal = 1 - smooth(0.22, 0.70, Math.abs(dx + delta) / Math.max(unit, Math.abs(delta)));
      weight = lerp(weight, 0.5, reversal * smooth(0, 0.7, k));
    }
    const change = lerp(x, prev, weight) - y;
    const fast = smooth(0.7, 2.7, Math.abs(change) / unit);
    const steady = 1 - smooth(0.05, 0.38, Math.abs(x - prev) / unit);
    const gain = lerp(1, ease(dt, 0.056), k * (1 - fast) * (1 - 0.42 * steady));
    return y + gain * dead(change, k * unit * 0.57 * (1 - fast) * (1 - 0.62 * steady));
  };
  let g = follow(gap, p.gap, p.dg, st.lipGap, 0.029);
  // Preserve a brief b/p/m contact. In the opposite direction a lone large
  // reading after a rest gets only a tiny lead-in until the next camera picture.
  if (gap <= 0.05 && p.onset && dt < 0.080) p.blip = t;
  p.onset = gap > 0.05 && p.gap <= 0.05;
  if (gap <= 0.05) g = gap;
  else if (p.onset && dt < 0.080) {
    const suspect = t - p.lastOpen > 0.18 || t - p.blip < 0.16;
    const limit = suspect ? 0.046 : dt <= 0.045 ? 0.106 : 0.14;
    g = lerp(g, Math.min(0.87 * gap, limit), smooth(0, 0.65, k));
  }
  st.lipGap = g;
  p.w = follow(width, p.width, p.dw, p.w, 0.013);
  p.dg = gap - p.gap; p.dw = width - p.width; p.dt = dt;
  if (gap > 0.05) p.lastOpen = t;
  p.gap = gap; p.width = width; p.t = t;
}
/** One detection, of a picture taken at `t` (s); `back` (s) is how long ago that was (the time the detection took). */
function ingest(r, t, back) {
  st.fpsN++;
  // how far apart the detections come (a camera in dim light delivers 15 pictures a second instead of 30)
  if (t - st.tDet < 0.5 && t > st.tDet) st.dtDet += (clamp(t - st.tDet, 0.015, 0.25) - st.dtDet) * 0.15;
  st.tDet = t; st.detClock = st.clock - (back || 0);
  if (!r.face) { st.face = false; return; }
  const f = features(r);
  if (t - st.lastT > 0.6) resetFilters();                 // the face was away: do not sweep in from stale values
  st.face = true; st.lastT = t; st.f = f; st.raw = r;
  calibrate(f, t);
  const K = lerp(2.0, 0.45, S.smoothing), mir = S.mirror ? 1 : -1, hg = S.headGain;
  const F = (name, v) => { tgt[name] = filt[name].f(v, t, K); };

  // head: a mirror image turns and tilts the way the person does; the rig's sliders run to 30
  const dyaw = f.yaw - cal.yaw, dpitch = f.pitch - cal.pitch, droll = f.roll - cal.roll;
  F('angleX', softsat(-mir * dyaw * 1.5 * hg, 30));
  F('angleY', softsat(-dpitch * 1.9 * hg, 30));
  F('angleZ', softsat(mir * droll * 1.8 * hg, 30));
  // body: shifting sideways in front of the camera sways and leans the upper body
  const dx = (f.tx - cal.tx) / Math.max(10, -cal.tz);
  F('bodyX', clamp(-mir * dx * 30 * hg, -9, 9));
  F('bodyZ', clamp(-mir * dx * 14 * hg + mir * droll * 0.2 * hg, -9, 9));

  // smile: the score (a wide-open jaw raises it too, so that part is taken off) and how much wider the mouth is, half each
  const jawD = Math.max(0, f.jaw - cal.jaw), lipD = Math.max(0, f.lip - cal.lip);
  const smileScore = Math.max(0, f.smile - cal.smile - 0.55 * Math.max(0, jawD - 0.1)) / Math.max(0.3, 0.9 - cal.smile);
  const smileN = clamp(0.5 * smileScore + 0.5 * clamp((f.mw - cal.mw) / 0.19, 0, 1.2), 0, 1);
  // The jaw helps to detect activity, but can still be down when the lips meet on b/p/m.
  // Keep aperture independent of the slower expression filters.
  trackLips(lipD, f.mw, t);
  if (!st.lipWidth) st.lipWidth = cal.mw;
  if (st.lipGap > 0.055 && cal.ready && !st.still) {
    st.lipSpan = clamp(Math.max(st.lipGap, st.lipSpan - 0.009 * st.dtDet), 0.23, 0.37);
    st.lipWidth += (st.lips.w - st.lipWidth) * ease(st.dtDet, 1.6);
  }
  const openRaw = clamp(Math.max((jawD - 0.015) / 0.36, (lipD - 0.02) / 0.30), 0, 1);
  // One clear opening, or two consecutive smaller ones. A single noisy landmark on a
  // resting lip must not give a nearby speaker control for the following syllables.
  if (openRaw >= SYNC.gateMin && (st.gateRaw >= SYNC.gateMin || openRaw >= 0.22))
    st.gateT = st.offline ? st.clock : performance.now() / 1000;
  st.gateRaw = openRaw;
  // has the mouth moved lately? Talking shuts it most of the way between syllables; a mouth held open stays near its widest.
  // How far the opening fell from its top within the last STILL.win seconds, as a share of the top (without the cap at 1:
  // a wide-open mouth that talks would sit at the cap). Below 0.2 over 0.45 s: held open 96-100% of the frames of the silent
  // clips, talking 0.2-5% (the four filmed talkers and Tao; tools/still_check.py)
  const mo = Math.max(0, (jawD - 0.015) / 0.36, (lipD - 0.02) / 0.30), mb = st.movBuf;
  mb.push(t, mo);
  while (mb.length > 2 && mb[0] < t - STILL.win) mb.splice(0, 2);
  let hi = 0, lo = Infinity;
  for (let i = 1; i < mb.length; i += 2) { if (mb[i] > hi) hi = mb[i]; if (mb[i] < lo) lo = mb[i]; }
  const enough = mb.length >= 6 && t - mb[0] > 0.6 * STILL.win, top = Math.max(hi, 0.32);
  const rel = enough ? (hi - lo) / top : 1, rise = enough ? (mo - lo) / top : 1;
  // how far the opening fell back below an earlier top inside the window: talking does (a syllable shuts the mouth part way
  // every 0.2 s or so); a mouth that only opens, as one opened in silence, does not
  let pm = 0, drop = 0;
  for (let i = 1; i < mb.length; i += 2) { if (mb[i] > pm) pm = mb[i]; else if (pm - mb[i] > drop) drop = pm - mb[i]; }
  st.fall = enough ? drop / top : 0;
  const was = st.still, held = was && STILL.rise && t - st.stillT >= STILL.hold;
  st.still = was ? (held ? rise : rel) < STILL.off : rel < STILL.on;
  if (st.still && !was) st.stillT = t;
  // the shape of the lips, for the drawings with rounded lips (u, o) and spread lips (i, e). Rounded: the pucker or funnel score,
  // confirmed by the mouth getting narrower (a frown raises the scores as well). Spread: the mouth wider than at rest, or its
  // corners pulled out. A smile spreads the lips too; the rig shows the open smile then, it goes before the spread lips
  const slim = cal.mw - f.mw;                                    // how much narrower than at rest
  const round = clamp(Math.min(Math.max((f.funnel - cal.funnel) / 0.25, (f.pucker - cal.pucker) / 0.35), (slim + 0.02) / 0.07), 0, 1);
  F('mouthO', smooth(0.35, 0.8, round));
  F('mouthWide', smooth(0.3, 0.8, clamp(Math.max((-slim - 0.01) / 0.05, (f.stretch - cal.stretch) / 0.08) - round, 0, 1)));
  F('mouthSmile', smooth(0.3, 0.7, smileN));
  F('blush', 0.3 * smooth(0.5, 0.95, smileN));

  // eyes: both lids move together unless it is clearly a wink; when the head is turned, the far eye copies the near one
  let oL = eyeOpen(f.blinkL, cal.blinkL, f.lookDown, f.earL, cal.earL), oR = eyeOpen(f.blinkR, cal.blinkR, f.lookDown, f.earR, cal.earR);
  let lids = Math.max(f.earL / Math.max(0.12, cal.earL), f.earR / Math.max(0.12, cal.earR));    // the more open eye: a wink is not a squint
  if (dyaw > 14) { oL = oR; lids = f.earR / Math.max(0.12, cal.earR); } else if (dyaw < -14) { oR = oL; lids = f.earL / Math.max(0.12, cal.earL); }
  // a big smile shuts the eyes into arcs, but only once the person's own eyes are half shut with it: many people smile broadly
  // with their eyes wide open, and the figure would sit there with its eyes shut. A smile alone narrows them a little.
  const beam = S.smileEyes ? smooth(0.7, 0.95, smileN) * smooth(0.35, 0.5, 1 - Math.min(1, lids)) : 0;
  const seeing = Math.min(oL, oR) > 0.6;
  // a quick blink is often caught only half way down (one picture out of thirty a second): a sudden drop of both eyes, with the
  // blink score up, counts as a whole blink. Eyes that narrow slowly do not trigger it, nor does a wink, nor a quick look down
  // (the lids follow the eyes down, but the blink score hardly moves)
  const both = Math.max(oL, oR), scoreUp = Math.max(f.blinkL - cal.blinkL, f.blinkR - cal.blinkR);
  const quick = st.eyeWas >= 0.75 && both <= 0.62 && st.eyeWas - both >= 0.25 && t - st.eyeT < 0.15 && scoreUp > 0.2;
  st.eyeWas = both; st.eyeT = t;
  const link = 1 - smooth(0.35, 0.6, Math.abs(oL - oR)), avg = (oL + oR) / 2, narrow = (1 - 0.15 * smooth(0.3, 0.75, smileN)) * (1 - 0.95 * beam);
  // in a wink the open eye narrows a little too: shown wide open, the wink reads better
  const wide = (o) => Math.min(1, o * lerp(1.5, 1, link));
  if (oL > oR) { oL = lerp(wide(oL), avg, link) * narrow; oR = lerp(oR, avg, link) * narrow; }
  else { oR = lerp(wide(oR), avg, link) * narrow; oL = lerp(oL, avg, link) * narrow; }
  // the rig's eyeL is the eye on the left of the screen: the person's left eye in a mirror image. Shut (with some hysteresis)
  // starts a blink; otherwise the lids hold a level: fully open from 0.88, down to a narrow squint at 0.35
  const mL = S.mirror ? oL : oR, mR = S.mirror ? oR : oL;
  lid[0].m = mL; lid[1].m = mR;
  lid[0].shut = quick || mL < (lid[0].shut ? LID.openAbove : LID.shutBelow);
  lid[1].shut = quick || mR < (lid[1].shut ? LID.openAbove : LID.shutBelow);
  // (a shut eye says nothing about the level: the lid opens again to where it was before the blink)
  if (!lid[0].shut) F('lidL', clamp(0.35 + 0.65 * (mL - 0.35) / 0.53, 0.35, 1));
  if (!lid[1].shut) F('lidR', clamp(0.35 + 0.65 * (mR - 0.35) / 0.53, 0.35, 1));
  F('eyeSmile', smooth(0.35, 0.8, smileN));
  // gaze: held while the lids are down (a closing eye reads as "looking down"); up and down is followed only a little, the
  // scores for it also move with the brows and the mouth
  if (seeing) {
    F('gazeX', softsat(-mir * dead(f.lookH - cal.lookH, 0.05) * 1.7 * S.gazeGain, 1));
    F('gazeY', clamp(dead(f.lookV - cal.lookV, 0.12) * 1.2 * S.gazeGain, -0.7, 0.7));
  }

  // brows: raised = both scores above rest; a frown = the "down" score; troubled = the inner ends up more than the outer ones.
  // Scores below rest are ignored: they also drop in a blink and in a smile, and the brows would twitch with every blink; a
  // broad smile scrunches the brows down too (Emily's highest "down" scores are laughs), it is not a frown. Talking flicks the
  // brows for a few hundredths of a second (Tao, behind glasses: 89 frowns in 127 s, half of them shorter than 0.08 s); an
  // expression is held, so each is let in over EXPR.rise and let go over EXPR.fall. A frown narrows the eyes into a glare
  // (lower by the nose) and pulls the mouth's corners down, as drawn faces do; troubled brows make the eyes droop.
  const ex = st.ex || (st.ex = exprState()), edt = ex.t < 0 ? 0 : clamp(t - ex.t, 0, 0.25);
  ex.t = t;
  const hold = (k, v) => { ex[k] += (v - ex[k]) * (1 - Math.exp(-edt / (Math.abs(v) > Math.abs(ex[k]) ? EXPR.rise : EXPR.fall))); return ex[k]; };
  if (seeing) {
    const dIn = f.browIn - cal.browIn, dOut = f.browOut - cal.browOut;
    // the brows' own height (landmarks) as a share of its rest: RAVDESS actor 2 surprised +28%, people talking up to +16%
    const gUp = Math.abs(dpitch) < EXPR.gPitch && cal.bMid > 0.02 ? f.bMid / cal.bMid - 1 : 0;
    const raise = hold('raise', Math.max(clamp(((dIn + dOut) / 2 - 0.06) * 2.4, 0, 1), smooth(EXPR.gRaise[0], EXPR.gRaise[1], gUp)));
    const frown = hold('frown', clamp((f.browDown - cal.browDown - 0.05) * 5.5, 0, 1) * (1 - smooth(0.35, 0.75, smileN)));
    const worry = hold('worry', clamp((dIn - dOut - 0.1) * 3, 0, 1) * (1 - frown));
    F('browY', raise - 0.8 * frown + 0.2 * worry);
    F('browA', 0.9 * frown - 0.9 * worry);
    F('browIn', 0.7 * frown + 0.35 * worry);
    F('lidAngle', 0.8 * smooth(0.35, 0.85, frown) - 0.45 * smooth(0.3, 0.85, worry));
    // one brow up: the difference between the two sides against its own average over the last 8 s (people, and head turns,
    // differ in it by up to 0.3), only with the face to the camera. "Left" is the person's left: the screen's left in a mirror
    const asym = (f.browOutL - f.browOutR) - (f.browDownL - f.browDownR);
    if (ex.asymBase === null) ex.asymBase = asym;
    ex.asymBase += (asym - ex.asymBase) * edt / 8;
    const r = asym - ex.asymBase, one = hold('one', Math.abs(dyaw) < 12 ? smooth(EXPR.one[0], EXPR.one[1], Math.abs(r)) * Math.sign(r) : 0);
    F('browDY', mir * one);
    // eyes wide open: both lid gaps wider than their usual (their average while open, over the last 6 s: the resting gap taken
    // at the start can be a blink), with the brows up, as in surprise
    for (const [k, e] of [['gapL', f.earL], ['gapR', f.earR]]) {
      if (ex[k] === null) ex[k] = Math.max(0.1, e);
      if (e > 0.8 * ex[k]) ex[k] += (e - ex[k]) * edt / 6;
    }
    const gapUp = Math.min(f.earL / ex.gapL, f.earR / ex.gapR);
    // (or a little wider with the brows clearly up by the landmarks: surprise on a face whose scores miss the brows)
    F('eyeWide', hold('wide', Math.max(smooth(EXPR.wide[0], EXPR.wide[1], gapUp) * smooth(0.1, 0.35, raise),
      smooth(EXPR.gWide[0], EXPR.gWide[1], gapUp) * smooth(EXPR.gUp[0], EXPR.gUp[1], gUp))));
  }
  // the mouth's corners down: with a frown, or the person's own (the face model rarely scores it above 0.1); a smile wins
  F('mouthFrown', hold('mouth', Math.max(0.75 * smooth(0.4, 0.9, ex.frown), clamp((f.frown - 0.06) / 0.25, 0, 1))) * (1 - smooth(0.2, 0.5, smileN)));
}

// ---------------------------------------------------------------- microphone: loudness for the mouth (and the vowels, below)
const mic = { ctx: null, an: null, src: null, buf: null, stream: null, on: false, level: 0, floor: -58, peak: -30, label: '',
  fast: 0, slow: 0, loc: 0, clock: 0, voiceT: -1e9, energy: 0, request: 0 };
function resetLevels() {
  mic.level = mic.fast = mic.slow = mic.loc = mic.energy = 0;
  mic.floor = -58; mic.peak = -30; mic.voiceT = -1e9;
  st.talkW = 0; st.lastTalk = -1e9;
}
/** Loudness (RMS of a short block) -> 0..1 above the room's noise, quick to rise and a little slower to fall. Also two followers
 *  of it for the lip flaps: `fast` dips between syllables, `slow` holds the loudness of the phrase. */
function micFeed(rms, dt) {
  const db = 20 * Math.log10(rms + 1e-7);
  mic.floor += (db - mic.floor) * Math.min(1, dt / (db < mic.floor ? 0.3 : 15));
  mic.floor = clamp(mic.floor, -90, -32);
  mic.peak = Math.max(db, mic.floor + 26, mic.peak - 3 * dt);
  const lv = clamp((db - mic.floor - 9) / (mic.peak - mic.floor - 9), 0, 1);
  // Absolute distance from the local noise floor, independent of the last loud peak.
  // Keep quiet syllables audible but release promptly once the room goes quiet.
  const energy = smooth(4, 12, db - mic.floor);
  mic.energy += (energy - mic.energy) * ease(dt, energy > mic.energy ? 0.012 : 0.038);
  mic.level += (lv - mic.level) * ease(dt, lv > mic.level ? 0.025 : 0.085);
  mic.fast += (lv - mic.fast) * ease(dt, lv > mic.fast ? 0.012 : 0.03);
  mic.slow += (lv - mic.slow) * ease(dt, lv > mic.slow ? 0.012 : 0.35);
  mic.loc += (lv - mic.loc) * ease(dt, lv > mic.loc ? 0.012 : SYNC.locTau || 0.12);
  mic.clock += dt;
  if (lv > 0.12) mic.voiceT = mic.clock;
}
/** Someone is speaking (a short pause inside a phrase still counts). While the voice front end runs, only with a voiced frame
 *  lately: a breath or a lip smack is loud too, and flapped the lips of a mouth held open without a sound. */
const speaking = () => mic.on && mic.clock - mic.voiceT < 0.2 &&
  (!vox.mouth || vox.clock - vox.seen > 0.25 || vox.tf - vox.voicedT < 0.3);
function micStep(dt) {
  if (!mic.on || !mic.an) return;
  mic.an.getFloatTimeDomainData(mic.buf);
  let s = 0; for (let i = 0; i < mic.buf.length; i++) s += mic.buf[i] * mic.buf[i];
  micFeed(Math.sqrt(s / mic.buf.length), dt);
}
function audioContext() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('no Web Audio');
  if (!mic.ctx) mic.ctx = new AC();
  if (mic.ctx.state === 'suspended' || mic.ctx.state === 'interrupted') mic.ctx.resume().catch(() => {});
  return mic.ctx;
}
/** Analysis and playback are separate routes. Switching off lip sync must
 *  leave the file audible and never route the live microphone to the speakers. */
function listenTo(node) {
  const ctx = audioContext();
  mic.an = ctx.createAnalyser(); mic.an.fftSize = 1024; mic.an.smoothingTimeConstant = 0;
  mic.buf = new Float32Array(mic.an.fftSize);
  mic.src = node; node.connect(mic.an);
  mic.on = true; resetLevels();
  voxListen(node);
}
// devices that are not a real camera or microphone: a virtual cable carries no voice, and a virtual camera would show this very figure
const VIRTUAL_MIC = /cable|vb-audio|virtual|stereo mix|立体声混音|ステレオ ミキサー|voicemeeter/i;
const VIRTUAL_CAM = /obs|virtual|snap camera|xsplit|manycam|ndi|droidcam|iriun|camo|epoccam/i;
const wantMic = (id) => ({ echoCancellation: true, noiseSuppression: true, autoGainControl: false, ...(id ? { deviceId: { exact: id } } : {}) });
const wantCam = (id) => ({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }) });
/** If no device was chosen by hand and the browser handed out a virtual one, the id of a real one (or ''). */
async function realDevice(track, kind, chosen, virtual) {
  if (chosen || !track || !virtual.test(track.label)) return '';
  const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const real = list.find((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label && !virtual.test(d.label));
  return real ? real.deviceId : '';
}
async function openMic() {
  let s;
  try { s = await navigator.mediaDevices.getUserMedia({ audio: wantMic(S.micId) }); }
  catch (e) { if (!S.micId) throw e; S.micId = ''; s = await navigator.mediaDevices.getUserMedia({ audio: wantMic('') }); }
  const real = await realDevice(s.getAudioTracks()[0], 'audioinput', S.micId, VIRTUAL_MIC);
  if (real) { s.getTracks().forEach((t) => t.stop()); s = await navigator.mediaDevices.getUserMedia({ audio: wantMic(real) }); }
  return s;
}
function useMic(stream) {
  mic.stream = stream;
  const track = stream.getAudioTracks()[0];
  mic.label = track.label;
  track.addEventListener('ended', () => {
    if (mic.stream !== stream) return;
    stopMic(); st.note = '麦克风已断开，口型暂时只看摄像头'; changed();
  });
  listenTo(audioContext().createMediaStreamSource(stream));
}
async function startMic() {
  stopMic();
  const id = mic.request;
  try { audioContext(); } catch (e) { /* reported below */ }       // created while the click that asked for it is still being handled
  try {
    const stream = await openMic();
    if (id !== mic.request || !S.mic || !st.running || st.source !== 'camera') {
      stream.getTracks().forEach((t) => t.stop()); return;
    }
    useMic(stream); st.note = '';
  } catch (e) {
    if (id !== mic.request) return;
    stopMic(); throw e;
  }
}
function stopMic() {
  mic.request++;
  voxStop();
  if (mic.stream) mic.stream.getTracks().forEach((t) => t.stop());
  if (mic.src) try { mic.src.disconnect(mic.an); } catch (e) { /* already gone */ }
  mic.stream = mic.src = mic.an = null; mic.on = false; mic.label = ''; resetLevels();
}

// ---------------------------------------------------------------- the voice: Mandarin, Japanese and English
/* voice.js gives a probability for each lip shape every 16 ms.
 * voice-front.js computes features from the microphone in an AudioWorklet. While the lips are
 * moving, vowels help distinguish round and spread shapes. A tracked face controls aperture.
 * Audio files without a face use the speech model for both. ?voice=0 skips the classifier. */
const VOX_ON = Q.get('voice') !== '0';
// A short camera hold covers small syllables. Use the local audio envelope
// and a one-hop estimate for onset timing. ?sync=0 skips this assistance.
const SYNC = { gateMin: 0.10, gateHold: 0.18, hold: 0.075, locTau: 0.12, loud: 1, uTau: 0.020 };
if (Q.get('sync') === '0') Object.assign(SYNC, { gateHold: 0, loud: 0, uTau: 0.03 });
const VER = new URL(HERE).search;                     // the page's ?v=, for the model and the worklet too
// how far each class parts the lips: 0.5 is the drawings opened a little (i, u), 1 the wide open ones (a, o, e). The easing of
// the class probabilities and of the lip shape (s); the lips shut for b p m by the probability of that frame, not eased: the
// closure is short (VOX is FaceDrive._debug.voxCfg, for the tests)
const VOX = { open: { A: 1, E: 0.8, I: 0.5, O: 0.85, U: 0.5, J: 0.38, D: 0.52, R: 0.42, N: 0.35, P: 0, F: 0.1, C: 0.25, S: 0 }, pTau: 0.012, sTau: 0.024, shut: 0.9,
  rigTau: 0.028,                  // and the rig's easing of the lip shape while the voice gives it (out.vEase)
  snr: 0.6,                      // speech: above the room's noise floor by this much (log10 energy: 0.6 = 6 dB)
  voiced: 0.5,                   // and voiced (voice-front.js), within the last `near` seconds
  near: 0.20,
  runK: 2, runN: 6 };            // and not alone: runK such frames among the last runN (breath blown on a microphone has a
                                 // stray one now and then, about 1.5% of its frames; a vowel a run of them)
// With a face the voice names the lip family (plain, round or spread) and the lips part the mouth: the camera cannot tell the
// vowels' lip shapes apart (three classes from its lip width and gap: 43-45% right, a third is chance), the voice can (70-84%).
// Evidence shared between two families drew a shape half-way between them, which reads as neither: the shape asked for goes
// `crisp` of the way from the eased evidence to the family in the lead. The lead changes hands when another family has more
// evidence by `lead`, and not within `hold` seconds of the last change (the two ends of the steadiness slider; whole voice
// frames of 16 ms count, so the values sit between two of them). `tau`: the rig's easing of such a shape, by the slider too
// (35 ms at the default 0.70, close to the version before: at 25 ms the drawn width turned straight back a sixth more often
// in the Mandarin lip mode).
// The voice has this say while the wearer's lips move (the camera's gate) and have been apart within the last `since` seconds.
// ?lips=14 gives back the version before: the camera's lip width gave the shape and the voice corrected it by 0.3 at most.
const LIPFAM = { on: Q.get('lips') !== '14', crisp: 0.5, lead: 0.2, hold: [0.040, 0.086], tau: [0.021, 0.041], since: 0.40 };
const vox = { mouth: null, loading: null, node: null, src: null, ctx: null, state: '', p: null, round: 0, spread: 0, open: 0,
  fam: 0, famT: -1e9, cr: 0, cs: 0,          // the family in the lead (0 plain, 1 round, 2 spread), since when, and the shape asked for
  speech: 0, pause: 0, shut: 0, teeth: 0, t: 0, said: -1e9, clock: 0, seen: -1e9, w: 0, gate: 1, floor: null, voicedT: -1e9, tf: -1e9, run: [], amp: 0 };
function voxLoad() {
  if (!vox.loading) {
    vox.state = 'loading';
    vox.loading = (window.VoiceMouth ? window.VoiceMouth.load(new URL('voice_multi.json' + VER, HERE).href) : Promise.reject(new Error('voice.js not loaded')))
      .then((m) => {
        if (!m.setProfile(S.lipLanguage)) throw new Error('missing mouth profile');
        vox.mouth = m; if (vox.state === 'loading') vox.state = 'ready'; return m;
      })
      .catch((e) => { vox.loading = null; vox.state = 'off'; console.warn('FaceDrive: voice model —', e); throw e; });
  }
  return vox.loading;
}
function releaseVowel() {
  if (st.lips) st.lips.shapeTime = null;
  vox.p = null; vox.round = vox.spread = vox.open = vox.speech = vox.shut = vox.teeth = vox.w = vox.amp = 0;
  vox.pause = 0; vox.said = -1e9; vox.fam = 0; vox.famT = -1e9; vox.cr = vox.cs = 0;
}
function setLipLanguage(name) {
  if (!validLang(name)) return false;
  if (vox.mouth && !vox.mouth.setProfile(name)) return false;
  // Retain the microphone, its room level and face calibration on a live switch.
  if (name !== S.lipLanguage) releaseVowel();
  S.lipLanguage = name; saveSettings(); changed(); return true;
}
function voxReset() {
  if (vox.mouth) vox.mouth.reset();
  releaseVowel(); vox.t = 0; vox.seen = vox.voicedT = vox.tf = -1e9;
  vox.floor = null; vox.run = [];
}
/** One frame of the front end: the model's verdict on it, eased a little, and the lips it asks for. The shape is that of the
 *  vowel heard, held through the consonants after it (they say nothing about the lips).
 *  It only counts as speech near a frame that is both above the room's noise floor (quick to fall, slow to rise) and voiced
 *  (`voi`, from voice-front.js; a caller without it: loud is enough). The model measures loudness against the last peak, which
 *  sinks by 3 dB a second, so after a few silent seconds it takes the hiss of a quiet room for speech and hears vowels in it
 *  (it was trained on read speech with short pauses); a breath or a lip smack is loud but not voiced. The figure's mouth then
 *  opened and shut by itself while the person held still with the mouth open. */
function voxFrame(t, le, mel, voi) {
  const m = vox.mouth;
  if (vox.floor === null) vox.floor = le;
  vox.floor += (le - vox.floor) * (1 - Math.exp(-0.016 / (le < vox.floor ? 0.3 : 12)));
  const lv = le - vox.floor > (voi > 0.65 ? 0.23 : VOX.snr) && !(voi < VOX.voiced), run = vox.run;
  run.push(lv); if (run.length > VOX.runN) run.splice(0, run.length - VOX.runN);
  if (lv && run.reduce((a, b) => a + b, 0) >= VOX.runK) vox.voicedT = t;
  vox.tf = t;
  if (!m || !m.push(t, le, mel, SYNC.loud > 0)) return;
  const p = m.prob, I = m.idx, hop = m.M.hop;
  if (!vox.p) vox.p = Float32Array.from(p);
  else { const a = 1 - Math.exp(-hop / VOX.pTau); for (let i = 0; i < p.length; i++) vox.p[i] += (p[i] - vox.p[i]) * a; }
  const q = vox.p, j = q[I.J] || 0, d = q[I.D] || 0, r = q[I.R] || 0;
  const V = q[I.A] + q[I.E] + q[I.I] + q[I.O] + q[I.U] + j + d + r;
  // how far the lips part: as the vowel heard asks (all of it once the vowel is clear: the probabilities are spread over the
  // classes even then), plus what the consonants ask, shut for b p m
  let ov = j * VOX.open.J + d * VOX.open.D + r * VOX.open.R;
  for (const c of 'AEIOU') ov += q[I[c]] * VOX.open[c];
  ov = V > 1e-3 ? ov / V : 0;
  const cons = q[I.N] * VOX.open.N + q[I.C] * VOX.open.C + q[I.F] * VOX.open.F;
  // A brief b/p/m closure can fall entirely between two rendered frames.
  // React immediately and let go over a few audio hops.
  vox.shut = Math.max(p[I.P], vox.shut * Math.exp(-hop / 0.041));
  vox.teeth = smooth(0.35, 0.80, q[I.F]);
  vox.open = Math.min(1, ov * smooth(0.1, 0.6, V) + cons) * (1 - VOX.shut * vox.shut); vox.speech = 1 - q[I.S];
  // Weak classifications between syllables used to flip width and rounding
  // even during silence. Keep a vowel across a short consonant, then release it.
  if (V > 0.15 && t - vox.voicedT < 0.26) {
    const k = smooth(0.15, 0.5, V) * (1 - Math.exp(-hop / VOX.sTau));
    // Keep Japanese う narrower and less rounded than Mandarin 乌 or English oo.
    vox.round += ((q[I.O] + q[I.U] + 0.32 * j + 0.58 * r) / V - vox.round) * k;
    vox.spread += ((0.7 * q[I.E] + q[I.I]) / V - vox.spread) * k;
  } else if (t - vox.voicedT > 0.26) {
    const decay = Math.exp(-hop / 0.05);
    vox.round *= decay; vox.spread *= decay;
  }
  // the family in the lead, and the shape asked for (LIPFAM)
  const ev = [Math.max(0, 1 - vox.round - vox.spread), vox.round, vox.spread];
  if (t - vox.famT >= lerp(LIPFAM.hold[0], LIPFAM.hold[1], S.lipStability)) {
    let best = vox.fam;
    for (let c = 0; c < 3; c++) if (ev[c] > ev[vox.fam] + LIPFAM.lead && ev[c] > ev[best]) best = c;
    if (best !== vox.fam) { vox.fam = best; vox.famT = t; }
  }
  vox.cr = lerp(vox.round, vox.fam === 1 ? 1 : 0, LIPFAM.crisp); vox.cs = lerp(vox.spread, vox.fam === 2 ? 1 : 0, LIPFAM.crisp);
  // A periodic room noise can pass the pitch and volume checks in a pause.
  // Require sustained evidence of silence, then release at the next onset.
  const quiet = 1 - smooth(0.25, 0.65, vox.speech);
  vox.pause += (quiet - vox.pause) * (1 - Math.exp(-hop / (vox.speech > 0.55 ? 0.010 : 0.035)));
  vox.t = m.t; vox.seen = st.offline ? vox.clock : performance.now() / 1000;
  if (vox.speech > 0.5 && vox.voicedT >= m.t - VOX.near) vox.said = m.t;
}
/** Listen to the source for the vowels too (the loudness keeps working without: no AudioWorklet, or the model not loaded). */
async function voxListen(node) {
  voxStop();
  if (!VOX_ON) return;
  const ctx = node.context, id = mic.request;
  try {
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') throw new Error('no AudioWorklet');
    await voxLoad();
    if (mic.request !== id) return;
    if (vox.ctx !== ctx) { await ctx.audioWorklet.addModule(new URL('voice-front.js' + VER, HERE).href); vox.ctx = ctx; }
    if (mic.request !== id || mic.src !== node || vox.node) return;
    const wn = new AudioWorkletNode(ctx, 'voice-front', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    wn.port.onmessage = (e) => { for (const r of e.data.frames) voxFrame(r[0], r[1], r.subarray(2, 42), r[42]); };
    node.connect(wn);
    vox.node = wn; vox.src = node; vox.state = 'on';
  } catch (e) {
    if (mic.request !== id) return;
    if (vox.state !== 'off') console.warn('FaceDrive: the voice shapes are off —', e);
    vox.state = 'off';
  }
}
function voxStop() {
  if (vox.node) {
    vox.node.port.onmessage = null;
    try { vox.node.port.postMessage('stop'); vox.src.disconnect(vox.node); } catch (e) { /* already gone */ }
    vox.node = vox.src = null;
    if (vox.state === 'on') vox.state = 'ready';
  }
  voxReset();
}

// ---------------------------------------------------------------- video source
const video = document.createElement('video');
video.playsInline = true; video.muted = true; video.autoplay = true; video.className = 'fd-cam';
video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
let camStream = null, fileUrl = '', fresh = false, rvfcSeen = 0, lastSent = 0, wake = null, fileAudio = null, rvfcGen = 0;
/** Count the pictures the video shows. One chain of callbacks at a time: one left waiting from before a stop must not start a
 *  second count (it doubled the pictures a second after a restart). */
function armRvfc() {
  if (!video.requestVideoFrameCallback) return;
  const gen = ++rvfcGen;
  const seen = () => {
    if (gen !== rvfcGen) return;
    fresh = true; st.camN++; rvfcSeen = performance.now();
    if (st.running) {
      video.requestVideoFrameCallback(seen);
      // Hand a new picture straight to the worker, even between rendered frames.
      if (eng.mode === 'worker' && !document.hidden) pump(rvfcSeen);
    }
  };
  video.requestVideoFrameCallback(seen);
}
function explain(e) {
  const n = e && e.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') {
    return window.isSecureContext === false ? '这个地址不是 https，浏览器不给用摄像头。' :
      '摄像头没有被允许。请在浏览器地址栏里允许摄像头后再点一次（页面要是 https 或本机地址）。';
  }
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return '没有找到摄像头。';
  if (n === 'NotReadableError' || n === 'AbortError') return '摄像头被别的程序占用了，关掉那个程序再试。';
  return '启动失败：' + (e && e.message || e);
}
async function openCamera() {
  let s;
  try { s = await navigator.mediaDevices.getUserMedia({ video: wantCam(S.camId) }); }
  catch (e) { if (!S.camId) throw e; S.camId = ''; s = await navigator.mediaDevices.getUserMedia({ video: wantCam('') }); }
  const real = await realDevice(s.getVideoTracks()[0], 'videoinput', S.camId, VIRTUAL_CAM);
  if (real) { s.getTracks().forEach((t) => t.stop()); s = await navigator.mediaDevices.getUserMedia({ video: wantCam(real) }); }
  return s;
}
/** Camera, and the microphone when it is wanted: asked for together, so the browser shows one question instead of two. */
async function openCapture() {
  if (S.mic) {
    try { audioContext(); } catch (e) { /* no Web Audio: the camera alone */ }
    let both, cs, ms;
    try {
      both = await navigator.mediaDevices.getUserMedia({ video: wantCam(S.camId), audio: wantMic(S.micId) });
      const v = both.getVideoTracks()[0], a = both.getAudioTracks()[0];
      const cam = await realDevice(v, 'videoinput', S.camId, VIRTUAL_CAM), mc = await realDevice(a, 'audioinput', S.micId, VIRTUAL_MIC);
      cs = new MediaStream([v]); ms = new MediaStream([a]);
      if (cam) { v.stop(); cs = await navigator.mediaDevices.getUserMedia({ video: wantCam(cam) }); }
      if (mc) { a.stop(); ms = await navigator.mediaDevices.getUserMedia({ audio: wantMic(mc) }); }
      return { cam: cs, mic: ms };
    } catch (e) {
      // A replacement device may have failed after the other one opened.
      // Release both before requesting the camera and microphone separately.
      for (const stream of [both, cs, ms]) if (stream) stream.getTracks().forEach(t => t.stop());
    }
  }
  const cam = await openCamera();
  let m = null;
  if (S.mic) { try { m = await openMic(); } catch (e) { st.note = '麦克风没开（口型只看摄像头）'; console.warn('FaceDrive: microphone —', e); } }
  return { cam, mic: m };
}
async function begin(kind, attach) {
  if (st.loading) return false;
  stop();
  st.loading = true; st.error = ''; st.note = ''; changed();
  try {
    if (!document.body.contains(video)) document.body.appendChild(video);
    const loaded = initEngine();
    loaded.catch(() => {});                       // reported below; not an unhandled rejection if the camera fails first
    await attach();
    if (!eng.ready) { st.wait = '正在加载人脸模型（第一次要下载约 8 MB）…'; changed(); }
    await loaded;
    st.wait = '';
    await video.play().catch(() => {});
    st.aspect = (video.videoWidth || 4) / (video.videoHeight || 3);
    st.source = kind; st.running = true; st.fails = 0; st.latency = st.renderInterval = 0;
    st.face = false; st.faceWall = st.lastT = -1e9; st.w = 0; st.fps = 0; st.fpsN = 0; st.camN = 0; st.camFps = 0; st.fpsT = st.startT = performance.now();
    expo.state = 'auto'; expo.slow = 0;
    resetFilters(); recalibrate();
    fresh = false; rvfcSeen = performance.now(); armRvfc();
    keepAwake();
    return true;
  } catch (e) {
    stop(); st.error = explain(e); console.warn('FaceDrive:', e);
    return false;
  } finally { st.loading = false; st.wait = ''; changed(); }
}
/** A phone must not dim its screen while its camera is followed. The system takes the lock back whenever the page is hidden,
 *  so it is asked for again when the page returns. */
function keepAwake() {
  if (!navigator.wakeLock || (wake && !wake.released)) return;
  navigator.wakeLock.request('screen').then((w) => { if (st.running) wake = w; else w.release().catch(() => {}); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st.running) keepAwake(); });
/** Start following the camera. Returns true when it runs; otherwise status().error says why. */
function start() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    st.error = window.isSecureContext === false ? '这个地址不是 https，浏览器不给用摄像头。' : '这个浏览器不支持摄像头。'; changed();
    return Promise.resolve(false);
  }
  return begin('camera', async () => {
    const got = await openCapture();
    const stream = camStream = got.cam;
    expoLeftover(stream.getVideoTracks()[0]);
    // a camera that is unplugged, or taken away by the phone while another app is in front, says so instead of freezing the figure
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (camStream !== stream || !st.running) return;
      stop(); st.error = '摄像头断开了，再点一次“开始捕捉”。'; changed();
    });
    video.removeAttribute('src'); video.loop = false; video.srcObject = camStream; video.muted = true;
    if (got.mic && !S.mic) got.mic.getTracks().forEach((t) => t.stop());
    else if (got.mic) { try { useMic(got.mic); } catch (e) { stopMic(); st.note = '麦克风没开（口型只看摄像头）'; } }
  });
}
/** Follow a face in a video file (or URL) instead of the camera; its sound drives the mouth like a microphone would,
 *  and is played too unless `quiet`. */
function startFile(file, quiet) {
  return begin('file', async () => {
    try { audioContext(); } catch (e) { /* the face is followed without the sound */ }
    fileUrl = typeof file === 'string' ? file : URL.createObjectURL(file);
    video.srcObject = null; video.src = fileUrl; video.loop = true; video.muted = false; video.crossOrigin = 'anonymous';
    await new Promise((ok, bad) => { video.onloadeddata = ok; video.onerror = () => bad(new Error('这个视频打不开')); });
    try {
      if (!fileAudio) fileAudio = audioContext().createMediaElementSource(video);      // one per element, kept for the next file
      if (!quiet) fileAudio.connect(fileAudio.context.destination);
      if (S.mic) listenTo(fileAudio);
    } catch (e) { console.warn('FaceDrive: no audio from the file —', e); if (quiet) video.muted = true; }
    try { await video.play(); } catch (e) { video.muted = true; await video.play(); }          // no sound without a tap: still follow the face
  });
}
function stop() {
  st.running = false; st.face = false; st.source = '';
  if (camStream) {
    // a held exposure is given back first (the camera keeps it after the page lets go of it); at most 0.4 s
    const tracks = camStream.getTracks();
    if (expo.track) Promise.race([expoRelease(), new Promise((r) => setTimeout(r, 400))]).then(() => tracks.forEach((t) => t.stop()));
    else tracks.forEach((t) => t.stop());
  }
  camStream = null; expo.state = 'auto'; expo.slow = 0;
  stopMic(); resetMouth();
  if (fileAudio) fileAudio.disconnect();
  video.pause(); video.srcObject = null;
  if (fileUrl) { video.removeAttribute('src'); video.load(); if (fileUrl.startsWith('blob:')) URL.revokeObjectURL(fileUrl); fileUrl = ''; }
  if (wake) { wake.release().catch(() => {}); wake = null; }
  changed();
}
async function setMic(on) {
  S.mic = !!on; saveSettings();
  if (st.running && st.source === 'camera') {
    if (S.mic) { try { await startMic(); } catch (e) { st.note = '麦克风没开（口型只看摄像头）'; } }
    else { stopMic(); st.note = ''; }
  } else if (st.running && st.source === 'file') {
    stopMic();
    if (S.mic && fileAudio) listenTo(fileAudio);
  }
  changed();
}
async function devices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return { cams: [], mics: [] };
  const all = await navigator.mediaDevices.enumerateDevices();
  const pick = (kind) => all.filter((d) => d.kind === kind && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, label: d.label }));
  return { cams: pick('videoinput'), mics: pick('audioinput'),
    cam: camStream ? camStream.getVideoTracks()[0].getSettings().deviceId || '' : '', mic: mic.stream ? mic.stream.getAudioTracks()[0].getSettings().deviceId || '' : '' };
}
async function chooseDevice(kind, id) {
  if (kind === 'cam') { S.camId = id; saveSettings(); if (st.running && st.source === 'camera') await start(); }
  else { S.micId = id; saveSettings(); if (st.running && st.source === 'camera' && S.mic) { try { await startMic(); } catch (e) { st.note = '这个麦克风打不开'; } changed(); } }
}

// ---------------------------------------------------------------- camera exposure: 30 pictures a second in dim light
/* In dim light a webcam's automatic exposure makes each picture longer than a 30th of a second, and the camera then delivers only
 * 15 a second (this laptop's camera does). Every movement then arrives later and in bigger steps, and a quick blink falls into one
 * blurred picture or between two. Where the browser lets a page set the exposure (Chrome and Edge on Windows), the exposure is
 * then held at the longest time that still fits 30 a second (this laptop's camera, held at 1/32 s, gives 30 a second; that it
 * brings a camera slowed by dim light back to 30 has not been seen yet: the room was bright enough). The picture gets darker; the
 * face detector copes with that. Back to automatic when capture stops or the page is closed, and for good if it did not bring
 * the pictures back or the face is lost in the darker picture. The camera keeps a held exposure after the page lets it go
 * (other programs then get the darker picture too): a page killed while holding leaves a note, and the next start on that
 * camera gives it back. ?expo=0 leaves the camera alone. */
const EXPO_KEY = 'facedrive.expo';                  // the camera this page holds the exposure of (so that a leftover can be undone)
// state: auto; checking (counting the camera's pictures); held; off (tried, or not offered). slow: slow seconds seen in a row
// (negative: a pause before looking again)
const expo = { state: 'auto', slow: 0, since: 0, at: 0, face: false, track: null, fps: 0 };
/** Pictures a second the camera really delivers, counted on a copy of the track for `ms` (-1 when the browser cannot). The
 *  video's own count is not enough to act on: a page that is not drawn often (a background window, an OBS source) sees fewer. */
async function cameraFps(track, ms) {
  if (typeof MediaStreamTrackProcessor !== 'function' || !track || track.readyState !== 'live') return -1;
  let clone = null, reader = null, n = 0, first = 0, last = 0;
  try {
    clone = track.clone();
    reader = new MediaStreamTrackProcessor({ track: clone }).readable.getReader();
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const r = await Promise.race([reader.read(), new Promise((ok) => setTimeout(() => ok({ done: true }), 1000))]);
      if (r.done) break;
      if (!n) first = r.value.timestamp;
      last = r.value.timestamp; n++; r.value.close();
    }
  } catch (e) { return -1; } finally {
    try { if (reader) reader.cancel(); } catch (e) { /* done */ }
    if (clone) clone.stop();
  }
  return n > 2 && last > first ? (n - 1) / ((last - first) / 1e6) : -1;
}
const expoHooks = { count: cameraFps };            // (a test replaces the count)
/** The exposure time to hold (in the browser's units of 100 µs), or 0 when the camera does not offer it. */
function shortExposure(track) {
  const c = track.getCapabilities ? track.getCapabilities() : {}, set = track.getSettings ? track.getSettings() : {};
  if (!c.exposureMode || !c.exposureMode.includes('manual') || !c.exposureTime || set.exposureMode === 'manual') return 0;
  const { min, max, step } = c.exposureTime, frame = 10000 / 30;
  // Windows sets exposure times in powers of two of a second (the longest one under a 30th is a 32nd); elsewhere the step grid
  const v = /Windows/.test(navigator.userAgent) ? 10000 / 32 : step > 0 ? min + Math.floor((frame - min) / step + 1e-6) * step : frame;
  return v >= min && v <= max ? v : 0;
}
function remember(id) { try { if (id) localStorage.setItem(EXPO_KEY, id); else localStorage.removeItem(EXPO_KEY); } catch (e) { /* no storage */ } }
/** A page that held this camera's exposure was closed without giving it back: give it back now. (The note stays until that is
 *  done, and while another camera is used.) */
function expoLeftover(track) {
  let id = '';
  try { id = localStorage.getItem(EXPO_KEY) || ''; } catch (e) { /* no storage */ }
  const set = track && track.getSettings ? track.getSettings() : {};
  if (!id || set.deviceId !== id) return;
  if (set.exposureMode !== 'manual') { remember(''); return; }
  track.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] }).then(() => remember(''), () => {});
}
/** Back to automatic exposure (resolves when done, or at once when there is nothing to undo). The note is taken away only once
 *  it is done: a page that closes first leaves it for the next start. */
function expoRelease() {
  const tr = expo.track;
  expo.track = null;
  if (expo.state === 'held') expo.state = 'auto';
  if (!tr) return Promise.resolve();
  if (tr.readyState !== 'live') return Promise.resolve();          // the camera went away held: the note stays
  return tr.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] }).then(() => remember(''), () => {});
}
/** Once a second while the camera is followed. */
function expoStep(now) {
  if (st.source !== 'camera' || !camStream || Q.get('expo') === '0' || document.visibilityState !== 'visible') return;
  const tr = camStream.getVideoTracks()[0], stream = camStream;
  if (expo.state === 'auto') {
    // the pictures the video shows a second: two slow seconds in a row, after the camera has had time to settle (its automatic
    // exposure often starts slow for 2-3 s); then the camera's own count decides
    expo.slow = now - st.startT > 4000 && st.camFps > 0 && st.camFps < 22 ? expo.slow + 1 : Math.min(0, expo.slow + 1);
    if (expo.slow < 2) return;
    const v = shortExposure(tr);
    if (!v) { expo.state = 'off'; changed(); return; }
    expo.state = 'checking';
    expoHooks.count(tr, 1500).then((fps) => {
      if (camStream !== stream || expo.state !== 'checking') return;
      expo.fps = fps;
      if (fps < 0 || fps >= 22) { expo.state = 'auto'; expo.slow = -20; return; }      // not slow after all: look again in 20 s
      expo.state = 'held'; expo.since = expo.at = performance.now(); expo.track = tr; expo.face = performance.now() - st.faceWall < 1000;
      remember((tr.getSettings && tr.getSettings().deviceId) || 'camera');
      tr.applyConstraints({ advanced: [{ exposureMode: 'manual', exposureTime: v }] }).catch((e) => {
        console.warn('FaceDrive: exposure not set —', e); expoRelease(); expo.state = 'off'; changed();
      });
      changed();
    });
  } else if (expo.state === 'held' && now - expo.since > 2500) {
    // did it bring the pictures back? Is the face still seen in the darker picture (a face lost later is somebody moving away)?
    if ((expo.face && now - st.faceWall > 2000 && now - expo.at < 8000) || (st.luma >= 0 && st.luma < DARK)) { expoRelease(); expo.state = 'off'; changed(); return; }
    if (expo.since < 0) return;                       // already counted
    expo.since = -1; expo.state = 'held';
    expoHooks.count(tr, 1500).then((fps) => {
      if (camStream !== stream || expo.state !== 'held') return;
      expo.fps = fps;
      if (fps >= 0 && fps < 22) { expoRelease(); expo.state = 'off'; changed(); }
    });
  }
}
addEventListener('pagehide', () => { if (expo.track) expoRelease(); });

// ---------------------------------------------------------------- per rendered frame
function pump(now) {
  if (!st.running || st.offline || !eng.ready || eng.busy || video.readyState < 2 || !video.videoWidth) return;
  if (now - lastSent < 28) return;                                   // at most ~33 detections a second
  if (video.requestVideoFrameCallback && now - rvfcSeen < 700 && !fresh) return;   // wait for a new camera frame (when the browser reports them)
  fresh = false; lastSent = now; eng.busy = true;
  st.aspect = video.videoWidth / video.videoHeight;
  detect(video, now).then((r) => {
    if (r.error) throw new Error(r.error);
    st.fails = 0;
    const took = performance.now() - now;
    st.latency += (took - st.latency) * 0.1;
    if (st.running && now >= st.startT) { ingest(r, now / 1000, took / 1000); if (r.face) st.faceWall = performance.now(); }
  }).catch((e) => {
    console.warn('FaceDrive: detection failed —', e);
    if (++st.fails === 4 && eng.mode === 'worker') return leaveWorker();        // e.g. a browser that cannot hand video frames to a worker
    if (st.fails === 12) { stop(); st.error = '人脸识别在这个浏览器里跑不起来：' + (e && e.message || e); changed(); }
  }).then(() => {
    eng.busy = false;
    // Keep at most one detection in flight. If a newer picture arrived while
    // busy, read the latest video frame without queuing any old ones.
    if (fresh && eng.mode === 'worker' && !document.hidden) pump(performance.now());
  });
}
/** The worker keeps failing: run the detector on the main thread instead. */
async function leaveWorker() {
  console.warn('FaceDrive: switching to the main thread');
  try { eng.worker.terminate(); } catch (e) { /* already gone */ }
  eng.worker = null; eng.mode = ''; eng.pending.clear(); eng.lastTs = 0;
  try { await initMain(); } catch (e) { stop(); st.error = '人脸模型加载失败：' + (e && e.message || e); changed(); }
}
/** Average brightness of the camera picture, 0..255 (-1 when it cannot be read). Looked at once a second while no face is seen:
 *  a covered lens or a dark room is the usual reason, and the status line can then say so. Only the average is kept. */
let lumaCtx = null;
function pictureLuma() {
  try {
    if (!lumaCtx) { const c = document.createElement('canvas'); c.width = 32; c.height = 24; lumaCtx = c.getContext('2d', { willReadFrequently: true }); }
    lumaCtx.drawImage(video, 0, 0, 32, 24);
    const d = lumaCtx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return sum / (d.length / 4);
  } catch (e) { return -1; }
}
/** Called by the rig once per frame. Returns the channels in rig units and the follow weight `w` (to be applied by the rig to
 *  every channel except mouthOpen, which is already weighted: the face, or the microphone alone when no face is seen). */
function update(dt, offlineFace) {
  const now = performance.now();
  st.clock += dt;
  // Physics caps dt at 50 ms. A busy phone must not stretch audio holds or
  // keep a stale vowel alive for the duration of a slow render frame.
  const elapsed = st.offline || !st.lastTick ? dt : clamp((now - st.lastTick) / 1000, 0.0005, 0.25);
  const mouthTime = st.offline ? st.clock : now / 1000;
  st.lastTick = now;
  if (!st.offline) { pump(now); micStep(elapsed); }
  if (now - st.fpsT > 1000) {            // per second: detections made, and pictures the camera actually delivered (fewer in dim light)
    st.fps = st.fpsN * 1000 / (now - st.fpsT); st.camFps = st.camN * 1000 / (now - st.fpsT); st.fpsN = st.camN = 0; st.fpsT = now;
    // On a high-refresh display WebGL can starve a worker sharing the same GPU.
    // Yield rendering time on persistent contention. Separate recovery thresholds
    // avoid flipping back and forth under a steady load. Only applies to live capture.
    if (st.running && !st.offline && eng.mode === 'worker') {
      if (st.latency > 60) st.renderInterval = 30;
      else if (st.latency < 16) st.renderInterval = 0;
      else if (st.renderInterval === 30 ? st.latency < 25 : st.latency > 32) st.renderInterval = 15;
    } else st.renderInterval = 0;
    const lost = st.running && !st.offline && st.source === 'camera' && video.readyState >= 2 && now - st.faceWall > 1500;
    const was = st.luma; st.luma = lost ? pictureLuma() : -1;
    if ((was >= 0 && was < DARK) !== (st.luma >= 0 && st.luma < DARK)) changed();
    if (st.running && !st.offline) expoStep(now);
  }
  // One lost detection should not pump the face weight or snap the mouth shut.
  // At 15 Hz the next successful picture can be 133 ms after the last one.
  const grace = clamp(2250 * st.dtDet, 90, 190);
  const present = st.offline ? !!offlineFace : (st.running && now - st.faceWall < (st.face ? 350 : grace));
  st.w += ((present && (cal.ready || cal.buf.length > 2) ? 1 : 0) - st.w) * ease(dt, present ? 0.18 : 0.45);
  if (st.w < 0.001 && !present) st.w = 0;
  for (const k in CH) {
    const tau = CH[k][2];
    // with few pictures a second the steps from one detection to the next are bigger and further apart: they are eased over a
    // longer time, so that the head glides instead of moving in jerks. At 30 a second nothing changes. The mouth stays quick.
    const slow = Math.max(tau, Math.min(0.1, 0.9 * st.dtDet));
    if (AHEAD[k]) {
      // The head, while it turns: carried on from the last detection at the speed it was turning (up to the next one), and eased
      // only a little. At 15 pictures a second a little more (each detection's correction is a bigger step: with the 30-a-second
      // easing it shook twice as much). On the test clips the smoothing then costs about 40 ms at 30 pictures a second instead
      // of 66, and 72 ms at 15 instead of 109 (tools/latency_check.py); the head shakes a little more while it moves (16-38%
      // more frame-to-frame wobble that is not movement). At rest as before: the speed there is mostly the noise of the measurement.
      const f = filt[k], s = smooth(2, 8, Math.abs(f.v));
      const want = tgt[k] + f.v * Math.min(st.clock - st.detClock, st.dtDet) * s;
      cur[k] += (want - cur[k]) * ease(dt, lerp(slow, Math.max(0.03, 0.8 * slow), s));
    } else {
      cur[k] += (tgt[k] - cur[k]) * ease(dt, slow);
    }
    out[k] = cur[k];
  }
  out.eyeL = lidStep(lid[0], cur.lidL, dt); out.eyeR = lidStep(lid[1], cur.lidR, dt);

  // When a tracked face disappears, close the mouth. Do not crossfade into
  // microphone-only speech during a dropout, calibration, or camera startup.
  // Audio-only clips with no face at all can still use the speech model.
  const audioOnly = (st.offline || st.source === 'file') && !cal.ready && !cal.buf.length && !present;
  const freshFace = st.offline || now - st.faceWall < clamp(2500 * st.dtDet, 180, 320);
  const tracking = cal.ready && present && freshFace;
  const still = tracking && st.still;
  vox.clock = st.offline ? vox.clock + dt : mouthTime;
  const model = mic.on && !!vox.mouth && vox.clock - vox.seen < 0.12;
  const voiceAge = vox.tf - vox.voicedT;
  const voiced = model && voiceAge < VOX.near;
  // A quiet vowel with confirmed pitch is more informative than the RMS of a
  // noisy room. Let it finish even if it falls below the loudness threshold.
  const confidence = voiced ? smooth(0.45, 0.90, vox.speech) * (1 - smooth(0.08, VOX.near, voiceAge)) : 0;
  const soft = model && vox.t - vox.said < 0.15 && st.fall > 0.25 ? smooth(0.55, 0.9, vox.speech) * (1 - smooth(0.18, 0.32, voiceAge)) : 0;
  const energy = Math.max(mic.energy, confidence, soft);
  // Bridge small articulations only inside an established, continuous phrase.
  const continuing = voiced && mouthTime - st.lastTalk < 0.15;
  const hold = SYNC.gateHold * (continuing ? 2.25 : 1);
  st.gate = tracking && !still ? Math.max(smooth(SYNC.gateMin, 0.22, st.gateRaw),
    1 - smooth(hold, hold + 0.16, mouthTime - st.gateT)) : 0;
  const vGate = audioOnly ? 1 : st.gate;
  const talk = vGate > 0 && (model ? voiced && energy > 0.12 : speaking());
  if (talk && energy > 0.4) st.lastTalk = mouthTime;
  st.talkW += ((talk ? vGate : 0) - st.talkW) * ease(elapsed, talk ? 0.035 : 0.095);
  // Use the same local energy for onset and release. Allow a modest opening
  // at the start of a voiced syllable. Limit the previous
  // vowel's contribution, decay it in *real* time even at zero energy, and clear
  // it on b/p/m, a pause, a still mouth or a lost face.
  const recent = model && vox.t - vox.said < 0.115 && voiceAge < 0.32;
  const active = (recent || voiced) && vGate > 0;
  vox.w += ((active ? 1 : 0) - vox.w) * ease(elapsed, active ? 0.019 : 0.052);
  if (!active && vox.w < 0.001) vox.w = 0;
  const loud = smooth(0.3, 0.8, mic.slow);
  const pulse = smooth(0.35, 0.95, mic.fast / Math.max(mic.loc, 0.08)) * smooth(0.02, 0.13, mic.fast);
  const shut = model ? 1 - smooth(0.08, 0.39, vox.shut) : 1;
  const vowel = recent ? shut * vox.open * (0.86 + 0.14 * loud) : 0;
  vox.amp = active && energy > 0.04 ? Math.max(vowel, vox.amp * Math.exp(-elapsed / SYNC.hold)) * shut : 0;
  const timed = pulse * Math.max(0.32 + 0.15 * loud, vox.amp) * shut;
  let speech = model ? (active ? Math.max(vowel, timed * SYNC.loud) : 0)
    : talk ? pulse * (0.35 + 0.35 * loud) : 0;
  speech *= smooth(0.00, 0.43, energy);
  // Loud frication in f/v should keep a small lip-to-teeth gap.
  if (model) speech = lerp(speech, Math.min(speech, 0.12), vox.teeth) * (1 - smooth(0.45, 0.80, vox.pause));
  // One vertical driver at a time. A change in microphone level or vowel
  // confidence between two camera frames must never generate a second jaw pulse.
  const gap = st.lipGap;
  const visible = clamp((gap - 0.015) / st.lipSpan, 0, 1);
  const parted = smooth(0.05, 0.105, gap);
  const moving = mic.on ? st.talkW : 0;
  const visual = 0.94 * visible * smooth(0.040, 0.071, gap);
  const aperture = audioOnly ? speech : tracking ? st.w * visual : 0;
  out.lipOpen = clamp(aperture * S.mouthGain, 0, 1);
  out.mouthOpen = out.lipOpen;
  out.captureMouth = st.running || st.offline;
  out.renderInterval = st.running && !st.offline ? st.renderInterval : 0;
  out.w = st.w;
  // During articulation, compare the current width with the speaker's recent
  // average. The expression filters alone trail a rapid i -> u by several frames.
  // Keep them for deliberate smiles and pouts at rest.
  // Sample the microphone's contribution once per detected picture. A 16 ms
  // voice hop can no longer change the target repeatedly between two pictures.
  // While the wearer's lips move and a voice is heard, the lip family is the voice's (LIPFAM), also through the moments the
  // lips meet: the weight no longer follows the lip gap of each picture, which made the shape swing to the camera's and back
  // at every syllable (width reversals on the test interview 99 with the gap, 73 without). Lips that do not move, or that
  // have stayed shut for a while (a mouth at rest that twitches), give the voice no say, whoever is talking.
  const p = tracking && st.lips;
  if (p && p.shapeTime !== p.t) {
    p.shapeTime = p.t;
    p.articulating = parted * Math.max(moving, st.gate);
    if (parted > 0.5) p.apartT = p.t;
    p.voiceWeight = !LIPFAM.on ? vox.w * vGate * (0.42 - 0.17 * S.lipStability) * parted
      : vox.w * vGate * Math.max(parted, 1 - smooth(LIPFAM.since, LIPFAM.since + 0.1, p.t - (p.apartT || -1e9)));
    p.round = LIPFAM.on ? vox.cr : vox.round;
    p.spread = LIPFAM.on ? vox.cs : vox.spread;
  }
  const articulating = p ? p.articulating : 0;
  if (articulating > 0) {
    const narrow = st.lipWidth - p.w;
    const round = smooth(-0.008, 0.073, narrow) * (0.60 + 0.40 * st.f.pucker);
    const spread = smooth(0.004, 0.061, -narrow);
    out.mouthO = lerp(out.mouthO, round, articulating);
    out.mouthWide = lerp(out.mouthWide, spread, articulating);
  }
  out.vw = audioOnly ? vox.w : p && mic.on ? p.voiceWeight : 0;
  vox.gate = vGate; out.vEase = VOX.rigTau; out.uTau = SYNC.uTau;
  if (tracking) out.uTau += 0.006 * S.lipStability;
  // An overdue worker result is not lip contact. Release gently while waiting
  // for the next picture, but close promptly on a measured seal or lost face.
  out.closeTau = tracking ? lerp(0.012, 0.028 + 0.008 * S.lipStability, parted)
    : present && cal.ready ? 0.075 : out.captureMouth && !audioOnly ? 0.020 : 0;
  // a shape the voice leads is taken at the quick pace even while the lips are hardly apart (the u, a shape held through b p m)
  out.shapeTau = !tracking ? 0 : LIPFAM.on ? lerp(0.070, lerp(LIPFAM.tau[0], LIPFAM.tau[1], S.lipStability), Math.max(articulating, out.vw))
    : lerp(0.070, 0.027 + 0.014 * S.lipStability, articulating);
  out.voiceO = p ? p.round : vox.round;
  out.voiceWide = out.voiceO < 0.999 ? Math.min(1, (p ? p.spread : vox.spread) / (1 - out.voiceO)) : 0;
  return out;
}
// The offline regression harness also loads this file without the viewer.
const { translate: msg, problem } = window.AstraeilUI || {
  translate: (source, vars) => vars ? source.replace(/\{(\w+)\}/g, (_, key) => vars[key]) : source,
  problem: source => source,
};
function status() {
  let state = 'idle', text = msg('没在捕捉');
  if (st.loading) { state = 'loading'; text = msg(st.wait || '启动中…'); }
  else if (st.error) { state = 'error'; text = problem(st.error); }
  else if (st.running) {
    const now = performance.now(), tracking = st.face && now - st.faceWall < 350;
    state = tracking ? (cal.ready ? 'tracking' : 'calibrating') : 'noface';
    // pictures a second from the camera (the detections when the browser does not report them), and how long one detection takes
    const per = Math.round(st.camFps > 0 ? st.camFps : st.fps);
    if (!tracking) {
      text = msg(st.luma >= 0 && st.luma < DARK ? '没看到脸：画面几乎全黑（镜头被挡住了，或者太暗）' : '没看到脸');
    } else if (!cal.ready) {
      text = msg('校准中，请自然合唇，看着屏幕约一秒…');
    } else {
      text = msg('跟随中');
      if (per > 0) text += ' · ' + msg('摄像头每秒 {fps} 张', { fps: per });
      text += ' · ' + msg('识别一次 {ms} 毫秒', { ms: Math.round(st.latency) });
    }
    if (st.source === 'camera' && expo.state === 'held') text += ' · ' + msg('光线暗：已把曝光调短，保持每秒 30 张');
    else if (st.source === 'camera' && tracking && cal.ready && st.camFps > 0 && st.camFps < 22 && expo.slow >= 0 && now - st.startT > 5000) text += ' · ' + msg('光线暗时摄像头会变慢，脸前补点光更跟手');
    if (mic.on && vox.state === 'on') text += ' · ' + msg('{language}口型', { language: msg(LIP_LANGS[S.lipLanguage]) });
    if (mic.on && vox.state === 'off') text += ' · ' + msg('语音模型不可用，暂用音量和面捕');
    if (st.note) text += ' · ' + msg(st.note);
  }
  const camTrack = camStream ? camStream.getVideoTracks()[0] : null, camSet = camTrack && camTrack.getSettings ? camTrack.getSettings() : {};
  return { state, text, running: st.running, loading: st.loading, source: st.source, error: st.error, w: st.w, fps: st.fps, latency: st.latency,
    engine: eng.mode, delegate: eng.delegate, mic: mic.on, micLevel: mic.level, micLabel: mic.label, calibrated: cal.ready, voice: vox.state, lipLanguage: S.lipLanguage,
    camLabel: camTrack ? camTrack.label : '', camMode: camTrack ? [video.videoWidth, video.videoHeight, Math.round(camSet.frameRate || 0)] : null, camFps: st.camFps, luma: st.luma,
    exposure: expo.state, exposureMode: camSet.exposureMode || '', exposureTime: camSet.exposureTime || 0 };
}

// ---------------------------------------------------------------- offline use (tests and frame-by-frame export): explicit time, no camera
const offline = {
  /** Detect one frame at time `t` (s) and feed it in. Returns what was measured. */
  async frame(source, t) {
    await initEngine();
    st.offline = true;
    st.aspect = (source.videoWidth || source.naturalWidth || source.width || 4) / (source.videoHeight || source.naturalHeight || source.height || 3);
    const r = await detect(source, t * 1000);
    ingest(r, t);
    return { face: r.face, ms: r.ms, f: r.face ? st.f : null, tgt: { ...tgt }, cal: cal.ready };
  },
  mic(rms, dt) { mic.on = true; micFeed(rms, dt); },
  /** Load the voice model and start it afresh (false: not available). */
  async voiceReady() { if (!VOX_ON) return false; try { await voxLoad(); } catch (e) { return false; } voxReset(); return true; },
  /** Front-end frames of the sound heard by now ([t, le, 40 mel bands, voicing] each, window.VoiceFront over the clip's sound). */
  voice(frames) { for (const r of frames) voxFrame(r[0], r[1], r.subarray(2, 42), r[42]); },
  end() { st.offline = false; st.face = false; st.w = 0; mic.on = false; resetLevels(); resetFilters(); recalibrate(); },
};

window.FaceDrive = {
  settings: S, saveSettings, start, startFile, stop, recalibrate, setMic, setLipLanguage, devices, chooseDevice, update, status, offline, video, vendor: VENDOR,
  set onchange(fn) { onchange = fn; },
  _debug: { st, cal, tgt, cur, eng, mic, vox, voxCfg: VOX, lipFam: LIPFAM, still: STILL, sync: SYNC, expr: EXPR, lid, expo, expoStep, expoRelease, expoHooks },
};
})();
