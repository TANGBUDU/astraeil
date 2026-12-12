'use strict';
/* The live mouth: one mouth the program draws every frame, whose outline, teeth and tongue change continuously with how far it
 * opens and with the shape of the lips, instead of eight drawings shown one at a time.
 *
 * A mouth is two lines from corner to corner, the upper and the lower lip line (with the corners at s = -1 and 1):
 *   upper  y = yc - At * pw(s, nt, mt)        lower  y = yc + Ab * pw(s, nb, mb)        pw(s, n, m) = (1 - |s|^n)^(1/m)
 * A shut mouth has the two lines on top of each other. Each line is drawn as a band (thicker at the sides, pointed at the corners,
 * its colour going from the middle to the sides); between them is the inside: a darker top, the tongue, the upper teeth (and
 * the lower ones in a grin). Around it a soft pink glow, the lower lip's shading and its small highlight.
 * The keyforms (KEYFORMS) are the eight drawings, measured from them (work/mouthlab.html fits these numbers by comparing the
 * drawn mouth with each drawing on the face, pixel by pixel), and three shut mouths made from the shut drawing (pursed, spread,
 * smiling). A frame mixes them: by how far the mouth opens (shut, a little, wide: 0, 0.5, 1) and by the lip shape (plain,
 * rounded, spread, smiling); the lines are mixed point by point, so every mix is one clean mouth, never two drawings at once.
 * Coordinates are pixels of the 125 x 95 patch the mouth drawings use (model.json "mouth"). */
const LiveMouth = (() => {
  const PW = 125, PH = 95, CX = 62.5;
  const N = 41;
  const SS = new Float32Array(N);                // the points along the mouth, closer together at the corners
  for (let i = 0; i < N; i++) SS[i] = -Math.cos(Math.PI * i / (N - 1));
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = (a, b, x) => { let t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  const pw = (s, n, m) => { const a = 1 - Math.pow(Math.abs(s), n); return a > 0 ? Math.pow(a, 1 / m) : 0; };

  // the numbers of a shape, and its colours ([r, g, b, a]; r, g, b 0..255, a 0..1)
  const NUM = ['hw', 'wT', 'wB', 'wE', 'tip', 'gT', 'gB', 'tgY', 'tgW', 'tgH', 'tgL', 'tU', 'tUs', 'tL', 'tLs', 'tShade', 'tGap', 'gr', 'lipDy', 'lipRx', 'lipRy',
    'hlDy', 'hlRx', 'hlA'];
  const COL = ['cE', 'cT', 'cB', 'iT', 'iB', 'tgC', 'gw', 'lipC'];
  const GEO = ['yc', 'At', 'nt', 'mt', 'Ab', 'nb', 'mb'];

  /** The two lines of a keyform, at the points SS. */
  function lines(k) {
    const U = new Float32Array(N), L = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      U[i] = k.yc - k.At * pw(SS[i], k.nt, k.mt);
      L[i] = k.closed ? U[i] : k.yc + k.Ab * pw(SS[i], k.nb, k.mb);
    }
    return { U, L };
  }
  function blank() {
    const F = { U: new Float32Array(N), L: new Float32Array(N) };
    for (const k of NUM) F[k] = 0;
    for (const k of COL) F[k] = [0, 0, 0, 0];
    return F;
  }
  /** Mixes keyforms (with their lines from lines()) by weight: [[keyform, lines, weight], ...]. */
  function mix(parts, F) {
    F = F || blank();
    F.U.fill(0); F.L.fill(0);
    for (const k of NUM) F[k] = 0;
    for (const k of COL) F[k].fill(0);
    let tot = 0;
    for (const [K, ln, w] of parts) {
      if (!(w > 0)) continue;
      tot += w;
      for (let i = 0; i < N; i++) { F.U[i] += w * ln.U[i]; F.L[i] += w * ln.L[i]; }
      for (const k of NUM) F[k] += w * K[k];
      for (const k of COL) { const c = K[k], o = F[k]; o[0] += w * c[0]; o[1] += w * c[1]; o[2] += w * c[2]; o[3] += w * (c.length > 3 ? c[3] : 1); }
    }
    if (tot > 0 && Math.abs(tot - 1) > 1e-6) {
      for (let i = 0; i < N; i++) { F.U[i] /= tot; F.L[i] /= tot; }
      for (const k of NUM) F[k] /= tot;
      for (const k of COL) for (let j = 0; j < 4; j++) F[k][j] /= tot;
    }
    return F;
  }

  const css = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp((c.length > 3 ? c[3] : 1) * (a === undefined ? 1 : a), 0, 1).toFixed(3)})`;
  const scratch = { nx: new Float32Array(N), ny: new Float32Array(N), h: new Float32Array(N), X: new Float32Array(N) };
  let glowCanvas = null;

  /** A band along a line Y (at the points X) of half width h, as a closed path. */
  function band(g, X, Y, h) {
    const { nx, ny } = scratch;
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
      let tx = X[b] - X[a], ty = Y[b] - Y[a];
      const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      nx[i] = -ty; ny[i] = tx;
    }
    g.moveTo(X[0] + nx[0] * h[0], Y[0] + ny[0] * h[0]);
    for (let i = 1; i < N; i++) g.lineTo(X[i] + nx[i] * h[i], Y[i] + ny[i] * h[i]);
    for (let i = N - 1; i >= 0; i--) g.lineTo(X[i] - nx[i] * h[i], Y[i] - ny[i] * h[i]);
    g.closePath();
  }
  function widths(F, mid) {
    const h = scratch.h;
    for (let i = 0; i < N; i++) {
      const s = Math.abs(SS[i]);
      h[i] = (mid + (F.wE - mid) * smooth(0.3, 0.9, s)) * (1 - (1 - F.tip) * smooth(0.86, 1.0, s));
    }
    return h;
  }
  /** The colour along a line: the middle colour, going over to the side colour around |s| = g. */
  function sideGradient(g, F, mid, gs) {
    const gr = g.createLinearGradient(CX - F.hw, 0, CX + F.hw, 0);
    for (let j = 0; j <= 16; j++) {
      const s = j / 8 - 1, t = smooth(gs - 0.25, gs + 0.25, Math.abs(s)), c = [0, 0, 0, 0];
      for (let q = 0; q < 4; q++) c[q] = mid[q] + (F.cE[q] - mid[q]) * t;
      gr.addColorStop(j / 16, css(c));
    }
    return gr;
  }
  function insidePath(g, X, F) {
    g.beginPath();
    g.moveTo(X[0], F.U[0]);
    for (let i = 1; i < N; i++) g.lineTo(X[i], F.U[i]);
    for (let i = N - 1; i >= 0; i--) g.lineTo(X[i], F.L[i]);
    g.closePath();
  }
  function blob(g, x, y, rx, ry, c, a) {
    if (!(a > 0.003) || rx <= 0.05 || ry <= 0.05) return;
    g.save(); g.translate(x, y); g.scale(rx, ry);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gr.addColorStop(0, css(c, a)); gr.addColorStop(0.5, css(c, a * 0.6)); gr.addColorStop(1, css(c, 0));
    g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore();
  }

  /** Draws the shape F on a canvas of (125 * S) x (95 * S) pixels (cleared first). */
  function draw(g, F, S) {
    const cw = g.canvas.width, ch = g.canvas.height, X = scratch.X;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    for (let i = 0; i < N; i++) X[i] = CX + SS[i] * F.hw;
    const mid = (F.U[(N - 1) / 2] + F.L[(N - 1) / 2]) / 2;
    let top = 1e9, bot = -1e9, depth = F.L[(N - 1) / 2] - F.U[(N - 1) / 2];
    for (let i = 0; i < N; i++) { top = Math.min(top, F.U[i]); bot = Math.max(bot, F.L[i]); }
    // the soft glow around the mouth: the mouth's outline drawn on the side, and only its blurred shadow put in place
    if (F.gw[3] > 0.003 && F.gr > 0.05) {
      if (!glowCanvas || glowCanvas.width !== cw || glowCanvas.height !== ch) {
        glowCanvas = (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(cw, ch) : Object.assign(document.createElement('canvas'), { width: cw, height: ch });
      }
      const q = glowCanvas.getContext('2d');
      q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, cw, ch); q.setTransform(S, 0, 0, S, 0, 0);
      q.fillStyle = '#000';
      insidePath(q, X, F); q.fill();
      q.beginPath(); band(q, X, F.U, widths(F, F.wT)); q.fill();
      q.beginPath(); band(q, X, F.L, widths(F, F.wB)); q.fill();
      g.save();
      g.shadowColor = css(F.gw); g.shadowBlur = F.gr * S; g.shadowOffsetX = cw * 2;
      g.drawImage(glowCanvas, -cw * 2, 0);
      g.restore();
    }
    g.setTransform(S, 0, 0, S, 0, 0);
    // the lower lip: pink below the lower line, and its highlight is drawn last
    blob(g, CX, F.L[(N - 1) / 2] + F.lipDy, F.lipRx * F.hw, F.lipRy, F.lipC, F.lipC[3]);
    // the inside
    if (bot - top > 0.05 && depth > 0.02) {
      g.save();
      insidePath(g, X, F); g.clip();
      const gi = g.createLinearGradient(0, top, 0, bot);
      gi.addColorStop(0, css(F.iT)); gi.addColorStop(1, css(F.iB));
      g.fillStyle = gi; g.fillRect(CX - F.hw - 2, top - 2, 2 * F.hw + 4, bot - top + 4);
      // the tongue: an ellipse rising from the bottom, lighter towards its middle. It sits behind the lower teeth: once they show
      // (a grin), it fades out instead of floating between the two rows
      const tga = 1 - smooth(1.5, 6, F.tL);
      if (F.tgW > 0.02 && F.tgH > 0.02 && tga > 0.01) {
        const y0 = F.U[(N - 1) / 2] + F.tgY * depth, ry = Math.max(0.3, F.tgH * depth), c = F.tgC, l = F.tgL || 0;
        g.save(); g.translate(CX, y0 + ry); g.scale(Math.max(0.3, F.tgW * F.hw), ry);
        const gt = g.createRadialGradient(0, -0.2, 0, 0, 0, 1);
        gt.addColorStop(0, css([Math.min(255, c[0] + l), Math.min(255, c[1] + l), Math.min(255, c[2] + l), c[3]])); gt.addColorStop(1, css(c));
        g.globalAlpha = tga; g.beginPath(); g.arc(0, 0, 1, 0, 2 * Math.PI); g.fillStyle = gt; g.fill(); g.restore();
      }
      // teeth: a white band hanging from the upper line, and one standing on the lower line (a grin)
      const teeth = (fromU, t, ts) => {
        if (t <= 0.05 || ts <= 0.02) return;
        g.beginPath();
        const Y = fromU ? F.U : F.L, sg = fromU ? 1 : -1;
        let first = true;
        for (let i = 0; i < N; i++) {
          const r = SS[i] / ts;
          if (Math.abs(r) > 1) continue;
          const y = Y[i] + sg * t * Math.pow(1 - r * r, 0.6);
          if (first) { g.moveTo(X[i], Y[i] - sg * 2); first = false; }
          g.lineTo(X[i], y);
        }
        for (let i = N - 1; i >= 0; i--) if (Math.abs(SS[i] / ts) <= 1) g.lineTo(X[i], Y[i] - sg * 2);
        g.closePath();
        const yA = (fromU ? top : bot), yB = yA + sg * t;
        const gt = g.createLinearGradient(0, yA, 0, yB);
        const sh = 255 - F.tShade;
        gt.addColorStop(0, 'rgb(253,253,251)'); gt.addColorStop(0.7, 'rgb(250,249,248)'); gt.addColorStop(1, `rgb(${sh | 0},${(sh - 4) | 0},${(sh - 6) | 0})`);
        g.fillStyle = gt; g.fill();
      };
      teeth(true, F.tU, F.tUs);
      teeth(false, F.tL, F.tLs);
      if (F.tGap > 0.01 && F.tL > 0.5) {     // where the upper and the lower teeth meet: a grey line, fading in the middle
        const gg = g.createLinearGradient(CX - F.hw, 0, CX + F.hw, 0);
        gg.addColorStop(0, `rgba(120,95,95,${F.tGap.toFixed(3)})`); gg.addColorStop(0.3, `rgba(150,130,130,${(F.tGap * 0.6).toFixed(3)})`);
        gg.addColorStop(0.5, 'rgba(170,150,150,0)'); gg.addColorStop(0.7, `rgba(150,130,130,${(F.tGap * 0.6).toFixed(3)})`); gg.addColorStop(1, `rgba(120,95,95,${F.tGap.toFixed(3)})`);
        g.beginPath();
        for (let i = 0; i < N; i++) { const y = F.U[i] + Math.min(F.tU, (F.L[i] - F.U[i]) * 0.55); if (i) g.lineTo(X[i], y); else g.moveTo(X[i], y); }
        g.strokeStyle = gg; g.lineWidth = 0.9; g.stroke();
      }
      g.restore();
    }
    // the lip lines
    g.beginPath(); band(g, X, F.L, widths(F, F.wB)); g.fillStyle = sideGradient(g, F, F.cB, F.gB); g.fill();
    g.beginPath(); band(g, X, F.U, widths(F, F.wT)); g.fillStyle = sideGradient(g, F, F.cT, F.gT); g.fill();
    // the highlight on the lower lip
    blob(g, CX, F.L[(N - 1) / 2] + F.hlDy, F.hlRx * F.hw, 0.9, [255, 255, 255, 1], F.hlA);
    return { top, bot, depth, mid, gap: Math.max(0, depth - F.wT - F.wB) };
  }

  // ---- the keyforms, and a frame's shape from how far the mouth opens and the lip shape
  const KF = {};
  const LN = {};
  /** Sets the keyforms: the eight drawings' (fitted), and the shut mouths made from the shut one: pursed (short and nearly
   *  straight), spread (longer, flatter) and smiling (longer, the corners up). */
  function setKeyforms(fit) {
    for (const n in fit) KF[n] = fit[n];
    const c = KF.closed, mid = c.yc - c.At;                       // the middle of the shut line (it dips there: At < 0)
    const shut = (hw, At) => ({ ...c, cE: c.cE.slice(), cT: c.cT.slice(), cB: c.cB.slice(), hw, At, yc: mid + At });
    KF.pout = shut(11, -1.2);
    KF.flat = shut(c.hw * 1.2, c.At * 0.75);
    KF.smile0 = shut(c.hw * 1.12, c.At * 1.35);
    for (const n in KF) LN[n] = lines(KF[n]);
  }
  // keyforms by lip shape, for shut, a little open, wide open (the smile a little open is the grin with teeth: the i drawing)
  const FAM = { plain: ['closed', 'half', 'a'], round: ['pout', 'u', 'o'], wide: ['flat', 'i', 'e'], smile: ['smile0', 'i', 'happy'] };
  const parts = [];
  /** The shape for an opening u (0 shut, 0.5 a little, 1 wide) and the weights of rounded (r), spread (d) and smiling (h) lips
   *  (plain lips take the rest); fr (0..1) pulls the corners down (a frown, a sulk: the shut line turns into a "へ"), and
   *  narrows the mouth a little. */
  function shape(u, r, d, h, F, fr) {
    u = clamp(u, 0, 1);
    const p = Math.max(0, 1 - r - d - h), j = u < 0.5 ? 0 : 1, t = u < 0.5 ? u / 0.5 : (u - 0.5) / 0.5;
    parts.length = 0;
    for (const [fam, w] of [['plain', p], ['round', r], ['wide', d], ['smile', h]]) {
      if (!(w > 1e-4)) continue;
      const ks = FAM[fam];
      parts.push([KF[ks[j]], LN[ks[j]], w * (1 - t)], [KF[ks[j + 1]], LN[ks[j + 1]], w * t]);
    }
    F = mix(parts, F);
    if (fr > 0.001) {
      for (let i = 0; i < N; i++) { const dy = fr * DROOP * Math.pow(Math.abs(SS[i]), 1.6); F.U[i] += dy; F.L[i] += dy; }
      F.hw *= 1 - 0.12 * fr;
    }
    return F;
  }
  const DROOP = 12;          // how far the corners go down at fr = 1 (the shut mouth's corners sit 6.5 above its middle)

  return { PW, PH, CX, N, SS, NUM, COL, GEO, pw, lines, mix, blank, draw, shape, setKeyforms, KF };
})();
if (typeof window !== 'undefined') window.LiveMouth = LiveMouth;
/* KEYFORMS BEGIN (written by tools/mouth_keyforms.py from work/capture/mouth_keyforms.json) */
// fitted to the drawings by work/mouthlab.html; mean squared colour difference over the patch (0..255 a channel): closed 8, half 18, a 23, o 10, happy 38, i 41, u 15, e 23
LiveMouth.setKeyforms({
  closed: { wT: 1.322, wB: 0.492, wE: 1.119, tip: 0.845, cE: [80, 41, 34, 1], cT: [247, 160, 156, 0.41], cB: [255, 234, 205, 0.98], gT: 0.641, gB: 0.231, iT: [150, 62, 60, 1], iB: [175, 85, 80, 1], tgY: 0.35, tgW: 0.75, tgH: 0.8, tgL: 15, tgC: [232, 145, 140, 1], tU: 0, tUs: 0.68, tL: 0, tLs: 0.6, tShade: 30, tGap: 0, gw: [235, 153, 147, 0.67], gr: 4.484, lipDy: 4.125, lipRx: 0.869, lipRy: 8.925, lipC: [240, 132, 112, 0.7], hlDy: 5.016, hlRx: 0.358, hlA: 1, hw: 31.781, yc: 33.438, At: -6.537, nt: 2.178, mt: 1.131, Ab: 7.1, nb: 2, mb: 1, closed: true },
  half: { wT: 0.709, wB: 0.2, wE: 1.031, tip: 0.995, cE: [94, 39, 37, 1], cT: [24, 4, 2, 0.3], cB: [127, 129, 132, 0.36], gT: 1, gB: 0.05, iT: [145, 74, 62, 1], iB: [182, 90, 88, 1], tgY: 0.35, tgW: 0.817, tgH: 0.341, tgL: 9, tgC: [202, 116, 104, 1], tU: 3.5, tUs: 0.597, tL: 0.062, tLs: 0.57, tShade: 21.875, tGap: 0, gw: [129, 20, 15, 0.9], gr: 1.375, lipDy: -0.25, lipRx: 0.835, lipRy: 11.937, lipC: [228, 124, 111, 0.79], hlDy: 3.938, hlRx: 0.389, hlA: 0.784, hw: 26.625, yc: 34.8, At: 3.9, nt: 3.246, mt: 0.5, Ab: 17.312, nb: 1.896, mb: 1.639 },
  a: { wT: 0.728, wB: 0.631, wE: 0.797, tip: 0.972, cE: [100, 47, 42, 1], cT: [193, 144, 127, 0.98], cB: [186, 107, 97, 0.97], gT: 0.338, gB: 0.353, iT: [144, 74, 72, 1], iB: [186, 88, 82, 1], tgY: 0.361, tgW: 0.944, tgH: 0.47, tgL: 3.5, tgC: [231, 146, 139, 1], tU: 5.844, tUs: 0.678, tL: 0.062, tLs: 0.6, tShade: 0, tGap: 0, gw: [241, 162, 159, 0.41], gr: 4.312, lipDy: -1.25, lipRx: 0.738, lipRy: 12, lipC: [230, 114, 88, 0.64], hlDy: 4.062, hlRx: 0.235, hlA: 0.681, hw: 32.469, yc: 36, At: 10.2, nt: 1.242, mt: 3.594, Ab: 29.325, nb: 1.96, mb: 1.592 },
  o: { wT: 1, wB: 0.57, wE: 0.975, tip: 0.578, cE: [110, 47, 41, 1], cT: [100, 26, 22, 0.65], cB: [216, 140, 132, 0.75], gT: 0.325, gB: 0.272, iT: [171, 68, 64, 1], iB: [156, 68, 61, 1], tgY: 0.42, tgW: 1.097, tgH: 0.406, tgL: 3, tgC: [220, 125, 120, 1], tU: 0, tUs: 0.68, tL: 0.062, tLs: 0.57, tShade: 38.75, tGap: 0, gw: [226, 136, 132, 0.48], gr: 2.258, lipDy: -1.625, lipRx: 1.075, lipRy: 12, lipC: [222, 100, 77, 0.65], hlDy: 3.258, hlRx: 0.597, hlA: 1, hw: 14, yc: 44.4, At: 17.6, nt: 1.99, mt: 1.648, Ab: 15.3, nb: 1.71, mb: 2.015 },
  happy: { wT: 1.019, wB: 0.491, wE: 0.9, tip: 1, cE: [88, 34, 32, 1], cT: [136, 98, 83, 0.21], cB: [192, 126, 110, 1], gT: 0.556, gB: 0.238, iT: [143, 67, 68, 1], iB: [219, 116, 112, 1], tgY: 0.34, tgW: 0.957, tgH: 0.519, tgL: 2.5, tgC: [237, 151, 145, 1], tU: 6.938, tUs: 0.73, tL: 0, tLs: 0.54, tShade: 20, tGap: 0, gw: [114, 40, 46, 0.95], gr: 1.344, lipDy: -1.219, lipRx: 0.636, lipRy: 12, lipC: [239, 134, 120, 0.67], hlDy: 4.078, hlRx: 0.17, hlA: 0.916, hw: 38.5, yc: 25.7, At: 3.962, nt: 2.087, mt: 1.125, Ab: 43.169, nb: 1.96, mb: 1.62 },
  i: { wT: 0.963, wB: 0.322, wE: 1.087, tip: 0.517, cE: [109, 57, 55, 1], cT: [146, 93, 89, 0.69], cB: [241, 255, 255, 0.97], gT: 0.575, gB: 0.183, iT: [112, 52, 40, 1], iB: [137, 97, 112, 1], tgY: 0.35, tgW: 0, tgH: 0, tgL: 15, tgC: [232, 145, 140, 1], tU: 16.781, tUs: 0.923, tL: 10.844, tLs: 0.891, tShade: 0, tGap: 0.806, gw: [194, 90, 83, 0.6], gr: 2.75, lipDy: 0.312, lipRx: 0.7, lipRy: 11.95, lipC: [210, 96, 86, 0.71], hlDy: 4.703, hlRx: 0.319, hlA: 1, hw: 43.375, yc: 33.6, At: 3.7, nt: 7.137, mt: 2.17, Ab: 15.844, nb: 2.496, mb: 1.741 },
  u: { wT: 0.822, wB: 0.95, wE: 1.5, tip: 0.85, cE: [136, 67, 61, 1], cT: [106, 43, 24, 0.4], cB: [178, 107, 103, 1], gT: 0.313, gB: 1, iT: [164, 76, 73, 1], iB: [210, 122, 106, 1], tgY: 0.37, tgW: 1.135, tgH: 0.352, tgL: 9.5, tgC: [216, 129, 124, 1], tU: 0, tUs: 0.68, tL: 0, tLs: 0.6, tShade: 30, tGap: 0, gw: [238, 91, 90, 0.8], gr: 6, lipDy: 5.516, lipRx: 1.2, lipRy: 12, lipC: [240, 138, 128, 0.75], hlDy: 3.5, hlRx: 0.04, hlA: 0.6, hw: 6.2, yc: 41.6, At: 9.6, nt: 2.308, mt: 1.211, Ab: 9.7, nb: 1.859, mb: 2.4 },
  e: { wT: 1.689, wB: 0.397, wE: 1.214, tip: 1, cE: [71, 18, 19, 1], cT: [253, 252, 251, 0.38], cB: [63, 30, 32, 0.25], gT: 0.65, gB: 0.913, iT: [150, 80, 72, 1], iB: [214, 100, 91, 1], tgY: 0.3, tgW: 0.93, tgH: 0.444, tgL: 6, tgC: [217, 135, 122, 1], tU: 5.297, tUs: 0.663, tL: 0, tLs: 0.6, tShade: 8.75, tGap: 0, gw: [92, 10, 0, 1], gr: 0.75, lipDy: -1.75, lipRx: 0.781, lipRy: 12, lipC: [237, 107, 81, 0.68], hlDy: 4.203, hlRx: 0.239, hlA: 1, hw: 33.453, yc: 32.169, At: 6.394, nt: 2.496, mt: 1.28, Ab: 31.5, nb: 1.929, mb: 1.771 },
});
/* KEYFORMS END */
