// node tools/mouth_regression.cjs
// Deterministic input for the normal offline tracker. No camera, microphone,
// browser or downloaded recordings required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function tracker(search = '') {
  const env = {
    window: {}, location: { search }, URL, URLSearchParams, console, performance,
    addEventListener() {},
    document: {
      currentScript: { src: 'http://localhost/track.js' },
      createElement: () => ({ setAttribute() {} }), addEventListener() {},
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/track.js'), 'utf8'), env);
  const fd = env.window.FaceDrive, { eng, vox } = fd._debug;
  // Substitute the landmarker and classifier only. Exercise calibration,
  // filtering, articulation, voicing, onset/release and the actual mixer.
  const points = Array.from({ length: 478 }, () => ({ x: 0, y: 0, z: 0 }));
  points[263].x = 0.50; points[291].x = 0.25;
  const mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1];
  eng.promise = Promise.resolve();
  eng.lm = { detect({ gap, jaw, lipWidth }) {
    if (gap === null) return { faceLandmarks: [] };
    points[291].x = lipWidth;
    points[14].y = lipWidth * gap;
    return { faceLandmarks: [points], facialTransformationMatrixes: [{ data: mat }],
      faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: jaw }] }] };
  } };
  const classes = 'AEIOUNPFCS';
  vox.mouth = {
    M: { hop: 0.016 }, idx: Object.fromEntries([...classes].map((c, i) => [c, i])),
    prob: new Float32Array(classes.length), reset() { this.prob.fill(0); },
    push(t, le, mel) { this.t = t; this.prob.fill(0); this.prob[mel[0]] = 1; return true; },
  };
  let t = 0, audio = 0;
  return { fd, async step(gap, sound, dt, jaw = gap, lipWidth = 0.25) {
    t += dt;
    fd.offline.mic(sound === 'S' ? 0.00001 : 0.11, dt);
    while (audio + 0.016 <= t) {
      const frame = new Float32Array(43);
      frame[0] = audio += 0.016;
      frame[1] = sound === 'S' ? -8 : -2;
      // Hum is periodic and loud, but classified as non-speech.
      frame[2] = classes.indexOf(sound === 'hum' ? 'S' : sound);
      frame[42] = sound === 'S' ? 0 : 0.95;
      fd.offline.voice([frame]);
    }
    await fd.offline.frame({ width: 1, height: 1, gap, jaw, lipWidth }, t);
    return { ...fd.update(dt, gap !== null) };
  } };
}

async function check(fps, search = '') {
  const { fd, step } = tracker(search), dt = 1 / fps, before15 = search.includes('lips=14');
  async function run(seconds, gap, sound) {
    let out;
    for (let i = 0; i < Math.ceil(seconds * fps); i++) out = await step(gap, sound, dt);
    return out;
  }
  await run(1.2, 0, 'S');
  assert(fd.status().calibrated);
  // Confirm a new opening after a pause. A bad sample between two closed
  // pictures must not trigger an entire syllable, even over a loud voice.
  const spike = await step(0.24, 'A', dt);
  assert(spike.lipOpen < 0.04, 'a single stray picture opened the resting mouth');
  await run(0.25, 0, 'S');
  for (let i = 0; i < 3 * fps; i++) {
    const m = await step(0.021 + 0.019 * Math.sin(19 * i * dt), 'A', dt);
    assert(m.lipOpen < 0.04 && m.vw === 0, 'nearby voice took over a resting mouth');
  }
  assert((await run(0.15, 0.20, 'A')).lipOpen > 0.45, 'missed voiced onset');
  // Several render ticks and audio hops, still the same camera picture.
  const anchor = await step(0.21, 'O', dt);
  assert(anchor.vw > 0, 'vowel assistance did not engage during speech');
  for (let i = 0; i < 4; i++) {
    Object.assign(fd._debug.vox, { open: i % 2, round: i % 2, spread: 1 - i % 2 });
    const extra = fd.update(1 / 120, true);
    assert(Math.abs(extra.lipOpen / extra.w - anchor.lipOpen / anchor.w) < 1e-6,
      'audio changed the aperture between camera pictures');
    for (const key of ['voiceO', 'voiceWide', 'vw']) assert.equal(extra[key], anchor[key],
      'vowel changed the target repeatedly on a single camera picture');
  }
  // Audio and the jaw can both lag behind a single frame of lip contact.
  const contact = await step(0.012, 'A', dt, 0.28);
  assert(contact.lipOpen === 0 && contact.mouthOpen === 0,
    'a carried vowel or dropped jaw reopened visibly sealed lips');
  // Since version 15 the lip family stays the voice's through the contact (the shape used to swing to the camera's and
  // back at every syllable); before, the voice let go of sealed lips.
  if (before15) assert(contact.vw === 0, 'the voice kept its hold on sealed lips');
  else assert(contact.vw > 0.5, 'the lip family went back to the camera at a lip contact');
  assert(contact.closeTau < 0.02, 'contact took too long to reach the drawing');
  const small = await step(0.09, 'A', dt, 0.21);
  const large = await step(0.25, 'A', dt, 0.21);
  assert(small.lipOpen > 0.1 && large.lipOpen > small.lipOpen + 0.25, 'fixed volume flattened articulation');
  const rounded = await step(0.17, 'A', dt, 0.21, 0.206);
  const spread = await step(0.17, 'A', dt, 0.21, 0.295);
  assert(rounded.mouthO > spread.mouthO + 0.3 && spread.mouthWide > rounded.mouthWide + 0.3,
    'a stale vowel overrode a visible change of width');
  assert((await run(0.11, 0, 'P')).lipOpen < 0.1, 'missed lip closure');
  await run(0.15, 0.20, 'A');
  assert((await run(0.16, 0, 'hum')).lipOpen < 0.06, 'periodic background opened a pause');
  assert((await run(0.10, 0.20, 'A')).lipOpen > 0.35, 'speech did not resume after noise');
  await run(0.15, 0.20, 'O');
  const lost = await step(null, 'A', dt);
  assert(lost.lipOpen === 0 && lost.vw === 0, 'lost face switched to voice only');
  await run(0.15, 0.18, 'A');
  const rest = await run(0.45, 0, 'S');
  assert(rest.lipOpen < 0.01 && fd._debug.vox.amp === 0, 'vowel leaked through pause');
  assert((await run(0.8, 0.28, 'S')).lipOpen > 0.5, 'silent opening was suppressed');
  const held = await step(0.28, 'A', dt);
  const nearby = await run(0.5, 0.28, 'O');
  assert(Math.abs(held.lipOpen - nearby.lipOpen) < 0.04 && nearby.vw === 0, 'another voice animated a held pose');
  await run(0.15, 0.14, 'O');
  fd.recalibrate();
  assert((await step(0, 'A', dt)).lipOpen === 0 && fd._debug.vox.amp === 0, 'stale mouth after calibration');
  fd.recalibrate();
  for (let i = 0; i < fps; i++) await step(i % 2 ? 0.26 : 0.14, 'A', dt);
  assert(fd.status().calibrated && (await run(0.12, 0.17, 'A')).lipOpen > 0.3,
    'starting mid-phrase calibrated a vowel as the closed mouth');
  fd.recalibrate();
  await run(1.0, 0.21, 'A');
  await run(0.2, 0.01, 'S');
  assert((await run(0.12, 0.16, 'A')).lipOpen > 0.25, 'first closure failed to correct a high rest');
  // A repeated high/low tracking error on a held vowel must settle. Do not
  // solve this by freezing the pose: real successive syllables must still move.
  fd.recalibrate();
  await run(1.2, 0, 'S');
  await run(0.25, 0.16, 'A');
  const values = [];
  for (let i = 0; i < fps * 2; i++) {
    const r = await step(i % 2 ? 0.24 : 0.08, 'A', dt, 0.16, i % 2 ? 0.23 : 0.27);
    if (i >= fps) values.push(r.lipOpen);
  }
  assert(Math.max(...values) - Math.min(...values) < 0.06, 'alternating landmarks flapped on a held vowel');
  assert(Math.min(...values) > 0.30, 'a sustained vowel was clamped closed');
  for (let i = 0; i < 4; i++) {
    assert((await run(0.12, 0.23, 'A')).lipOpen > 0.40, 'missed successive opening');
    assert((await run(0.08, 0.01, 'P')).lipOpen < 0.04, 'missed successive closure');
  }
  fd.offline.end();
  console.log(fps + ' fps OK' + (before15 ? ' (?lips=14)' : ''));
}
// Version 15: with a face, the voice names the lip family (plain, round or spread) and the lips part the mouth.
async function checkFamily(fps) {
  const { fd, step } = tracker(), dt = 1 / fps, { vox, lipFam } = fd._debug;
  const same = tracker();                // the same lips under one vowel throughout: the opening must not differ
  for (let i = 0; i < Math.ceil(1.2 * fps); i++) { await step(0, 'S', dt); await same.step(0, 'S', dt); }
  // Lips that open and close 2.5 times a second, as in speech; `sound(i)` names the vowel heard at each picture.
  const n = Math.round(0.4 * fps);
  let k = 0, out;
  async function talk(periods, sound) {
    for (let i = 0; i < periods * n; i++, k++) {
      const gap = 0.20 + 0.06 * Math.sin(2 * Math.PI * k / n);
      out = await step(gap, sound(i), dt);
      const ref = await same.step(gap, 'A', dt);
      assert(Math.abs(out.lipOpen - ref.lipOpen) < 1e-9, 'the vowel changed how far the lips part the mouth');
    }
    return out;
  }
  const plain = await talk(2, () => 'A');
  assert(plain.vw > 0.9 && plain.voiceO < 0.1 && plain.voiceWide < 0.1, 'an open vowel did not leave the lips plain');
  const wide = await talk(2, () => 'I');
  assert(wide.vw > 0.9 && wide.voiceWide > 0.9 && wide.voiceO < 0.1, 'the voice did not name the spread lips');
  const pursed = await talk(2, () => 'U');
  assert(pursed.vw > 0.9 && pursed.voiceO > 0.9, 'the voice did not name the round lips');
  // Evidence that swings between two families faster than the hold must not hand the lead over each time.
  let changes = 0, lead = vox.fam;
  await talk(2, (i) => {
    if (vox.fam !== lead) { changes++; lead = vox.fam; }
    return i % 2 ? 'I' : 'U';
  });
  const hold = lipFam.hold[0] + (lipFam.hold[1] - lipFam.hold[0]) * fd.settings.lipStability;
  assert(changes <= Math.floor(0.8 / hold) + 1, 'the lip family changed hands faster than its hold allows');
  // Lips that stop moving give the voice no say, whoever is talking.
  for (let i = 0; i < Math.ceil(0.8 * fps); i++) out = await step(0.20, 'U', dt);
  assert(out.vw === 0, 'a voice kept shaping lips that had stopped moving');
  fd.offline.end(); same.fd.offline.end();
  console.log(fps + ' fps lip family OK');
}
function checkLiveTiming() {
  const { fd } = tracker();
  const { st, eng, cal } = fd._debug;
  eng.mode = 'worker';
  // A camera without a stream exercises update() without opening a real device.
  Object.assign(st, { running: true, face: true, w: 1, lipGap: 0.24, source: 'camera' });
  cal.ready = true;
  function tick(latency, age = 20) {
    st.fpsT = performance.now() - 1100;
    st.latency = latency;
    st.faceWall = performance.now() - age;
    return fd.update(1 / 60);
  }
  assert(tick(12).lipOpen > 0.5);
  assert(tick(12, 150).lipOpen > 0.5, 'a late worker reply created a false closure');
  assert.equal(tick(12, 240).lipOpen, 0, 'a stalled camera held a stale open mouth');
  st.dtDet = 1 / 15; st.face = false;
  assert(tick(12, 120).lipOpen > 0.5, 'one missed slow camera picture snapped the lips shut');
  assert.equal(tick(12, 225).lipOpen, 0, 'lost face stayed open too long');
  st.face = true;
  assert.equal(tick(70).renderInterval, 30);
  assert.equal(tick(37).renderInterval, 30, 'unstable pacing under load');
  assert.equal(tick(22).renderInterval, 15);
  assert.equal(tick(12).renderInterval, 0, 'pacing never recovered');
  st.running = false;
  assert.equal(tick(80).renderInterval, 0, 'capture changed normal animation');
  console.log('Live camera timing OK');
}
(async () => {
  for (const fps of [15, 25, 30, 60]) { await check(fps); await check(fps, '?lips=14'); await checkFamily(fps); }
  checkLiveTiming();
})()
  .catch(e => { console.error(e); process.exitCode = 1; });
