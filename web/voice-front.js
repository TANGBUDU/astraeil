/* The sound side of the mouth: 16 kHz, a 32 ms window every 16 ms, 40 mel bands (log10 energy) and the frame's log energy.
 * The same numbers as the front end of HeadAudio (Mika Suominen, MIT licence: github.com/met4citizen/HeadAudio), which the
 * Mandarin mouth model (voice.js) was trained on, with two changes for other sample rates: the low-pass before decimating
 * scales with the ratio (HeadAudio's only suits 16 kHz input), and the pre-emphasis comes after it, at 16 kHz.
 *
 * Each frame also says how periodic the sound is (0..1, below): voiced speech is, breath, hiss, clicks and a fan are not.
 *
 * One file for two places: in an AudioWorklet it registers the processor 'voice-front' (posts { frames: [[t, le, ...mel,
 * voicing]] }, stops on the message 'stop');
 * as a page script it is window.VoiceFront, for clips and tests.
 *
 * MIT License, Copyright (c) 2025 Mika Suominen (the filter, window, FFT and mel bank below follow his code).
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
 * files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
 * modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice
 * shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY
 * OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
 * PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
 * THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
(function (G) {
'use strict';
const SR = 16000, N = 512, HOP = 256, BANDS = 40, PHASES = 64, PRE = 0.97;
// voicing: 48 ms of the 16 kHz sound before the pre-emphasis, a pitch of 70-500 Hz
const NV = 768, LAG_LO = 32, LAG_HI = 229;

class VoiceFront {
  constructor(inRate) {
    this.ratio = inRate / SR;
    // windowed sinc low-pass, cut at 0.45 of the 16 kHz rate (7.2 kHz), as long in time as HeadAudio's 32 taps at 16 kHz
    const r = Math.max(1, this.ratio), fc = 0.45 / r;
    this.taps = Math.round(32 * r);
    this.poly = [];
    const mid = (this.taps - 1) / 2;
    for (let p = 0; p < PHASES; p++) {
      const ph = p / PHASES, c = new Float32Array(this.taps);
      for (let i = 0; i < this.taps; i++) {
        const x = i - mid - ph;
        c[i] = (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / (this.taps - 1)));
      }
      this.poly.push(c);
    }
    this.hist = new Float32Array(this.taps); this.hpos = 0;     // circular history of input samples
    this.acc = 0; this.prev = 0;
    this.ring = new Float32Array(N); this.rpos = 0; this.filled = 0; this.sinceHop = 0; this.count = 0;
    // FFT tables, Hamming window, mel bank (HeadAudio, speaker warp 1: 30-7800 Hz)
    this.cs = new Float32Array(2 * N);
    for (let i = 0; i < N; i++) { const a = -2 * Math.PI * i / N; this.cs[2 * i] = Math.cos(a); this.cs[2 * i + 1] = Math.sin(a); }
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let j = 0; for (let k = 0; k < bits; k++) j = (j << 1) | ((i >> k) & 1); this.rev[i] = j; }
    this.win = Float32Array.from({ length: N }, (_, i) => 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (N - 1)));
    const mel = (f) => 2595 * Math.log10(1 + f / 700), inv = (m) => 700 * (Math.pow(10, m / 2595) - 1);
    const lo = mel(30), hi = mel(7800);
    const hz = Float32Array.from({ length: BANDS + 2 }, (_, i) => inv(lo + (hi - lo) / (BANDS + 1) * i));   // float32 as in HeadAudio
    const bin = Array.from(hz, (f) => Math.floor(f / SR * N));
    this.bank = [];
    for (let b = 0; b < BANDS; b++) {
      const f = new Float32Array(N / 2);
      for (let k = bin[b]; k < bin[b + 1]; k++) f[k] = (k - bin[b]) / (bin[b + 1] - bin[b]);
      for (let k = bin[b + 1]; k < bin[b + 2]; k++) f[k] = (bin[b + 2] - k) / (bin[b + 2] - bin[b + 1]);
      this.bank.push(f);
    }
    this.spec = new Float32Array(2 * N); this.pow = new Float32Array(N / 2); this.block = new Float32Array(N);
    this.onFrame = null;      // (t seconds at the window's centre, le, mel Float32Array(40), voicing) — the array is reused
    this.mel = new Float32Array(BANDS);
    // voicing (not in HeadAudio): the last NV samples before the pre-emphasis, a Hann window and that window's own autocorrelation
    this.yr = new Float32Array(NV); this.ypos = 0; this.vx = new Float32Array(NV); this.vr = new Float32Array(LAG_HI + 2);
    this.hann = Float32Array.from({ length: NV }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (NV - 1)));
    this.rw = new Float32Array(LAG_HI + 2);
    let w0 = 0;
    for (let i = 0; i < NV; i++) w0 += this.hann[i] * this.hann[i];
    for (let k = 0; k <= LAG_HI + 1; k++) { let s = 0; for (let i = 0; i + k < NV; i++) s += this.hann[i] * this.hann[i + k]; this.rw[k] = s / w0; }
  }
  /** Feed input samples (any length). */
  push(x) {
    const T = this.taps, step = 1 / this.ratio;
    for (let i = 0; i < x.length; i++) {
      this.hist[this.hpos] = x[i]; this.hpos = (this.hpos + 1) % T;
      this.acc += step;
      while (this.acc >= 1) {
        // the output sample fell (acc - 1) * ratio input samples ago: interpolate there, a fixed filter delay later
        const c = this.poly[Math.min(PHASES - 1, Math.floor((this.acc - 1) * this.ratio * PHASES))];
        let y = 0;
        for (let j = 0; j < T; j++) y += this.hist[(this.hpos - 1 - j + 2 * T) % T] * c[j];
        this.acc -= 1;
        const e = y - PRE * this.prev; this.prev = y;
        this.yr[this.ypos] = y; this.ypos = (this.ypos + 1) % NV;
        this.ring[this.rpos] = e; this.rpos = (this.rpos + 1) % N;
        this.count++;
        if (this.filled < N) this.filled++;
        if (++this.sinceHop >= HOP && this.filled >= N) { this.sinceHop = 0; this.frame(); }
      }
    }
  }
  frame() {
    const s = this.spec, b = this.block;
    for (let i = 0; i < N; i++) b[i] = this.ring[(this.rpos + i) % N];
    for (let i = 0; i < N; i++) { const j = this.rev[i]; s[2 * j] = b[i] * this.win[i]; s[2 * j + 1] = 0; }
    for (let h = 1; h < N; h <<= 1) {
      const st = h << 1, d = N / st;
      for (let k = 0; k < h; k++) {
        const tr = this.cs[2 * k * d], ti = this.cs[2 * k * d + 1];
        for (let j = k; j < N; j += st) {
          const i0 = j << 1, i1 = (j + h) << 1;
          const vr = s[i1] * tr - s[i1 + 1] * ti, vi = s[i1] * ti + s[i1 + 1] * tr;
          s[i1] = s[i0] - vr; s[i1 + 1] = s[i0 + 1] - vi; s[i0] += vr; s[i0 + 1] += vi;
        }
      }
    }
    let tot = 0;
    for (let k = 0; k < N / 2; k++) { const p = (s[2 * k] * s[2 * k] + s[2 * k + 1] * s[2 * k + 1]) / N; this.pow[k] = p; tot += p; }
    for (let m = 0; m < BANDS; m++) {
      const f = this.bank[m]; let sum = 0;
      for (let k = 0; k < N / 2; k++) sum += this.pow[k] * f[k];
      this.mel[m] = Math.log10(sum + 1e-10);
    }
    if (this.onFrame) this.onFrame(this.count / SR - N / SR / 2, Math.log10(tot + 1e-10), this.mel, this.voicing());
  }
  /** How periodic the last 48 ms are, 0..1: the highest peak of their autocorrelation at a voice's pitch (70-500 Hz), over the
   *  sound's own energy and divided by the window's autocorrelation at that lag (Boersma 1993). Before the pre-emphasis: it
   *  weakens the low harmonics, and the voicing with them. On the test sounds read Mandarin is above 0.5 in 98% of its
   *  syllables, a breath through an open mouth, a lip smack, a hiss swelling by 8 dB never. */
  voicing() {
    const x = this.vx, r = this.vr;
    let mean = 0;
    for (let i = 0; i < NV; i++) { x[i] = this.yr[(this.ypos + i) % NV]; mean += x[i]; }
    mean /= NV;
    let r0 = 0;
    for (let i = 0; i < NV; i++) { x[i] = (x[i] - mean) * this.hann[i]; r0 += x[i] * x[i]; }
    if (!(r0 > 1e-12)) return 0;
    for (let k = LAG_LO - 1; k <= LAG_HI + 1; k++) {
      let s = 0;
      for (let i = 0; i + k < NV; i++) s += x[i] * x[i + k];
      r[k] = s / r0 / this.rw[k];
    }
    let best = 0;
    for (let k = LAG_LO; k <= LAG_HI; k++) if (r[k] >= r[k - 1] && r[k] >= r[k + 1] && r[k] > best) best = r[k];
    return Math.min(1, best);
  }
}

if (typeof registerProcessor === 'function') {
  class VoiceFrontProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.out = []; this.alive = true;
      this.fresh();
      this.port.onmessage = (e) => { if (e.data === 'reset') this.fresh(); else if (e.data === 'stop') this.alive = false; };
    }
    fresh() {
      this.front = new VoiceFront(sampleRate);
      this.front.onFrame = (t, le, mel, v) => { const r = new Float32Array(BANDS + 3); r[0] = t; r[1] = le; r.set(mel, 2); r[BANDS + 2] = v; this.out.push(r); };
    }
    process(inputs) {
      const ch = inputs[0] && inputs[0][0];
      if (ch) this.front.push(ch);
      if (this.out.length) { this.port.postMessage({ frames: this.out }); this.out = []; }
      return this.alive;
    }
  }
  registerProcessor('voice-front', VoiceFrontProcessor);
} else {
  G.VoiceFront = VoiceFront;
}
})(typeof window !== 'undefined' ? window : globalThis);
