// node tools/voice_profiles.cjs  —  checks the deployed weights and streaming API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const web = path.join(__dirname, '..', 'web');
globalThis.window = globalThis;
globalThis.document = {
  currentScript: { src: 'http://localhost/track.js' }, addEventListener() {},
  createElement: () => ({ setAttribute() {} }),
};
globalThis.addEventListener = () => {};
globalThis.location = { search: '' };
const preferences = new Map();
globalThis.localStorage = {
  getItem: k => preferences.get(k), setItem: (k, v) => preferences.set(k, v),
};
let requests = 0;
globalThis.fetch = async url => {
  const name = path.basename(new URL(url).pathname);
  assert.equal(name, 'voice_multi.json');
  requests++;
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(path.join(web, name))) };
};
require(path.join(web, 'voice.js'));
require(path.join(web, 'track.js'));

(async () => {
  const fd = window.FaceDrive;
  assert.equal(fd.status().lipLanguage, 'auto');
  assert(await fd.offline.voiceReady());
  const { vox } = fd._debug, m = vox.mouth;
  assert.deepEqual(m.profiles, ['auto', 'zh', 'ja', 'en']);
  assert.equal(m.classes.length, 13);
  assert.equal(m.bands, 40);
  const responses = [];
  for (const mode of m.profiles) {
    assert(fd.setLipLanguage(mode));
    assert.equal(m.profile, mode);
    assert.equal(JSON.parse(preferences.get('facedrive.v1')).lipLanguage, mode);
    assert.equal(vox.amp, 0);
    m.reset();
    for (let i = 0; i < 80; i++) {
      const t = (i + 1) * 0.016;
      const mel = Float32Array.from(m.gmean, (value, b) => value + Math.cos(0.13 * i + b * 0.7));
      assert(m.push(t, -2.1, mel, true));
      assert(m.t <= t);
      assert(m.prob.every(p => p >= 0 && p <= 1));
      assert(Math.abs(m.prob.reduce((s, p) => s + p, 0) - 1) < 1e-5);
      const s = m.shape();
      assert(Number.isFinite(s.open) && s.open >= 0 && s.open <= 1);
    }
    responses.push(Array.from(m.prob, p => p.toFixed(4)).join(','));
    vox.amp = 0.9;
  }
  assert.equal(new Set(responses).size, 4, 'profile outputs should be distinct');
  assert(!fd.setLipLanguage('unknown'));
  assert.equal(fd.status().lipLanguage, 'en');
  assert(fd.setLipLanguage('auto'));
  assert.equal(m.support, 0);
  assert.equal(vox.amp, 0);
  assert.equal(vox.pause, 0);
  m.reset();
  m.push(0, -1, m.gmean, true);
  for (let i = 1; i <= 80; i++) m.push(i * 0.016, -3.4, m.gmean, true);
  assert(m.P < -2 && m.P >= -3.4, 'a loud phrase masked a quieter one');
  m.reset();
  m.push(0, -4, m.gmean, true);
  assert.equal(m.P, -4);
  assert.equal(requests, 1, 'changing language must not fetch another model');
  console.log('Speech profiles OK');
})().catch(e => { console.error(e); process.exitCode = 1; });
