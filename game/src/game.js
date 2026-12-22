// Sunset Grand Prix — an original top-down kart racer in plain canvas + WebAudio.
// No libraries, no assets, no network: every sprite is drawn with paths, every
// sound is synthesised. Eight karts, three laps, drift boosts, items, AI rivals.
'use strict';

const params = new URLSearchParams(location.search);
const SEED = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
const SHOT = params.get('shot') || '';

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(SEED);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function fmtTime(s) {
  if (!isFinite(s) || s == null) return '--:--.-';
  const m = Math.floor(s / 60), sec = s - m * 60;
  return m + ':' + (sec < 10 ? '0' : '') + sec.toFixed(1);
}
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th');

// ---------------------------------------------------------------- track
// Control points of the coastal loop (world units). A closed Catmull-Rom
// spline through them is sampled once; everything (kerbs, AI line, progress,
// minimap, off-track tests) reads that sample table.
const CTRL = [
  [0, -980], [520, -940], [880, -700], [820, -340], [1040, -60], [900, 300],
  [520, 330], [430, 640], [700, 920], [330, 1120], [-180, 1040], [-420, 760],
  [-860, 820], [-1080, 460], [-820, 140], [-1020, -260], [-760, -640], [-380, -560],
  [-300, -860],
];
const TRACK_HALF = 118;           // half the asphalt width
const SAMPLES = [];
(function buildTrack() {
  const n = CTRL.length, per = 26;
  for (let i = 0; i < n; i++) {
    const p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      SAMPLES.push({ x, y, tx: 0, ty: 0, nx: 0, ny: 0, curve: 0 });
    }
  }
  const m = SAMPLES.length;
  for (let i = 0; i < m; i++) {
    const a = SAMPLES[(i - 1 + m) % m], b = SAMPLES[(i + 1) % m], s = SAMPLES[i];
    let dx = b.x - a.x, dy = b.y - a.y; const L = Math.hypot(dx, dy) || 1;
    s.tx = dx / L; s.ty = dy / L; s.nx = -s.ty; s.ny = s.tx;
  }
  for (let i = 0; i < m; i++) {
    const a = SAMPLES[i], b = SAMPLES[(i + 14) % m];
    a.curve = Math.abs(angDiff(Math.atan2(b.ty, b.tx), Math.atan2(a.ty, a.tx)));
  }
})();
const NS = SAMPLES.length;
let trackLen = 0;
for (let i = 0; i < NS; i++) {
  const a = SAMPLES[i], b = SAMPLES[(i + 1) % NS];
  trackLen += Math.hypot(b.x - a.x, b.y - a.y);
}
const sampleAt = i => SAMPLES[((i % NS) + NS) % NS];

// Nearest centreline sample to a point, searching a window around a hint so
// it stays O(1)-ish per kart per frame and never jumps across the infield.
function nearestSample(x, y, hint) {
  let best = hint, bd = Infinity;
  for (let k = -42; k <= 42; k++) {
    const i = ((hint + k) % NS + NS) % NS, s = SAMPLES[i];
    const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
    if (d < bd) { bd = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bd) };
}

// Scenery, placed once with the seeded RNG: palms, pines, rocks, beach
// umbrellas, lamps and the grandstand. Kept clear of the asphalt.
const scenery = [];
(function scatter() {
  const r = mulberry32(SEED ^ 0x9e3779b9);
  let tries = 0;
  while (scenery.length < 240 && tries++ < 6000) {
    const x = -1500 + r() * 3000, y = -1400 + r() * 3000;
    let clear = true;
    for (let i = 0; i < NS; i += 4) {
      const s = SAMPLES[i];
      if ((s.x - x) * (s.x - x) + (s.y - y) * (s.y - y) < (TRACK_HALF + 95) ** 2) { clear = false; break; }
    }
    if (!clear) continue;
    const kind = r();
    scenery.push({
      x, y, s: 0.75 + r() * 0.7, ph: r() * TAU,
      type: kind < 0.42 ? 'palm' : kind < 0.72 ? 'pine' : kind < 0.86 ? 'rock' : kind < 0.95 ? 'umbrella' : 'lamp',
      hue: r(),
    });
  }
})();

// Boost pads and item-box rows sit at fixed fractions of the lap.
const pads = [0.16, 0.38, 0.57, 0.79, 0.93].map(f => {
  const s = sampleAt(Math.floor(f * NS));
  return { x: s.x, y: s.y, ang: Math.atan2(s.ty, s.tx), idx: Math.floor(f * NS) };
});
const itemRows = [0.07, 0.30, 0.50, 0.68, 0.86].map(f => {
  const s = sampleAt(Math.floor(f * NS));
  return [-0.55, 0, 0.55].map(o => ({
    x: s.x + s.nx * o * TRACK_HALF, y: s.y + s.ny * o * TRACK_HALF,
    taken: 0, ph: o * 3 + f * 20,
  }));
}).flat();

// ---------------------------------------------------------------- racers
const RACERS = [
  { name: 'YOU',   color: '#ffb703', dark: '#b96a00', helmet: '#ef476f' },
  { name: 'Mira',  color: '#ef476f', dark: '#a4133c', helmet: '#ffd166' },
  { name: 'Kaito', color: '#219ebc', dark: '#12617a', helmet: '#ffffff' },
  { name: 'Zola',  color: '#06d6a0', dark: '#04805f', helmet: '#073b4c' },
  { name: 'Rex',   color: '#8338ec', dark: '#4c1d95', helmet: '#ffbe0b' },
  { name: 'Ivy',   color: '#3a86ff', dark: '#1d4ed8', helmet: '#ff006e' },
  { name: 'Bruno', color: '#fb5607', dark: '#9a3412', helmet: '#22223b' },
  { name: 'Pippa', color: '#ff8fab', dark: '#c9184a', helmet: '#06d6a0' },
];
const DIFFS = [
  { label: 'Cruise',     aiTop: 0.86, aiSkill: 0.80, rubber: 0.05 },
  { label: 'Grand Prix', aiTop: 0.95, aiSkill: 0.92, rubber: 0.035 },
  { label: 'Turbo Cup',  aiTop: 1.02, aiSkill: 1.00, rubber: 0.02 },
];
const LAPS = 3;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize); resize();

const G = {
  state: 'title',           // title | countdown | racing | paused | finished
  diff: 1, time: 0, raceTime: 0, countdown: 0, lastCount: 4,
  karts: [], oils: [], particles: [], skids: [],
  cam: { x: 0, y: 0, zoom: 1, shake: 0 },
  toastUntil: 0, finalOrder: [], playerFinishTime: null, attract: 0,
};
const player = () => G.karts[0];

function makeKart(i) {
  const def = RACERS[i];
  // Grid: two columns behind the start line (sample 0), player at the back
  // of the front half so there is a field to chase.
  const row = Math.floor(i / 2), col = i % 2;
  const idx = NS - 10 - row * 7;
  const s = sampleAt(idx);
  const off = (col === 0 ? -0.42 : 0.42) * TRACK_HALF;
  return {
    i, name: def.name, color: def.color, dark: def.dark, helmet: def.helmet,
    isPlayer: i === 0,
    x: s.x + s.nx * off, y: s.y + s.ny * off,
    ang: Math.atan2(s.ty, s.tx), vx: 0, vy: 0, speed: 0,
    sampleIdx: idx, progress: idx - NS, lap: 1, lapStart: 0,
    lapTimes: [], bestLap: null, finished: false, finishTime: null,
    item: null, boost: 0, shield: 0, spin: 0, drift: 0, driftDir: 0, drifting: false,
    offTrack: false, steerVis: 0, wheel: 0, aiOffset: (rng() - 0.5) * 0.9,
    aiPhase: rng() * TAU, aiTopMul: 0.96 + rng() * 0.07, pos: i + 1,
    padCd: 0, bumpCd: 0,
  };
}

function resetRace() {
  rng = mulberry32(SEED);
  G.karts = RACERS.map((_, i) => makeKart(i));
  // Player starts 5th on the grid: swap slot with index 4's position data.
  const a = G.karts[0], b = G.karts[4];
  [a.x, b.x] = [b.x, a.x]; [a.y, b.y] = [b.y, a.y];
  [a.sampleIdx, b.sampleIdx] = [b.sampleIdx, a.sampleIdx];
  [a.progress, b.progress] = [b.progress, a.progress];
  G.oils = []; G.particles = []; G.skids = [];
  itemRows.forEach(bx => bx.taken = 0);
  G.raceTime = 0; G.playerFinishTime = null; G.finalOrder = [];
  const p = player();
  G.cam.x = p.x; G.cam.y = p.y; G.cam.zoom = 1; G.cam.shake = 0;
  updatePositions();
}

function updatePositions() {
  const sorted = [...G.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1; if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((k, i) => k.pos = i + 1);
  return sorted;
}

// ---------------------------------------------------------------- input
const keys = { up: false, down: false, left: false, right: false, drift: false, item: false };
const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'drift', ShiftRight: 'drift', Space: 'item',
};
window.addEventListener('keydown', e => {
  if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.repeat) return;
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if (e.code === 'KeyR' && G.state !== 'title') startRace();
  if (e.code === 'Enter' && G.state === 'title') startRace();
  if (e.code === 'Enter' && G.state === 'finished') startRace();
});
window.addEventListener('keyup', e => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });

if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');
document.querySelectorAll('#touch button').forEach(btn => {
  const k = btn.dataset.k;
  const on = e => { e.preventDefault(); keys[k] = true; btn.classList.add('on'); };
  const off = e => { e.preventDefault(); keys[k] = false; btn.classList.remove('on'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
});

// ---------------------------------------------------------------- audio
// Everything is synthesised: engine hum, drift squeal, item chime, boost
// whoosh, countdown beeps and a little marimba loop over the title/race.
const AudioSys = {
  ctx: null, master: null, muted: false, engineOsc: null, engineGain: null, musicTimer: 0, note: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.engineOsc = this.ctx.createOscillator(); this.engineOsc.type = 'sawtooth';
    const filt = this.ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 620;
    this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineOsc.connect(filt); filt.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start();
  },
  tone(freq, dur, type = 'sine', vol = 0.25, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol = 0.2, freq = 900) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime, len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq;
    const g = this.ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t);
  },
  beep(final) { this.tone(final ? 880 : 440, final ? 0.5 : 0.18, 'square', 0.16); },
  item() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.14, 'triangle', 0.22, null, i * 0.07)); },
  boost() { this.noise(0.45, 0.28, 1400); this.tone(300, 0.45, 'sawtooth', 0.10, 980); },
  spin() { this.tone(700, 0.55, 'triangle', 0.22, 140); },
  bump() { this.noise(0.12, 0.3, 300); this.tone(110, 0.14, 'sine', 0.3, 60); },
  lap() { [523, 659, 784].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.22, null, i * 0.09)); },
  fanfare() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.26, null, i * 0.14)); },
  update(dt) {
    if (!this.ctx) return;
    const p = G.karts[0];
    const racing = (G.state === 'racing' || G.state === 'countdown') && p;
    const target = racing && !this.muted ? 0.035 + Math.abs(p.speed) / 620 * 0.05 : 0;
    this.engineGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    if (p) this.engineOsc.frequency.setTargetAtTime(70 + Math.abs(p.speed) * 0.42 + (p.boost > 0 ? 60 : 0), this.ctx.currentTime, 0.06);
    // Gentle sunset marimba: a pentatonic pattern, quiet under the engine.
    this.musicTimer -= dt;
    if (this.musicTimer <= 0 && !this.muted && G.state !== 'paused') {
      const scale = [262, 294, 330, 392, 440, 523, 587, 659];
      const seq = [0, 2, 4, 5, 4, 2, 1, 2, 0, 2, 4, 7, 5, 4, 2, 1];
      const f = scale[seq[this.note % seq.length]];
      this.tone(f, 0.34, 'triangle', G.state === 'title' ? 0.10 : 0.045);
      if (this.note % 8 === 0) this.tone(f / 2, 0.9, 'sine', 0.07);
      this.note++; this.musicTimer = 0.30;
    }
  },
};
function toggleMute() {
  AudioSys.muted = !AudioSys.muted;
  document.getElementById('btnMute').textContent = AudioSys.muted ? '🔇' : '🔊';
  if (AudioSys.master) AudioSys.master.gain.value = AudioSys.muted ? 0 : 0.5;
}

// ---------------------------------------------------------------- physics
const TOP_SPEED = 560;        // world units / second on asphalt
function kartInput(k, dt) {
  if (k.isPlayer) {
    return {
      throttle: keys.up ? 1 : 0, brake: keys.down ? 1 : 0,
      steer: (keys.right ? 1 : 0) - (keys.left ? 1 : 0),
      drift: keys.drift, item: keys.item,
    };
  }
  // AI: chase a point ahead on the centreline, offset by a personal line
  // that wanders slowly; lift off when the road bends hard ahead.
  const diff = DIFFS[G.diff];
  const look = Math.round(16 + Math.abs(k.speed) * 0.055);
  const wander = Math.sin(G.raceTime * 0.35 + k.aiPhase) * 0.35;
  const t = sampleAt(k.sampleIdx + look);
  const off = clamp(k.aiOffset + wander, -0.72, 0.72) * TRACK_HALF;
  const tx = t.x + t.nx * off, ty = t.y + t.ny * off;
  const want = Math.atan2(ty - k.y, tx - k.x);
  const err = angDiff(want, k.ang);
  const curveAhead = sampleAt(k.sampleIdx + 26).curve;
  let targetTop = TOP_SPEED * diff.aiTop * k.aiTopMul;
  // Mild rubber-banding keeps the pack honest without cheating visibly.
  const gap = (player() ? player().progress - k.progress : 0) / NS;
  targetTop *= 1 + clamp(gap, -1, 1) * diff.rubber;
  const cornerCap = TOP_SPEED * clamp(1.12 - curveAhead * 1.55, 0.42, 1) * (0.9 + diff.aiSkill * 0.14);
  const cap = Math.min(targetTop, cornerCap);
  return {
    throttle: k.speed < cap ? 1 : 0,
    brake: k.speed > cap + 90 ? 1 : 0,
    steer: clamp(err * 2.4, -1, 1),
    drift: Math.abs(err) > 0.85 && k.speed > 330,
    item: false, aiCap: cap,
  };
}

function stepKart(k, dt) {
  const inp = kartInput(k, dt);
  const near = nearestSample(k.x, k.y, k.sampleIdx);
  // Unwrapped progress: signed step in sample space, wrap-safe.
  let delta = near.idx - k.sampleIdx;
  if (delta > NS / 2) delta -= NS; if (delta < -NS / 2) delta += NS;
  k.progress += delta; k.sampleIdx = near.idx;
  k.offTrack = near.dist > TRACK_HALF;
  const newLap = clamp(Math.floor(k.progress / NS) + 1, 1, LAPS + 1);
  if (newLap > k.lap && G.state === 'racing') {
    const lapTime = G.raceTime - k.lapStart;
    if (k.lap >= 1 && lapTime > 5) {
      k.lapTimes.push(lapTime);
      if (!k.bestLap || lapTime < k.bestLap) k.bestLap = lapTime;
    }
    k.lapStart = G.raceTime; k.lap = newLap;
    if (k.isPlayer && newLap <= LAPS) {
      toast(newLap === LAPS ? '🔔 FINAL LAP!' : 'Lap ' + newLap + ' / ' + LAPS);
      AudioSys.lap();
    }
    if (newLap > LAPS && !k.finished) finishKart(k);
  }

  if (k.spin > 0) {
    k.spin -= dt; k.ang += dt * 11; k.speed *= Math.pow(0.12, dt);
  } else if (G.state === 'racing') {
    const boosting = k.boost > 0;
    if (boosting) k.boost -= dt;
    const surfaceTop = k.offTrack ? TOP_SPEED * 0.44 : TOP_SPEED;
    const top = surfaceTop * (boosting ? 1.38 : 1) * (k.isPlayer ? 1 : (inp.aiCap ? Math.max(inp.aiCap, 200) / TOP_SPEED : 1));
    const accel = boosting ? 640 : 430;
    if (inp.throttle) k.speed += accel * dt * clamp(1 - k.speed / (top * 1.15), 0.12, 1);
    else k.speed -= 130 * dt;
    if (inp.brake) k.speed -= (k.speed > 30 ? 620 : 260) * dt;
    k.speed = clamp(k.speed, -150, Math.max(top, k.speed - 500 * dt));
    if (!inp.throttle && !inp.brake) k.speed *= Math.pow(k.offTrack ? 0.35 : 0.72, dt);
    // Steering: sharper while drifting, scaled by speed so karts cannot
    // pirouette at a standstill.
    const spdF = clamp(Math.abs(k.speed) / 260, 0, 1) * (k.speed < 0 ? -1 : 1);
    const wantDrift = inp.drift && Math.abs(inp.steer) > 0.1 && k.speed > 240 && !k.offTrack;
    if (wantDrift && !k.drifting) { k.drifting = true; k.driftDir = Math.sign(inp.steer); k.drift = 0; }
    if (k.drifting) {
      if (!inp.drift || k.speed < 170 || k.offTrack) {
        // Release: a charged drift becomes a mini-turbo.
        if (k.drift > 0.55) {
          k.boost = Math.max(k.boost, k.drift > 1.25 ? 1.15 : 0.65);
          if (k.isPlayer) { AudioSys.boost(); toast(k.drift > 1.25 ? '🔥 SUPER DRIFT BOOST!' : '💨 Drift boost!'); }
          burst(k.x, k.y, 16, '#ffb703', 160);
        }
        k.drifting = false; k.drift = 0;
      } else {
        k.drift += dt;
        k.ang += k.driftDir * 2.55 * dt * spdF;
        k.speed *= Math.pow(0.86, dt);
        if (Math.random() < 0.85) spawnParticle(k, k.drift > 1.25 ? '#4cc9f0' : k.drift > 0.55 ? '#ffb703' : '#e8e8f0', 'smoke');
        if (k.isPlayer && Math.random() < 0.3) AudioSys.noise(0.06, 0.05, 2400);
      }
    }
    if (!k.drifting) k.ang += inp.steer * 2.35 * dt * spdF;
    else k.ang += (inp.steer - k.driftDir * 0.55) * 0.9 * dt * spdF;
    k.steerVis = lerp(k.steerVis, inp.steer, 1 - Math.pow(0.0001, dt));
  } else {
    k.speed *= Math.pow(0.2, dt);
  }

  // Velocity chases the nose: grip is high normally, loose while drifting,
  // which is what makes the kart slide sideways through a corner.
  const grip = k.drifting ? 3.2 : 9.5;
  const tvx = Math.cos(k.ang) * k.speed, tvy = Math.sin(k.ang) * k.speed;
  const blend = 1 - Math.exp(-grip * dt);
  k.vx += (tvx - k.vx) * blend; k.vy += (tvy - k.vy) * blend;
  k.x += k.vx * dt; k.y += k.vy * dt;
  k.wheel += k.speed * dt * 0.06;
  if (k.shield > 0) k.shield -= dt;
  if (k.padCd > 0) k.padCd -= dt;
  if (k.bumpCd > 0) k.bumpCd -= dt;

  // Skid marks while drifting or sliding hard.
  const slide = Math.abs(angDiff(Math.atan2(k.vy, k.vx), k.ang));
  if ((k.drifting || slide > 0.5) && Math.abs(k.speed) > 200 && !k.offTrack) {
    G.skids.push({ x: k.x, y: k.y, ang: Math.atan2(k.vy, k.vx), life: 5 });
    if (G.skids.length > 900) G.skids.splice(0, G.skids.length - 900);
  }
  if (k.offTrack && Math.abs(k.speed) > 160 && Math.random() < 0.6) spawnParticle(k, '#c9a86a', 'dust');
  if (k.boost > 0 && Math.random() < 0.9) spawnParticle(k, '#ff7a3d', 'flame');

  // Boost pads.
  if (G.state === 'racing' && k.padCd <= 0) {
    for (const pad of pads) {
      if ((pad.x - k.x) ** 2 + (pad.y - k.y) ** 2 < 62 ** 2) {
        k.boost = Math.max(k.boost, 1.0); k.padCd = 1.2;
        if (k.isPlayer) { AudioSys.boost(); toast('⚡ BOOST PAD!'); }
        burst(k.x, k.y, 12, '#4cc9f0', 140);
        break;
      }
    }
  }
  // Item boxes.
  if (G.state === 'racing' && !k.item) {
    for (const bx of itemRows) {
      if (bx.taken > 0) continue;
      if ((bx.x - k.x) ** 2 + (bx.y - k.y) ** 2 < 46 ** 2) {
        bx.taken = 6;
        k.item = ['boost', 'shield', 'oil'][Math.floor(rng() * 3)];
        if (k.isPlayer) { AudioSys.item(); toast('🎁 Got ' + itemLabel(k.item) + ' — Space to use'); }
        else if (rng() < 0.75) setTimeout(() => useItem(k), 900 + rng() * 2600);
        break;
      }
    }
  }
  if (k.isPlayer && inp.item && k.item) useItem(k);
  // Oil slicks.
  if (G.state === 'racing' && k.spin <= 0 && k.speed > 120) {
    for (const oil of G.oils) {
      if (oil.owner === k.i && oil.age < 1.2) continue;
      if ((oil.x - k.x) ** 2 + (oil.y - k.y) ** 2 < 40 ** 2) {
        if (k.shield > 0) { k.shield = 0; oil.dead = true; if (k.isPlayer) toast('🛡 Shield saved you!'); }
        else {
          k.spin = 1.15; oil.dead = true;
          if (k.isPlayer) { AudioSys.spin(); toast('🛢 OIL! You spun out!'); G.cam.shake = 9; }
          burst(k.x, k.y, 18, '#22223b', 170);
        }
        break;
      }
    }
  }
}
const itemLabel = it => it === 'boost' ? '⚡ Turbo' : it === 'shield' ? '🛡 Shield' : '🛢 Oil slick';
function useItem(k) {
  if (!k.item || G.state !== 'racing') return;
  const it = k.item; k.item = null;
  if (it === 'boost') { k.boost = Math.max(k.boost, 1.5); if (k.isPlayer) { AudioSys.boost(); toast('⚡ TURBO!'); } }
  if (it === 'shield') { k.shield = 7; if (k.isPlayer) { AudioSys.item(); toast('🛡 Shield up!'); } }
  if (it === 'oil') {
    G.oils.push({ x: k.x - Math.cos(k.ang) * 52, y: k.y - Math.sin(k.ang) * 52, owner: k.i, age: 0, dead: false, r: 30 + rng() * 8 });
    if (k.isPlayer) toast('🛢 Oil dropped!');
  }
}
function finishKart(k) {
  k.finished = true; k.finishTime = G.raceTime;
  if (k.isPlayer) {
    G.playerFinishTime = G.raceTime;
    AudioSys.fanfare();
    // Let the field settle into a final order, then show results.
    setTimeout(showResults, 1400);
    toast('🏁 FINISH!');
  }
}

// ---------------------------------------------------------------- particles
function spawnParticle(k, color, kind) {
  const back = kind === 'flame' ? 30 : 20;
  G.particles.push({
    x: k.x - Math.cos(k.ang) * back + (Math.random() - 0.5) * 18,
    y: k.y - Math.sin(k.ang) * back + (Math.random() - 0.5) * 18,
    vx: -k.vx * 0.22 + (Math.random() - 0.5) * 70,
    vy: -k.vy * 0.22 + (Math.random() - 0.5) * 70,
    life: kind === 'flame' ? 0.34 : 0.75, max: kind === 'flame' ? 0.34 : 0.75,
    r: kind === 'flame' ? 11 + Math.random() * 9 : 7 + Math.random() * 10,
    color, kind,
  });
  if (G.particles.length > 700) G.particles.splice(0, G.particles.length - 700);
}
function burst(x, y, n, color, spd) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, v = spd * (0.3 + Math.random() * 0.7);
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.55, max: 0.55, r: 4 + Math.random() * 6, color, kind: 'spark' });
  }
}

// ---------------------------------------------------------------- flow
const $ = id => document.getElementById(id);
let toastTimer = null;
function toast(msg) {
  const el = $('toast'); el.textContent = msg; el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.style.opacity = '0', 1900);
}
function showOnly(id) {
  ['title', 'results', 'paused'].forEach(x => $(x).classList.toggle('hidden', x !== id));
}
function startRace() {
  AudioSys.init();
  G.shotFreeze = false;
  resetRace();
  G.state = 'countdown'; G.countdown = 3.6; G.lastCount = 4;
  showOnly(null);
  toast('Get ready…');
}
function togglePause() {
  if (G.state === 'racing' || G.state === 'countdown') { G.prevState = G.state; G.state = 'paused'; showOnly('paused'); }
  else if (G.state === 'paused') { G.state = G.prevState || 'racing'; showOnly(null); }
}
function toMenu() { G.state = 'title'; resetRace(); showOnly('title'); }
function showResults() {
  if (G.state === 'finished') return;
  G.state = 'finished';
  const order = updatePositions();
  G.finalOrder = order.map(k => k.name);
  const me = player();
  const medal = ['🥇', '🥈', '🥉'][me.pos - 1] || '🏁';
  $('resTitle').textContent = medal + ' You finished ' + ordinal(me.pos) + '!';
  $('resSub').textContent = DIFFS[G.diff].label + ' · your time ' + fmtTime(me.finishTime) +
    (me.bestLap ? ' · best lap ' + fmtTime(me.bestLap) : '');
  $('resBody').innerHTML = order.map(k =>
    '<tr class="' + (k.isPlayer ? 'me' : '') + '"><td>' + k.pos + '</td>' +
    '<td><span class="sw" style="background:' + k.color + '"></span>' + k.name + '</td>' +
    '<td>' + (k.finished ? fmtTime(k.finishTime) : 'Lap ' + Math.min(k.lap, LAPS) + ' · ' + ordinal(k.pos)) + '</td>' +
    '<td>' + (k.bestLap ? 'best ' + fmtTime(k.bestLap) : '') + '</td></tr>').join('');
  showOnly('results');
  // Confetti over the podium.
  for (let i = 0; i < 90; i++) {
    const colors = ['#ffb703', '#ef476f', '#06d6a0', '#4cc9f0', '#ff8fab'];
    G.particles.push({
      x: me.x + (Math.random() - 0.5) * 700, y: me.y - 260 - Math.random() * 200,
      vx: (Math.random() - 0.5) * 90, vy: 60 + Math.random() * 130,
      life: 2.6, max: 2.6, r: 5 + Math.random() * 6,
      color: colors[i % colors.length], kind: 'confetti',
    });
  }
}
$('btnStart').addEventListener('click', startRace);
$('btnAgain').addEventListener('click', startRace);
$('btnMenu').addEventListener('click', toMenu);
$('btnMenu2').addEventListener('click', toMenu);
$('btnResume').addEventListener('click', togglePause);
$('btnPause').addEventListener('click', () => { AudioSys.init(); togglePause(); });
$('btnRestart').addEventListener('click', () => { if (G.state !== 'title') startRace(); });
$('btnRestart2').addEventListener('click', startRace);
$('btnMute').addEventListener('click', () => { AudioSys.init(); toggleMute(); });
document.querySelectorAll('#diffRow button').forEach(b => b.addEventListener('click', () => {
  G.diff = parseInt(b.dataset.diff, 10);
  document.querySelectorAll('#diffRow button').forEach(x => x.className = x === b ? 'sel' : 'ghost');
  AudioSys.init(); AudioSys.tone(660, 0.12, 'triangle', 0.18);
}));

// ---------------------------------------------------------------- update
function update(dt) {
  G.time += dt;
  AudioSys.update(dt);
  if (G.state === 'countdown') {
    G.countdown -= dt;
    const c = Math.ceil(G.countdown);
    if (c !== G.lastCount && c >= 0) {
      G.lastCount = c;
      if (c > 0) { toast(String(c)); AudioSys.beep(false); }
      else { toast('🏁 GO!'); AudioSys.beep(true); G.state = 'racing'; G.raceTime = 0; G.karts.forEach(k => k.lapStart = 0); }
    }
    G.karts.forEach(k => { k.steerVis = Math.sin(G.time * 3 + k.i) * 0.12; });
  }
  if (G.state === 'racing' && !G.shotFreeze) G.raceTime += dt;
  if ((G.state === 'racing' || G.state === 'finished') && !G.shotFreeze) {
    for (const k of G.karts) if (!k.finished || G.state === 'racing') stepKart(k, dt);
    // Kart-to-kart bumps: soft separation + a little speed exchange.
    for (let i = 0; i < G.karts.length; i++) for (let j = i + 1; j < G.karts.length; j++) {
      const a = G.karts[i], b = G.karts[j];
      const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
      if (d2 < 52 * 52 && d2 > 0.01) {
        const d = Math.sqrt(d2), push = (52 - d) / 2, ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
        const rel = (a.vx - b.vx) * ux + (a.vy - b.vy) * uy;
        if (rel > 60) {
          a.speed = Math.max(a.speed - rel * 0.22, -80);
          b.speed = Math.max(b.speed + rel * 0.16, -80);
          burst((a.x + b.x) / 2, (a.y + b.y) / 2, 7, '#ffd166', 120);
          if ((a.isPlayer || b.isPlayer) && player().bumpCd <= 0) {
            AudioSys.bump(); G.cam.shake = Math.max(G.cam.shake, 5); player().bumpCd = 0.4;
          }
        }
      }
    }
    updatePositions();
    for (const bx of itemRows) if (bx.taken > 0) bx.taken -= dt;
    for (const oil of G.oils) oil.age += dt;
    G.oils = G.oils.filter(o => !o.dead && o.age < 26);
  }
  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; if (p.kind === 'smoke' || p.kind === 'dust') p.r += dt * 22; }
  G.particles = G.particles.filter(p => p.life > 0);
  for (const s of G.skids) s.life -= dt;
  G.skids = G.skids.filter(s => s.life > 0);

  // Camera: follows the player with look-ahead, eases out at speed; on the
  // title screen it drifts slowly around the start straight (attract mode).
  const p = player();
  if (G.state === 'title') {
    G.attract += dt * 0.045;
    const s = sampleAt(Math.floor((0.97 + Math.sin(G.attract) * 0.035) * NS));
    G.cam.x = lerp(G.cam.x, s.x, 1 - Math.exp(-1.2 * dt));
    G.cam.y = lerp(G.cam.y, s.y, 1 - Math.exp(-1.2 * dt));
    G.cam.zoom = lerp(G.cam.zoom, Math.min(W, H) / 1050, 1 - Math.exp(-1.5 * dt));
  } else if (p) {
    const lookX = p.x + p.vx * 0.34, lookY = p.y + p.vy * 0.34;
    const f = 1 - Math.exp(-4.2 * dt);
    G.cam.x += (lookX - G.cam.x) * f; G.cam.y += (lookY - G.cam.y) * f;
    const base = Math.min(W, H) / 980;
    const zoomT = base * clamp(1.14 - Math.abs(p.speed) / 2400, 0.82, 1.14);
    G.cam.zoom = lerp(G.cam.zoom, zoomT, 1 - Math.exp(-2 * dt));
  }
  if (G.cam.shake > 0) G.cam.shake = Math.max(0, G.cam.shake - dt * 26);
}

// ---------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawWorld() {
  const z = G.cam.zoom;
  const shakeX = G.cam.shake ? (Math.random() - 0.5) * G.cam.shake : 0;
  const shakeY = G.cam.shake ? (Math.random() - 0.5) * G.cam.shake : 0;
  // Sunset meadow base with mown stripes + a warm vignette wash.
  const grad = ctx.createRadialGradient(W * 0.5, H * 0.42, 80, W * 0.5, H * 0.5, Math.max(W, H) * 0.85);
  grad.addColorStop(0, '#7fb069'); grad.addColorStop(0.55, '#5c9450'); grad.addColorStop(1, '#3d6b3a');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2 + shakeX, H / 2 + shakeY); ctx.scale(z, z); ctx.translate(-G.cam.x, -G.cam.y);
  const viewR = Math.hypot(W, H) / z / 2 + 260;
  // Mow stripes in world space.
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  const stripe = 190, x0 = Math.floor((G.cam.x - viewR) / stripe) * stripe;
  for (let x = x0; x < G.cam.x + viewR; x += stripe * 2) ctx.fillRect(x, G.cam.y - viewR, stripe, viewR * 2);
  // Golden sand apron under the whole circuit, then kerbs, then asphalt.
  const ribbon = (half, style) => {
    ctx.beginPath();
    for (let i = 0; i <= NS; i++) { const s = sampleAt(i); const x = s.x + s.nx * half, y = s.y + s.ny * half; i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
    for (let i = NS; i >= 0; i--) { const s = sampleAt(i); ctx.lineTo(s.x - s.nx * half, s.y - s.ny * half); }
    ctx.closePath(); ctx.fillStyle = style; ctx.fill();
  };
  ribbon(TRACK_HALF + 46, '#e9c46a');
  ribbon(TRACK_HALF + 20, '#d9a441');
  // Red/white kerb segments.
  for (let i = 0; i < NS; i += 3) {
    const a = sampleAt(i), b = sampleAt(i + 3);
    if (Math.hypot(a.x - G.cam.x, a.y - G.cam.y) > viewR) continue;
    ctx.fillStyle = (Math.floor(i / 3) % 2 === 0) ? '#e63946' : '#f1faee';
    for (const side of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(a.x + a.nx * TRACK_HALF * side, a.y + a.ny * TRACK_HALF * side);
      ctx.lineTo(b.x + b.nx * TRACK_HALF * side, b.y + b.ny * TRACK_HALF * side);
      ctx.lineTo(b.x + b.nx * (TRACK_HALF + 17) * side, b.y + b.ny * (TRACK_HALF + 17) * side);
      ctx.lineTo(a.x + a.nx * (TRACK_HALF + 17) * side, a.y + a.ny * (TRACK_HALF + 17) * side);
      ctx.closePath(); ctx.fill();
    }
  }
  ribbon(TRACK_HALF, '#3a3f4b');
  ribbon(TRACK_HALF - 26, '#434956');
  // Centre dashes.
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 6; ctx.setLineDash([34, 40]);
  ctx.beginPath();
  for (let i = 0; i <= NS; i++) { const s = sampleAt(i); i === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y); }
  ctx.stroke(); ctx.setLineDash([]);
  // Start/finish checker strip + grid slots.
  const s0 = sampleAt(0);
  ctx.save(); ctx.translate(s0.x, s0.y); ctx.rotate(Math.atan2(s0.ty, s0.tx));
  const cell = (TRACK_HALF * 2) / 10;
  for (let rI = 0; rI < 2; rI++) for (let cI = 0; cI < 10; cI++) {
    ctx.fillStyle = (rI + cI) % 2 ? '#14141c' : '#ffffff';
    ctx.fillRect(-cell + rI * cell, -TRACK_HALF + cI * cell, cell, cell);
  }
  ctx.restore();
  for (let i = 0; i < 8; i++) {
    const row = Math.floor(i / 2), col = i % 2, s = sampleAt(NS - 10 - row * 7);
    const off = (col === 0 ? -0.42 : 0.42) * TRACK_HALF;
    ctx.save(); ctx.translate(s.x + s.nx * off, s.y + s.ny * off); ctx.rotate(Math.atan2(s.ty, s.tx));
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 4; ctx.strokeRect(-34, -24, 68, 48);
    ctx.restore();
  }
  // Skid marks.
  ctx.fillStyle = 'rgba(12,12,18,0.4)';
  for (const s of G.skids) {
    if (Math.hypot(s.x - G.cam.x, s.y - G.cam.y) > viewR) continue;
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.ang);
    ctx.globalAlpha = clamp(s.life / 5, 0, 1) * 0.55; ctx.fillRect(-13, -3.5, 26, 7); ctx.restore();
  }
  ctx.globalAlpha = 1;
  // Boost pads: glowing chevrons.
  for (const pad of pads) {
    if (Math.hypot(pad.x - G.cam.x, pad.y - G.cam.y) > viewR) continue;
    const pulse = 0.65 + Math.sin(G.time * 6 + pad.idx) * 0.35;
    ctx.save(); ctx.translate(pad.x, pad.y); ctx.rotate(pad.ang);
    ctx.fillStyle = 'rgba(20,40,80,0.85)'; rr(-52, -56, 104, 112, 14); ctx.fill();
    ctx.strokeStyle = 'rgba(76,201,240,' + pulse + ')'; ctx.lineWidth = 4; rr(-52, -56, 104, 112, 14); ctx.stroke();
    ctx.fillStyle = 'rgba(76,201,240,' + pulse + ')';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 30 - 16, -34); ctx.lineTo(i * 30 + 18, 0); ctx.lineTo(i * 30 - 16, 34);
      ctx.lineTo(i * 30 - 4, 0); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // Oil slicks.
  for (const oil of G.oils) {
    ctx.save(); ctx.translate(oil.x, oil.y);
    const og = ctx.createRadialGradient(-8, -8, 4, 0, 0, oil.r);
    og.addColorStop(0, 'rgba(90,70,160,0.95)'); og.addColorStop(0.55, 'rgba(24,20,44,0.95)'); og.addColorStop(1, 'rgba(10,8,24,0.9)');
    ctx.fillStyle = og;
    ctx.beginPath(); ctx.ellipse(0, 0, oil.r, oil.r * 0.78, oil.x * 0.01, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath(); ctx.ellipse(-oil.r * 0.35, -oil.r * 0.3, oil.r * 0.3, oil.r * 0.13, -0.6, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // Item boxes: spinning golden cubes with a ?.
  for (const bx of itemRows) {
    if (bx.taken > 0 || Math.hypot(bx.x - G.cam.x, bx.y - G.cam.y) > viewR) continue;
    const bob = Math.sin(G.time * 3.2 + bx.ph) * 6;
    ctx.save(); ctx.translate(bx.x, bx.y + bob); ctx.rotate(Math.sin(G.time * 2.2 + bx.ph) * 0.35);
    ctx.shadowColor = 'rgba(255,183,3,0.9)'; ctx.shadowBlur = 22;
    const bg = ctx.createLinearGradient(-24, -24, 24, 24);
    bg.addColorStop(0, '#ffe29a'); bg.addColorStop(0.5, '#ffb703'); bg.addColorStop(1, '#fb8500');
    ctx.fillStyle = bg; rr(-24, -24, 48, 48, 10); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = '#fff3d6'; ctx.lineWidth = 3; rr(-24, -24, 48, 48, 10); ctx.stroke();
    ctx.fillStyle = '#7c2d12'; ctx.font = '900 34px system-ui,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', 0, 2);
    ctx.restore();
  }
  drawScenery(viewR);
  // Particles under karts (smoke/dust), sparks over.
  for (const p of G.particles) if (p.kind === 'smoke' || p.kind === 'dust') drawParticle(p);
  const sorted = [...G.karts].sort((a, b) => a.y - b.y);
  for (const k of sorted) drawKart(k);
  for (const p of G.particles) if (p.kind !== 'smoke' && p.kind !== 'dust') drawParticle(p);
  ctx.restore();
  // Warm sunset wash + drifting cloud shadows over everything.
  const wash = ctx.createLinearGradient(0, 0, 0, H);
  wash.addColorStop(0, 'rgba(255,140,66,0.13)'); wash.addColorStop(0.6, 'rgba(239,71,111,0.05)'); wash.addColorStop(1, 'rgba(43,16,85,0.20)');
  ctx.fillStyle = wash; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(30,16,60,0.10)';
  for (let i = 0; i < 3; i++) {
    const cx = ((G.time * (14 + i * 6) + i * 620) % (W + 700)) - 350;
    const cy = H * (0.18 + i * 0.3) + Math.sin(G.time * 0.2 + i) * 30;
    ctx.beginPath(); ctx.ellipse(cx, cy, 300, 74, 0.25, 0, TAU); ctx.fill();
  }
}
function drawParticle(p) {
  const a = clamp(p.life / p.max, 0, 1);
  ctx.globalAlpha = p.kind === 'smoke' ? a * 0.4 : p.kind === 'dust' ? a * 0.45 : a;
  ctx.fillStyle = p.color;
  ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (p.kind === 'flame' ? a : 1), 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
}
function drawScenery(viewR) {
  for (const s of scenery) {
    if (Math.hypot(s.x - G.cam.x, s.y - G.cam.y) > viewR) continue;
    ctx.save(); ctx.translate(s.x, s.y); ctx.scale(s.s, s.s);
    // Long golden-hour shadow.
    ctx.fillStyle = 'rgba(43,24,64,0.30)';
    ctx.beginPath(); ctx.ellipse(26, 12, 44, 13, 0.35, 0, TAU); ctx.fill();
    if (s.type === 'palm') {
      ctx.strokeStyle = '#8a5a33'; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 14); ctx.quadraticCurveTo(6, -8, 2, -26); ctx.stroke();
      const sway = Math.sin(G.time * 1.4 + s.ph) * 0.07;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * TAU + sway;
        ctx.strokeStyle = i % 2 ? '#2d9d5f' : '#37b24d'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(2, -26);
        ctx.quadraticCurveTo(2 + Math.cos(a) * 30, -26 + Math.sin(a) * 22 - 12, 2 + Math.cos(a) * 52, -26 + Math.sin(a) * 38 + 8);
        ctx.stroke();
      }
      ctx.fillStyle = '#6f4e2e';
      ctx.beginPath(); ctx.arc(-4, -22, 6, 0, TAU); ctx.arc(8, -20, 6, 0, TAU); ctx.fill();
    } else if (s.type === 'pine') {
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = ['#1e6b46', '#27875a', '#2f9e6e'][i];
        ctx.beginPath(); ctx.arc(0, -i * 17, 34 - i * 8, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,190,90,0.35)';
      ctx.beginPath(); ctx.arc(-10, -30, 13, 0, TAU); ctx.fill();
    } else if (s.type === 'rock') {
      ctx.fillStyle = '#8d8fa3';
      ctx.beginPath(); ctx.moveTo(-26, 14); ctx.lineTo(-14, -16); ctx.lineTo(10, -22); ctx.lineTo(28, 4); ctx.lineTo(18, 16); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#a9abc0';
      ctx.beginPath(); ctx.moveTo(-14, -16); ctx.lineTo(10, -22); ctx.lineTo(16, -2); ctx.lineTo(-6, 2); ctx.closePath(); ctx.fill();
    } else if (s.type === 'umbrella') {
      const cols = ['#ef476f', '#ffd166', '#06d6a0', '#4cc9f0'];
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = cols[(i + Math.floor(s.hue * 4)) % 4];
        ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.arc(0, 0, 36, (i / 6) * TAU, ((i + 1) / 6) * TAU); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, TAU); ctx.fill();
    } else { // lamp
      ctx.fillStyle = '#3a3f4b'; ctx.fillRect(-3, -6, 6, 22);
      const lg = ctx.createRadialGradient(0, -14, 2, 0, -14, 44);
      lg.addColorStop(0, 'rgba(255,224,150,0.95)'); lg.addColorStop(1, 'rgba(255,190,90,0)');
      ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(0, -14, 44, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffe9a8'; ctx.beginPath(); ctx.arc(0, -14, 8, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
  // Grandstand by the start line, full of bobbing fans.
  const s0 = sampleAt(6);
  const gx = s0.x + s0.nx * (TRACK_HALF + 150), gy = s0.y + s0.ny * (TRACK_HALF + 150);
  if (Math.hypot(gx - G.cam.x, gy - G.cam.y) < viewR + 300) {
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.atan2(s0.ty, s0.tx));
    ctx.fillStyle = 'rgba(43,24,64,0.3)'; ctx.fillRect(-150, 30, 330, 30);
    ctx.fillStyle = '#5a189a'; rr(-170, -64, 340, 118, 12); ctx.fill();
    ctx.fillStyle = '#7b2cbf'; rr(-170, -64, 340, 26, 12); ctx.fill();
    ctx.fillStyle = '#ffd166'; ctx.font = '900 21px system-ui,sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('🌅 SUNSET GRAND PRIX', 0, -45);
    const fanCols = ['#ffd166', '#ef476f', '#06d6a0', '#4cc9f0', '#ffffff', '#ff8fab'];
    for (let rI = 0; rI < 3; rI++) for (let i = 0; i < 22; i++) {
      const bob = Math.abs(Math.sin(G.time * 4 + i * 1.7 + rI)) * 5;
      ctx.fillStyle = fanCols[(i + rI * 2) % fanCols.length];
      ctx.beginPath(); ctx.arc(-155 + i * 14.5, -16 + rI * 24 - bob, 6.5, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
}

function drawKart(k) {
  ctx.save(); ctx.translate(k.x, k.y);
  // Shadow.
  ctx.fillStyle = 'rgba(30,16,50,0.38)';
  ctx.beginPath(); ctx.ellipse(7, 11, 38, 24, k.ang, 0, TAU); ctx.fill();
  ctx.rotate(k.ang);
  if (k.boost > 0) { // flame cone
    const fl = 46 + Math.random() * 30;
    const fg = ctx.createLinearGradient(-30, 0, -30 - fl, 0);
    fg.addColorStop(0, 'rgba(255,240,180,0.95)'); fg.addColorStop(0.4, 'rgba(255,140,40,0.85)'); fg.addColorStop(1, 'rgba(239,71,111,0)');
    ctx.fillStyle = fg;
    ctx.beginPath(); ctx.moveTo(-30, -11); ctx.lineTo(-30 - fl, 0); ctx.lineTo(-30, 11); ctx.closePath(); ctx.fill();
  }
  // Wheels (front pair steers).
  const wheel = (x, y, steer) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(steer);
    ctx.fillStyle = '#17171f'; rr(-11, -6.5, 22, 13, 5); ctx.fill();
    ctx.fillStyle = '#cfd4dc'; ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#17171f'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(Math.cos(k.wheel) * 4.4, Math.sin(k.wheel) * 4.4);
    ctx.lineTo(-Math.cos(k.wheel) * 4.4, -Math.sin(k.wheel) * 4.4); ctx.stroke();
    ctx.restore();
  };
  wheel(21, -21, k.steerVis * 0.45); wheel(21, 21, k.steerVis * 0.45);
  wheel(-21, -22, 0); wheel(-21, 22, 0);
  // Body: nose, side pods, seat, rear wing.
  const body = ctx.createLinearGradient(-34, 0, 38, 0);
  body.addColorStop(0, k.dark); body.addColorStop(0.55, k.color); body.addColorStop(1, k.color);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(40, 0); ctx.quadraticCurveTo(38, -15, 20, -17); ctx.lineTo(-6, -19);
  ctx.quadraticCurveTo(-30, -20, -32, -10); ctx.lineTo(-32, 10);
  ctx.quadraticCurveTo(-30, 20, -6, 19); ctx.lineTo(20, 17); ctx.quadraticCurveTo(38, 15, 40, 0);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = k.dark; rr(-38, -27, 12, 54, 5); ctx.fill();          // rear wing
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(-36, -27, 3.5, 54);
  ctx.fillStyle = '#23232e'; rr(-16, -13, 24, 26, 8); ctx.fill();      // seat
  ctx.fillStyle = 'rgba(255,255,255,0.92)';                            // nose stripe + number roundel
  ctx.beginPath(); ctx.moveTo(40, 0); ctx.quadraticCurveTo(34, -7, 20, -8); ctx.lineTo(20, 8); ctx.quadraticCurveTo(34, 7, 40, 0); ctx.fill();
  ctx.beginPath(); ctx.arc(12, 0, 9.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#23232e'; ctx.font = '900 13px system-ui,sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(k.i + 1), 12, 0.5);
  // Driver: suit shoulders, arms to the wheel, helmet with visor.
  ctx.fillStyle = k.dark; ctx.beginPath(); ctx.arc(-4, 0, 12.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = k.dark; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-2, -10); ctx.lineTo(9, -8); ctx.moveTo(-2, 10); ctx.lineTo(9, 8); ctx.stroke();
  ctx.strokeStyle = '#17171f'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(11, 0, 8, -1.25, 1.25); ctx.stroke();
  const helm = ctx.createRadialGradient(-8, -4, 2, -4, 0, 13);
  helm.addColorStop(0, '#ffffff'); helm.addColorStop(0.35, k.helmet); helm.addColorStop(1, k.helmet);
  ctx.fillStyle = helm; ctx.beginPath(); ctx.arc(-4, 0, 11.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#1b263b'; rr(1, -8.5, 9, 17, 4); ctx.fill();        // visor
  ctx.fillStyle = 'rgba(140,220,255,0.75)'; rr(3, -6, 4, 12, 2); ctx.fill();
  ctx.restore();
  if (k.shield > 0) {
    ctx.save(); ctx.translate(k.x, k.y);
    ctx.strokeStyle = 'rgba(76,201,240,' + (0.55 + Math.sin(G.time * 7) * 0.3) + ')';
    ctx.lineWidth = 4; ctx.fillStyle = 'rgba(76,201,240,0.13)';
    ctx.beginPath(); ctx.arc(0, 0, 52, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  // Name tag + position for rivals; a bouncing arrow for the player.
  ctx.save(); ctx.translate(k.x, k.y);
  if (k.isPlayer) {
    const bob = Math.sin(G.time * 5) * 5;
    ctx.fillStyle = '#ffd166'; ctx.strokeStyle = 'rgba(90,16,60,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -56 + bob); ctx.lineTo(-11, -74 + bob); ctx.lineTo(11, -74 + bob); ctx.closePath();
    ctx.fill(); ctx.stroke();
  } else {
    ctx.font = '700 15px system-ui,sans-serif'; ctx.textAlign = 'center';
    const label = k.pos + ' · ' + k.name, w = ctx.measureText(label).width + 16;
    ctx.fillStyle = 'rgba(16,8,40,0.62)'; rr(-w / 2, -62, w, 22, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(label, 0, -50.5);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- HUD
function drawHUD() {
  if (G.state === 'title') return;
  const p = player(); if (!p) return;
  const pad = 16;
  ctx.textBaseline = 'alphabetic';
  const panel = (x, y, w, h) => {
    ctx.fillStyle = 'rgba(16,8,40,0.58)'; rr(x, y, w, h, 14); ctx.fill();
    ctx.strokeStyle = 'rgba(255,209,102,0.4)'; ctx.lineWidth = 1.5; rr(x, y, w, h, 14); ctx.stroke();
  };
  // Position + lap, top-left.
  panel(pad, pad, 196, 104);
  ctx.fillStyle = '#ffd166'; ctx.font = '900 46px system-ui,sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(ordinal(p.pos), pad + 16, pad + 52);
  ctx.fillStyle = '#fff'; ctx.font = '800 19px system-ui,sans-serif';
  ctx.fillText('LAP ' + Math.min(p.lap, LAPS) + ' / ' + LAPS, pad + 16, pad + 82);
  ctx.fillStyle = '#d9c7ff'; ctx.font = '600 14px system-ui,sans-serif';
  ctx.fillText('of ' + G.karts.length + ' karts', pad + 108, pad + 50);
  // Times, top-centre.
  const tw = 300, tx = W / 2 - tw / 2;
  if (W > 720) {
    panel(tx, pad, tw, 76);
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = '900 30px ui-monospace,monospace';
    ctx.fillText(fmtTime(G.raceTime), W / 2, pad + 38);
    ctx.font = '600 14.5px system-ui,sans-serif'; ctx.fillStyle = '#d9c7ff';
    const curLap = G.state === 'racing' ? G.raceTime - p.lapStart : 0;
    ctx.fillText('lap ' + fmtTime(curLap) + '   ·   best ' + fmtTime(p.bestLap), W / 2, pad + 62);
  }
  // Live standings, left under position (wide screens).
  if (W > 860 && G.state !== 'finished') {
    const order = [...G.karts].sort((a, b) => a.pos - b.pos);
    panel(pad, pad + 116, 196, 26 + order.length * 23);
    ctx.font = '700 15px system-ui,sans-serif'; ctx.textAlign = 'left';
    order.forEach((k, i) => {
      const y = pad + 142 + i * 23;
      ctx.fillStyle = k.color; rr(pad + 14, y - 11, 13, 13, 4); ctx.fill();
      ctx.fillStyle = k.isPlayer ? '#ffd166' : '#fff';
      ctx.fillText(k.pos + '  ' + k.name, pad + 36, y);
      if (k.finished) { ctx.textAlign = 'right'; ctx.fillText('🏁', pad + 182, y); ctx.textAlign = 'left'; }
    });
  }
  // Speedometer + item slot, bottom-right.
  const sx = W - pad - 196, sy = H - pad - 118;
  panel(sx, sy, 196, 118);
  const kmh = Math.round(Math.abs(p.speed) * 0.34);
  ctx.textAlign = 'right'; ctx.fillStyle = p.boost > 0 ? '#4cc9f0' : '#fff';
  ctx.font = '900 48px system-ui,sans-serif';
  ctx.fillText(String(kmh), sx + 132, sy + 58);
  ctx.font = '700 15px system-ui,sans-serif'; ctx.fillStyle = '#d9c7ff';
  ctx.fillText('km/h', sx + 182, sy + 58);
  // Speed bar.
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; rr(sx + 16, sy + 70, 164, 10, 5); ctx.fill();
  const frac = clamp(Math.abs(p.speed) / (TOP_SPEED * 1.38), 0, 1);
  const barGrad = ctx.createLinearGradient(sx, 0, sx + 196, 0);
  barGrad.addColorStop(0, '#06d6a0'); barGrad.addColorStop(0.65, '#ffb703'); barGrad.addColorStop(1, '#ef476f');
  ctx.fillStyle = barGrad; if (frac > 0.01) { rr(sx + 16, sy + 70, 164 * frac, 10, 5); ctx.fill(); }
  ctx.textAlign = 'left'; ctx.font = '700 15px system-ui,sans-serif';
  ctx.fillStyle = p.item ? '#ffd166' : 'rgba(217,199,255,0.75)';
  ctx.fillText(p.item ? itemLabel(p.item) + '  [Space]' : (p.shield > 0 ? '🛡 shield ' + p.shield.toFixed(0) + 's' : 'item: —'), sx + 16, sy + 104);
  if (p.drifting) {
    ctx.fillStyle = p.drift > 1.25 ? '#4cc9f0' : p.drift > 0.55 ? '#ffb703' : '#e8e8f0';
    ctx.font = '900 17px system-ui,sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(p.drift > 0.55 ? 'DRIFT CHARGED — RELEASE!' : 'DRIFTING…', W / 2, H - 34);
  }
  if (p.offTrack && G.state === 'racing' && Math.abs(p.speed) > 60) {
    ctx.fillStyle = '#ffb703'; ctx.font = '900 17px system-ui,sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('🌿 OFF TRACK!', W / 2, 118);
  }
  drawMinimap();
  if (G.state === 'countdown') {
    const c = Math.ceil(G.countdown);
    ctx.textAlign = 'center';
    ctx.font = '900 ' + Math.min(150, W * 0.2) + 'px system-ui,sans-serif';
    ctx.fillStyle = 'rgba(255,209,102,0.96)';
    ctx.shadowColor = 'rgba(90,16,60,0.9)'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 7;
    ctx.fillText(c > 0 ? String(c) : 'GO!', W / 2, H * 0.44);
    ctx.shadowOffsetY = 0;
    // Start lights.
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = c <= 3 - i ? '#e63946' : 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.arc(W / 2 + (i - 1) * 64, H * 0.44 + 58, 24, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 3; ctx.stroke();
    }
  }
  if (G.state === 'racing' && p.lap === LAPS && p.progress % NS > NS * 0.82 && !p.finished) {
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffd166';
    ctx.font = '900 22px system-ui,sans-serif';
    ctx.fillText('🏁 Almost there — bring it home!', W / 2, 92);
  }
}
function drawMinimap() {
  const size = Math.min(196, W * 0.3), pad = 16;
  const x0 = W - pad - size, y0 = pad + 52;
  ctx.fillStyle = 'rgba(16,8,40,0.58)'; rr(x0 - 8, y0 - 8, size + 16, size + 16, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.4)'; ctx.lineWidth = 1.5; rr(x0 - 8, y0 - 8, size + 16, size + 16, 14); ctx.stroke();
  // World bounds of the circuit.
  const bx = [-1250, 1250], by = [-1250, 1350];
  const mx = x => x0 + ((x - bx[0]) / (bx[1] - bx[0])) * size;
  const my = y => y0 + ((y - by[0]) / (by[1] - by[0])) * size;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 7; ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i <= NS; i += 3) { const s = sampleAt(i); i === 0 ? ctx.moveTo(mx(s.x), my(s.y)) : ctx.lineTo(mx(s.x), my(s.y)); }
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = '#3a3f4b'; ctx.lineWidth = 4; ctx.stroke();
  const s0 = sampleAt(0);
  ctx.fillStyle = '#fff'; ctx.fillRect(mx(s0.x) - 5, my(s0.y) - 2, 10, 4);
  for (const k of G.karts) {
    ctx.fillStyle = k.color;
    ctx.beginPath(); ctx.arc(mx(k.x), my(k.y), k.isPlayer ? 7 : 5, 0, TAU); ctx.fill();
    ctx.strokeStyle = k.isPlayer ? '#fff' : 'rgba(0,0,0,0.55)'; ctx.lineWidth = 2; ctx.stroke();
  }
}

// ---------------------------------------------------------------- main loop
function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawWorld();
  drawHUD();
}
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  if (G.state !== 'paused') {
    // Fixed-ish substeps keep kart physics stable at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / (1 / 90)));
    for (let i = 0; i < steps; i++) update(dt / steps);
  }
  draw();
}

// Deterministic screenshot poses (?shot=title|race|drift|results&seed=N).
// They arrange a real race state, then let it run, so screenshots show the
// actual game rather than a mock-up.
function setupShot(name) {
  resetRace();
  if (name === 'title') { G.state = 'title'; showOnly('title'); return; }
  showOnly(null);
  G.state = 'racing'; G.raceTime = 47.3;
  G.shotFreeze = true; // hold the arranged pose; scenery/particles still animate
  // Spread the field around the second corner, player mid-pack and moving.
  const place = (k, frac, off, speed) => {
    const idx = Math.floor(frac * NS), s = sampleAt(idx);
    k.x = s.x + s.nx * off * TRACK_HALF; k.y = s.y + s.ny * off * TRACK_HALF;
    k.ang = Math.atan2(s.ty, s.tx); k.speed = speed;
    k.vx = Math.cos(k.ang) * speed; k.vy = Math.sin(k.ang) * speed;
    k.sampleIdx = idx; k.progress = NS + idx; k.lap = 2; k.lapStart = 8.1;
    k.bestLap = 39.2;
  };
  G.karts.forEach((k, i) => place(k, 0.238 - i * 0.018, [0.1, -0.45, 0.5, -0.15, 0.35, -0.55, 0.05, -0.3][i], 470 - i * 16));
  const p = player();
  place(p, 0.183, 0.12, 505); p.item = 'boost';
  G.cam.x = p.x; G.cam.y = p.y;
  if (name === 'drift') {
    place(p, 0.335, -0.2, 520);
    p.drifting = true; p.drift = 1.45; p.driftDir = 1; p.ang += 0.5; p.item = 'shield'; p.shield = 5;
    G.karts[1] && place(G.karts[1], 0.352, 0.4, 455);
    G.karts[2] && place(G.karts[2], 0.318, -0.5, 440);
    for (let i = 0; i < 46; i++) spawnParticle(p, i % 2 ? '#4cc9f0' : '#ffb703', 'smoke');
    G.oils.push({ x: p.x + 150, y: p.y - 90, owner: 3, age: 3, dead: false, r: 34 });
    G.cam.x = p.x; G.cam.y = p.y;
  }
  if (name === 'results') {
    G.karts.forEach((k, i) => {
      place(k, 0.012 - i * 0.006, (i % 2 ? 0.4 : -0.4), 0);
      k.finished = true; k.finishTime = 118.4 + i * 2.7; k.bestLap = 38.6 + i * 0.8; k.lap = LAPS;
    });
    // Player takes the win in the results pose.
    const order = [0, 2, 1, 4, 3, 6, 5, 7];
    order.forEach((ki, pos) => { G.karts[ki].finishTime = 118.4 + pos * 2.7; });
    p.x = sampleAt(4).x; p.y = sampleAt(4).y; G.cam.x = p.x; G.cam.y = p.y;
    G.raceTime = 118.4; G.state = 'racing';
    showResults();
  }
  updatePositions();
}

resetRace();
if (SHOT) setupShot(SHOT); else { G.state = 'title'; showOnly('title'); }
requestAnimationFrame(frame);

// Test hook for headless verification (also handy in devtools).
window.__game = {
  G, keys, startRace, showResults, resetRace,
  get state() { return G.state; },
  get player() { return player(); },
  standings: () => updatePositions().map(k => ({ name: k.name, pos: k.pos, lap: k.lap, progress: k.progress, finished: k.finished })),
  // Drive the player with the real AI line (used by automated tests).
  autopilot(on) { G.autopilot = !!on; },
  warpToFinish() {
    const p = player(), idx = NS - 30, s = sampleAt(idx);
    p.x = s.x; p.y = s.y; p.ang = Math.atan2(s.ty, s.tx);
    p.speed = 520; p.vx = Math.cos(p.ang) * 520; p.vy = Math.sin(p.ang) * 520;
    p.sampleIdx = idx; p.progress = NS * LAPS - 30; p.lap = LAPS; p.lapStart = G.raceTime - 35;
  },
};
// Autopilot: when enabled the player kart follows the AI steering, so a
// headless test can prove a full race is completable end to end.
const _kartInput = kartInput;
kartInput = function (k, dt) {
  if (k.isPlayer && G.autopilot) {
    const was = k.isPlayer; k.isPlayer = false;
    const inp = _kartInput(k, dt); k.isPlayer = was;
    return { ...inp, throttle: 1, brake: inp.brake };
  }
  return _kartInput(k, dt);
};
console.log('Sunset Grand Prix ready — track ' + Math.round(trackLen) + ' units, ' + NS + ' samples, seed ' + SEED);
