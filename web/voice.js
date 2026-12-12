/* Streaming mouth classifier for Mandarin, Japanese and English. Every 16 ms
 * a shared encoder processes the last few mel spectra. Its outputs are a mixed
 * pronunciation model plus one model per language. See voice-credits.txt.
 * A/E/I/O/U: vowel shapes, J: Japanese う, D: English central vowel, R: rhotic,
 * N: nasal, P: lips together, F: lip to teeth, C: other consonant, S: silence. */
(function (G) {
'use strict';
const OPEN = { A: 1, E: 0.72, I: 0.42, O: 0.85, U: 0.42, J: 0.36, D: 0.50, R: 0.42, N: 0.3, P: 0, F: 0.06, C: 0.22, S: 0 };
function softmax(a, from, n) {
  let max = -Infinity, sum = 0;
  for (let i = from; i < from + n; i++) max = Math.max(max, a[i]);
  for (let i = from; i < from + n; i++) { a[i] = Math.exp(a[i] - max); sum += a[i]; }
  for (let i = from; i < from + n; i++) a[i] /= sum;
}
class VoiceMouth {
  constructor(model) {
    this.M = model;
    this.classes = model.classes;
    this.profiles = model.profiles || ['zh'];
    this.profile = this.profiles[0]; this.head = 0;
    this.past = model.ctx[0]; this.fut = model.ctx[1]; this.K = this.past + this.fut + 1;
    this.layers = model.layers.map((L) => {
      const bin = atob(L.q), q = new Int8Array(bin.length);
      for (let i = 0; i < bin.length; i++) q[i] = (bin.charCodeAt(i) << 24) >> 24;
      return { rows: L.rows, cols: L.cols, q, scale: Float32Array.from(L.scale), b: Float32Array.from(L.b), out: new Float32Array(L.rows) };
    });
    if (this.layers[this.layers.length - 1].rows !== this.classes.length * this.profiles.length)
      throw new Error('voice model: invalid language outputs');
    this.D = this.layers[0].cols / this.K;
    if (model.context) {
      this.history = new Float32Array(model.context.w[0].length);
      this.weights = new Float32Array(this.profiles.length - 1);
    }
    this.bands = this.D - 1;
    this.gmean = Float32Array.from(model.gmean);
    this.idx = {}; this.classes.forEach((c, i) => { this.idx[c] = i; });
    this.open = Float32Array.from(this.classes, (c) => OPEN[c] || 0);
    this.x = new Float32Array(this.layers[0].cols);
    this.prob = new Float32Array(this.classes.length);
    this.reset();
  }
  static async load(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('voice model: ' + r.status);
    return new VoiceMouth(await r.json());
  }
  setProfile(name) {
    const head = this.profiles.indexOf(name);
    if (head < 0) return false;
    if (this.head !== head) {
      this.head = head; this.profile = name;
      this.clearContext();
    }
    return true;
  }
  clearContext() {
    this.support = 0;
    if (this.history) { this.history.fill(0); this.weights.fill(0); }
  }
  reset() {
    this.clearContext();
    this.shortPeak = this.P = null; this.m = Float32Array.from(this.gmean);
    this.ring = []; this.n = 0; this.t = -1;
    this.prob.fill(0); this.prob[this.idx.S] = 1;
  }
  /** In live mode estimate one hop ahead by holding the newest observation
   *  for one extra slot. Never duplicate history or timestamp in the future. */
  push(t, le, mel, lowLatency = false) {
    const M = this.M, hop = M.hop;
    if (this.P === null) this.P = le;
    // A loud phrase must not mask a much quieter one for several seconds.
    // Keep the trained decay for small differences, with a faster escape
    // once the two peak estimates differ by more than 6.8 dB.
    this.shortPeak = Math.max(le, (this.shortPeak ?? le) - 1.4 * hop);
    this.P = Math.max(le, Math.min(this.P - M.peakFall * hop, this.shortPeak + 0.68));
    const lev = Math.max(le - this.P, M.levFloor);
    const f = new Float32Array(this.D), a = hop / M.meanTau;
    for (let i = 0; i < this.bands; i++) {
      if (lev > M.speechLev) this.m[i] += (mel[i] - this.m[i]) * a;
      f[i] = mel[i] - this.m[i];
    }
    f[this.bands] = lev / -M.levFloor + 1;
    if (!this.ring.length) for (let k = 0; k < this.K; k++) this.ring.push(f);     // the start: the first frame repeated
    else { this.ring.push(f); this.ring.shift(); }
    this.n++;
    const lead = lowLatency ? 1 : 0, delay = Math.max(0, this.fut - lead);
    if (this.n <= delay) return false;
    for (let k = 0; k < this.K; k++) this.x.set(this.ring[Math.min(this.K - 1, k + lead)], k * this.D);
    let h = this.x;
    const n = this.prob.length, start = n * this.head, mixed = this.head === 0 && this.history;
    for (let l = 0; l < this.layers.length; l++) {
      const L = this.layers[l], o = L.out, last = l === this.layers.length - 1;
      const lo = last && !mixed ? start : 0, hi = last && !mixed ? start + n : L.rows;
      for (let r = lo; r < hi; r++) {
        let s = 0; const base = r * L.cols;
        for (let c = 0; c < L.cols; c++) s += L.q[base + c] * h[c];
        s = s * L.scale[r] + L.b[r];
        o[r] = !last && s < 0 ? 0 : s;
      }
      h = o;
    }
    softmax(h, start, n);
    for (let i = 0; i < n; i++) this.prob[i] = h[start + i];
    if (mixed) this.blend(h, this.layers[this.layers.length - 2].out);
    this.t = t - delay * hop;
    return true;
  }
  /** Start with the mixed output immediately. In sustained speech, recent
   *  evidence can favour a language without a hard switch or extra buffering. */
  blend(all, hidden) {
    const { alpha, w, b } = this.M.context, z = this.history, a = this.weights;
    const n = this.prob.length, active = 1 - this.prob[this.idx.S];
    this.support += alpha * (active - this.support);
    const k = alpha * active / Math.max(0.000001, this.support);
    for (let i = 0; i < z.length; i++) {
      const value = i < hidden.length ? hidden[i] : this.prob[i - hidden.length];
      z[i] += k * (value - z[i]);
    }
    if (this.support <= 0.06) return;
    for (let j = 0; j < a.length; j++) {
      let s = b[j];
      for (let i = 0; i < z.length; i++) s += w[j][i] * z[i];
      a[j] = s;
    }
    softmax(a, 0, a.length);
    const mix = Math.min(0.95, Math.max(0, (Math.max(...a) - 0.42) / 0.53)) * Math.min(1, (this.support - 0.06) / 0.38);
    for (let i = 0; i < n; i++) this.prob[i] *= 1 - mix;
    for (let j = 0; j < a.length; j++) {
      const base = (j + 1) * n;
      softmax(all, base, n);
      for (let i = 0; i < n; i++) this.prob[i] += mix * a[j] * all[base + i];
    }
  }
  /** Continuous, unfiltered lip weights for tools that use the model alone. */
  shape() {
    const p = this.prob, I = this.idx;
    let open = 0;
    for (let i = 0; i < p.length; i++) open += p[i] * this.open[i];
    const j = p[I.J] || 0, d = p[I.D] || 0, r = p[I.R] || 0;
    const V = p[I.A] + p[I.E] + p[I.I] + p[I.O] + p[I.U] + j + d + r;
    return { open, round: V > 0.25 ? (p[I.O] + p[I.U] + 0.32 * j + 0.58 * r) / V : null,
      spread: V > 0.25 ? (0.7 * p[I.E] + p[I.I]) / V : null,
      vowel: V, speech: 1 - p[I.S] };
  }
}
G.VoiceMouth = VoiceMouth;
})(typeof window !== 'undefined' ? window : globalThis);
