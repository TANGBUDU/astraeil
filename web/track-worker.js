/* Runs the MediaPipe face landmarker off the main thread, so that detection never delays a rendered frame.
 * Classic worker: the MediaPipe bundle loads its WASM glue with importScripts.
 *   in : { type: 'init', base, wasm, model, delegate, mode }   base = URL of vendor/mediapipe/, wasm = URL of the WASM binary
 *                                                          (may be a blob: URL), mode = 'IMAGE' | 'VIDEO'
 *        { type: 'frame', bitmap, ts, id }                ts = capture time in ms (must increase; used in VIDEO mode)
 *   out: { type: 'ready', delegate } | { type: 'error', message }
 *        { type: 'result', id, ts, face, ms, bs, mat, lm, names? }
 *            ms = time the detection took; bs = blendshape scores, mat = 4x4 column-major head transform, lm = x,y,z per landmark;
 *            names = the blendshape names, sent with the first face only
 */
'use strict';
let landmarker = null, names = null, video = false;

// Once a minute MediaPipe posts a usage log to Google: its version, the system, how many frames it looked at and how long they
// took. Nothing here needs it, so it is answered on the spot and never sent.
const send = self.fetch;
self.fetch = (to, how) => (/^https:\/\/odml\.pa\.googleapis\.com\//.test((to && to.url) || to) ? Promise.resolve(new Response('')) : send.call(self, to, how));

async function create(base, wasm, model, delegate, mode) {
  const vision = await import(base + 'vision_bundle.js');
  const fileset = { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: wasm || base + 'vision_wasm_internal.wasm' };
  const make = (d) => vision.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: model, delegate: d },
    runningMode: mode, numFaces: 1,
    minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
  if (delegate !== 'CPU') {
    try { landmarker = await make('GPU'); return 'GPU'; } catch (e) { /* fall through to the CPU */ }
  }
  landmarker = await make('CPU');
  return 'CPU';
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      video = m.mode === 'VIDEO';
      const delegate = await create(m.base, m.wasm, m.model, m.delegate, video ? 'VIDEO' : 'IMAGE');
      self.postMessage({ type: 'ready', delegate });
    } catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); }
    return;
  }
  if (m.type !== 'frame' || !landmarker) { if (m.bitmap) m.bitmap.close(); return; }
  let out;
  const t0 = performance.now();
  try {
    const r = video ? landmarker.detectForVideo(m.bitmap, m.ts) : landmarker.detect(m.bitmap);
    const face = r.faceLandmarks.length > 0 && r.faceBlendshapes.length > 0 && r.facialTransformationMatrixes.length > 0;
    out = { type: 'result', id: m.id, ts: m.ts, face, ms: performance.now() - t0 };
    if (face) {
      const cats = r.faceBlendshapes[0].categories, pts = r.faceLandmarks[0];
      if (!names) { names = cats.map((c) => c.categoryName); out.names = names; }
      const bs = new Float32Array(cats.length); for (let i = 0; i < cats.length; i++) bs[i] = cats[i].score;
      const lm = new Float32Array(pts.length * 3);
      for (let i = 0; i < pts.length; i++) { lm[i * 3] = pts[i].x; lm[i * 3 + 1] = pts[i].y; lm[i * 3 + 2] = pts[i].z; }
      out.bs = bs; out.lm = lm; out.mat = Float32Array.from(r.facialTransformationMatrixes[0].data);
    }
  } catch (err) {
    out = { type: 'result', id: m.id, ts: m.ts, face: false, error: String(err && err.message || err) };
  }
  m.bitmap.close();
  self.postMessage(out, out.face ? [out.bs.buffer, out.lm.buffer, out.mat.buffer] : []);
};
