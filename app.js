'use strict';
/* Push-up Coach v1
   Raw facts are stored completely. Estimates and prescriptions are derived
   from those facts, so a future algorithm can replay the same history. */
const STORAGE_KEY = 'pushupCoach.v1';
const ALGORITHM_VERSION = 2;
/* Every exercise is one entry here. Records, baselines, history and backup
   are all keyed by exercise id, so adding an exercise later needs no
   data migration: old records without an exercise field mean pushup. */
const EXERCISE_DEFS = [
  { id: 'pushup', name: '掌上壓', status: 'ready', defaultBaseline: 5 },
  { id: 'pullup', name: '引體上升', status: 'wip', defaultBaseline: 3 },
];
const exerciseName = id => (EXERCISE_DEFS.find(e => e.id === id) || {}).name || id;
const ofExercise = (list, id) => list.filter(x => (x.exercise || 'pushup') === id);
const TEMPO = { down: 2, up: 2 };
/* Expected rep drop by set index under the program's own rest scheme.
   Later sets are prescribed fewer reps on purpose, so their feedback must
   be read against that lower target, not against fresh capacity directly. */
const FATIGUE_DROP = [0, 1, 2, 3];

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

function estimateCapacity(sessions) {
  let estimate = null;
  for (const session of sessions) {
    const set = session.sets[0];
    if (!set) continue;
    let implied, weight;
    if (set.feedback === 'easy') { implied = set.done + 3; weight = 0.3; }
    else if (set.feedback === 'right') { implied = set.done + 1.5; weight = 0.35; }
    else if (set.done < set.target) { implied = set.done; weight = 0.85; }
    else { implied = set.done; weight = 0.6; }
    if (estimate === null) estimate = implied;
    else estimate += clamp(weight * (implied - estimate), -2, 2);
  }
  return estimate;
}

/* Baseline is replayed from raw history: easy first set steps up,
   two consecutive just-right first sets at baseline step up (progressive
   overload must be tested, not waited for), hard steps down.
   Light days (target below baseline) never raise it. */
function deriveBaseline(allSessions, allOverrides = [], exercise = 'pushup') {
  const sessions = ofExercise(allSessions, exercise);
  const overrides = ofExercise(allOverrides, exercise);
  const events = [
    ...sessions.map(session => ({ at: session.startedAt, session })),
    ...overrides.map(o => ({ at: o.at, override: o })),
  ].sort((a, b) => a.at - b.at);
  if (!events.length) return 5;
  let baseline = 5, streak = 0, started = false;
  for (const ev of events) {
    if (ev.override) { baseline = clamp(ev.override.baseline, 1, 40); streak = 0; started = true; continue; }
    const f = ev.session.sets[0];
    if (!f) continue;
    if (!started) { baseline = f.target; started = true; }
    if (f.done < f.target) { baseline = clamp(Math.min(baseline, f.done - 1), 1, 40); streak = 0; }
    else if (f.feedback === 'hard') { baseline = clamp(baseline - 1, 1, 40); streak = 0; }
    else if (f.target < baseline) { streak = 0; }
    else if (f.feedback === 'easy') { baseline = clamp(baseline + 1, 1, 40); streak = 0; }
    else { streak++; if (streak >= 2) { baseline = clamp(baseline + 1, 1, 40); streak = 0; } }
  }
  return baseline;
}

function baselineHistory(allSessions, allOverrides = [], exercise = 'pushup') {
  const sessions = ofExercise(allSessions, exercise);
  const overrides = ofExercise(allOverrides, exercise);
  const events = [
    ...sessions.map(session => ({ at: session.startedAt, session })),
    ...overrides.map(o => ({ at: o.at, override: o })),
  ].sort((a, b) => a.at - b.at);
  let baseline = null, streak = 0; const points = [];
  for (const ev of events) {
    if (ev.override) { baseline = clamp(ev.override.baseline, 1, 40); streak = 0; continue; }
    const f = ev.session.sets[0]; if (!f) continue;
    if (baseline === null) { baseline = f.target; points.push({ at: ev.session.startedAt, baseline }); }
    if (f.done < f.target) { baseline = clamp(Math.min(baseline, f.done - 1), 1, 40); streak = 0; }
    else if (f.feedback === 'hard') { baseline = clamp(baseline - 1, 1, 40); streak = 0; }
    else if (f.target < baseline) streak = 0;
    else if (f.feedback === 'easy') { baseline = clamp(baseline + 1, 1, 40); streak = 0; }
    else { streak++; if (streak >= 2) { baseline = clamp(baseline + 1, 1, 40); streak = 0; } }
    points.push({ at: ev.session.startedAt, baseline });
  }
  return points;
}
function prescription(allSessions, now = Date.now(), allOverrides = [], exercise = 'pushup') {
  const sessions = ofExercise(allSessions, exercise);
  const overrides = ofExercise(allOverrides, exercise);
  if (!sessions.length) {
    const baseline = deriveBaseline(allSessions, allOverrides, exercise);
    return { target: baseline, baseline, capacity: null,
      reason: `基準 ${baseline} 下` };
  }
  const capacity = estimateCapacity(sessions);
  const baseline = deriveBaseline(allSessions, allOverrides, exercise);
  const last = sessions[sessions.length - 1];
  const hours = Math.max(0, (now - last.endedAt) / 3600000);
  let factor, restText;
  if (hours < 36) { factor = 0.7; restText = '輕量日'; }
  else if (hours < 48) { factor = 0.9; restText = '休息一日幾'; }
  else if (hours <= 96) { factor = 1; restText = '休息兩至四日'; }
  else if (hours <= 168) { factor = 0.95; restText = '隔咗幾日'; }
  else if (hours <= 336) { factor = 0.85; restText = '隔咗一至兩星期'; }
  else { factor = 0.75; restText = '隔咗兩星期以上'; }
  const target = clamp(Math.round(baseline * factor), 1, 40);
  return { target, baseline, capacity,
    reason: `基準 ${baseline} 下 · ${restText}` };
}

function nextSetAdjustment(target, done, feedback) {
  if (feedback === 'easy') return { next: target + 2, rest: 75,
    reason: '太輕鬆 · +2 下' };
  if (feedback === 'right') return { next: Math.max(1, target - 1), rest: 90,
    reason: '啱啱好 · −1 下' };
  if (done < target) return { next: Math.max(1, done - 1), rest: 150,
    reason: `完成 ${done} 下` };
  return { next: Math.max(1, Math.ceil(target * 0.75)), rest: 120,
    reason: '太辛苦 · 減量' };
}

function checksum(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
}
function encodeBackup(sessions, overrides = []) {
  const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), sessions, overrides });
  const bytes = new TextEncoder().encode(payload);
  let bin = ''; bytes.forEach(b => bin += String.fromCharCode(b));
  const code = btoa(bin);
  const lines = EXERCISE_DEFS
    .map(e => ({ e, n: ofExercise(sessions, e.id).length,
      baseline: deriveBaseline(sessions, overrides, e.id) }))
    .filter(x => x.n > 0 || ofExercise(overrides, x.e.id).length > 0)
    .map(x => `${x.e.name}：${x.n} 次，基準 ${x.baseline} 下`);
  return ['健身教練備份', `日期：${new Date().toISOString().slice(0, 10)}`,
    `訓練紀錄：共 ${sessions.length} 次`, ...(lines.length ? lines : ['未有紀錄']),
    '--- 以下唔好修改 ---', `PUSHUP1.${code}`, `校驗碼：${checksum(code)}`, '--- 備份完 ---'].join('\n');
}
function decodeBackup(text) {
  const m = String(text).match(/PUSHUP1\.([A-Za-z0-9+/=]+)/);
  if (!m) throw new Error('搵唔到備份數據，請貼上完整備份文字。');
  const c = String(text).match(/校驗碼：([0-9A-Fa-f]{8})/);
  if (c && c[1].toUpperCase() !== checksum(m[1])) throw new Error('校驗碼唔啱，段文字可能貼漏或者改過。');
  const bin = atob(m[1]);
  const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || !Array.isArray(data.sessions)) throw new Error('備份格式唔啱。');
  return { sessions: data.sessions, overrides: Array.isArray(data.overrides) ? data.overrides : [] };
}
function mergeOverrides(existing, incoming) {
  const byId = new Map(existing.map(o => [o.id, o]));
  let added = 0;
  for (const o of incoming) if (o && o.id && !byId.has(o.id)) { byId.set(o.id, o); added++; }
  return { overrides: [...byId.values()].sort((a, b) => a.at - b.at), added };
}
function mergeSessions(existing, incoming) {
  const byId = new Map(existing.map(s => [s.id, s]));
  let added = 0;
  for (const s of incoming) if (s && s.id && !byId.has(s.id)) { byId.set(s.id, s); added++; }
  return { sessions: [...byId.values()].sort((a, b) => a.startedAt - b.startedAt), added };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { EXERCISE_DEFS, ofExercise, estimateCapacity, deriveBaseline, baselineHistory, prescription, nextSetAdjustment, encodeBackup, decodeBackup, mergeSessions, mergeOverrides };
}

/* ---------- Browser app ---------- */
if (typeof document !== 'undefined') {
const app = document.getElementById('app');
let view = 'home';
let exercise = 'pushup';
let store = loadStore();
let session = null;      // current session being performed
let phase = 'cards';     // cards | home | set | feedback | rest | done
let setIndex = 0, plannedSets = 3, target = 5, nextTarget = 5, restSec = 90, reason = '';
let timer = null, startAt = 0, lastSeg = -99, audio = null, lastUndoable = null;

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) { const d = JSON.parse(raw); if (Array.isArray(d.sessions)) { d.overrides = Array.isArray(d.overrides) ? d.overrides : [];
      d.sessions.forEach(x => x.exercise = x.exercise || 'pushup');
      d.overrides.forEach(x => x.exercise = x.exercise || 'pushup');
      return d; } }
  } catch (e) { /* storage unavailable: run without persistence */ }
  return { version: 1, sessions: [], overrides: [] };
}
function saveStore() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) {}
}
/* Sound identity: wood, bamboo, ceramic, stone, water, breath.
   Physically modelled in code (resonant partials, plucked string,
   filtered noise), so no audio files and it works offline.
   Slight random detune each time, like a real strike. */
function ac() {
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === 'suspended') audio.resume();
  return audio;
}
function sEnv(g, t, peak, d) {
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
}
function partial(freq, t0, d, peak) {
  const c = ac(), o = c.createOscillator(), g = c.createGain();
  o.frequency.value = freq * (1 + (Math.random() - 0.5) * 0.03);
  sEnv(g, c.currentTime + t0, peak, d);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + t0); o.stop(c.currentTime + t0 + d + 0.05);
}
function sNoise(t0, d, freq, q, peak, type) {
  const c = ac(), len = Math.floor(c.sampleRate * d);
  const buf = c.createBuffer(1, len, c.sampleRate), ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = type || 'bandpass';
  f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); sEnv(g, c.currentTime + t0, peak, d);
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + t0);
}
function pluck(freq, t0) {
  const c = ac(), sr = c.sampleRate, N = Math.round(sr / freq);
  const len = Math.floor(sr * 1.4), buf = c.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  for (let i = 0; i < N; i++) ch[i] = Math.random() * 2 - 1;
  for (let i = N; i < len; i++) ch[i] = 0.996 * 0.5 * (ch[i - N] + ch[i - N + 1]);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3200;
  const g = c.createGain(); g.gain.value = 0.5;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + t0);
}
function sound(name, rep = 0, isLast = false) {
  try {
    if (name === 'wood') { partial(840, 0, 0.16, 0.3); partial(1320, 0, 0.09, 0.1); sNoise(0, 0.03, 2400, 1, 0.06); }
    else if (name === 'repDown' || name === 'repUp') {
      // Rhythm-game feel: each rep climbs a pentatonic ladder, so the
      // set itself becomes a little melody that resolves on the last rep.
      const scale = [262, 294, 330, 392, 440, 523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760];
      const base = scale[Math.min(rep, scale.length - 2)];
      // Marimba: wooden bar strike, fundamental plus bright 4x partial
      // and a short mallet noise. Down = main note, up = a fifth higher.
      const note = name === 'repDown' ? base : base * 1.5;
      partial(note, 0, 0.55, 0.34);
      partial(note * 4, 0, 0.18, 0.11);
      sNoise(0, 0.03, 2400, 1, 0.07);
      if (name === 'repUp' && isLast) {
        partial(base * 2, 0.13, 0.8, 0.3);
        partial(base * 8, 0.13, 0.25, 0.09);
        sNoise(0.13, 0.03, 2800, 1, 0.06);
      }
    }
    else if (name === 'easy') [523, 659, 784].forEach((f, i) => pluck(f, i * 0.11));
    else if (name === 'right') [1, 2.76, 5.4].forEach((m, i) => partial(220 * m, 0, 2.6, 0.2 / (i + 1)));
    else if (name === 'hard') {
      const c = ac(), o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(620, c.currentTime);
      o.frequency.exponentialRampToValueAtTime(1180, c.currentTime + 0.14);
      sEnv(g, c.currentTime, 0.2, 0.5);
      o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.6);
    }
    else if (name === 'bamboo') [0, 0.22].forEach(t => { partial(1180, t, 0.22, 0.22); partial(1970, t, 0.12, 0.07); sNoise(t, 0.04, 3000, 1, 0.04); });
    else if (name === 'ceramic') [1568, 2093, 2637].forEach((f, i) => partial(f, i * 0.07, 1.4, 0.11));
    else if (name === 'stone') { [1, 2.4, 3.9].forEach((m, i) => partial(330 * m, 0, 3, 0.18 / (i + 1))); pluck(660, 0.25); }
  } catch (e) {}
}
function charSVG() {
  return `<svg viewBox="0 0 320 170" aria-label="做緊掌上壓嘅公仔">
  <circle cx="272" cy="42" r="26" fill="var(--accent2)" opacity="0.35"/>
  <circle cx="272" cy="42" r="17" fill="var(--accent2)" opacity="0.55"/>
  <ellipse id="shadow" cx="168" cy="146" rx="105" ry="7" fill="var(--text)" opacity="0.12"/>
  <line x1="20" y1="142" x2="300" y2="142" stroke="var(--border)" stroke-width="4" stroke-linecap="round"/>
  <line id="leg" x1="188" y1="92" x2="268" y2="136" stroke="var(--text)" stroke-width="15" stroke-linecap="round"/>
  <line id="body" x1="112" y1="72" x2="196" y2="94" stroke="var(--accent)" stroke-width="24" stroke-linecap="round"/>
  <line id="arm1" x1="112" y1="72" x2="88" y2="104" stroke="var(--text)" stroke-width="13" stroke-linecap="round"/>
  <line id="arm2" x1="88" y1="104" x2="102" y2="140" stroke="var(--text)" stroke-width="13" stroke-linecap="round"/>
  <circle id="head" cx="80" cy="56" r="24" fill="var(--surface)" stroke="var(--text)" stroke-width="5"/>
  <path id="hair" d="M58 48 Q80 24 104 46" fill="none" stroke="var(--text)" stroke-width="7" stroke-linecap="round"/>
  <circle id="eye" cx="72" cy="56" r="3.5" fill="var(--text)"/>
  <path id="mouth" d="M64 68 Q72 73 80 68" fill="none" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/>
  <circle cx="102" cy="140" r="7" fill="var(--text)"/>
  <path d="M258 136 L282 142" stroke="var(--text)" stroke-width="10" stroke-linecap="round"/></svg>`;
}
function setChar(d) {
  const head = document.getElementById('head'); if (!head) return;
  const sx = 112 - 8*d, sy = 72 + 36*d, hx = 188 - 4*d, hy = 92 + 24*d;
  const body = document.getElementById('body'), leg = document.getElementById('leg');
  const a1 = document.getElementById('arm1'), a2 = document.getElementById('arm2');
  body.setAttribute('x1', sx); body.setAttribute('y1', sy);
  body.setAttribute('x2', hx); body.setAttribute('y2', hy);
  leg.setAttribute('x1', hx); leg.setAttribute('y1', hy);
  const ex = 88 - 26*d, ey = 104 + 14*d;
  a1.setAttribute('x1', sx); a1.setAttribute('y1', sy);
  a1.setAttribute('x2', ex); a1.setAttribute('y2', ey);
  a2.setAttribute('x1', ex); a2.setAttribute('y1', ey);
  const cx = 80 - 8*d, cy = 56 + 36*d;
  head.setAttribute('cx', cx); head.setAttribute('cy', cy);
  document.getElementById('hair').setAttribute('d', `M${cx-22} ${cy-8} Q${cx} ${cy-32} ${cx+24} ${cy-10}`);
  const eye = document.getElementById('eye');
  eye.setAttribute('cx', cx - 8); eye.setAttribute('cy', cy);
  document.getElementById('mouth').setAttribute('d',
    d > 0.75 ? `M${cx-16} ${cy+14} Q${cx-8} ${cy+9} ${cx} ${cy+14}`
             : `M${cx-16} ${cy+12} Q${cx-8} ${cy+17} ${cx} ${cy+12}`);
}
const LABEL = { easy: '太輕鬆', right: '啱啱好', hard: '太辛苦' };
function setPill(current) {
  return `<div class="setpill" aria-label="第 ${current} set，共 ${plannedSets} set">${current}/${plannedSets} set</div>`;
}
function fmtDate(ts) {
  return new Date(ts).toLocaleString('zh-Hant', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function baselineControlHTML(current, exId = exercise) {
  return `<div class="card"><b>${exerciseName(exId)}基準：<span id="baseVal">${current}</span> 下</b>
    <div class="row" style="margin-top:10px">
      <button data-base="-5">−5</button><button data-base="-1">−1</button>
      <button data-base="1">+1</button><button data-base="5">+5</button>
    </div>
    <button id="saveBase" style="width:100%;margin-top:10px">Set 做呢個基準</button></div>`;
}
function wireBaselineControl() {
  const val = document.getElementById('baseVal');
  if (!val) return;
  app.querySelectorAll('[data-base]').forEach(b => b.onclick = () => {
    val.textContent = clamp(parseInt(val.textContent, 10) + parseInt(b.dataset.base, 10), 1, 40);
  });
  document.getElementById('saveBase').onclick = () => {
    const baseline = parseInt(val.textContent, 10);
    store.overrides.push({ id: 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      at: Date.now(), baseline, exercise });
    saveStore(); render();
  };
}
const EXERCISES = [...EXERCISE_DEFS, { id: 'more', name: '更多運動' }];
function exercisePickerHTML() {
  return `<div class="exercises" role="tablist" aria-label="選擇運動">` +
    EXERCISES.map(e => `<button role="tab" data-exercise="${e.id}" class="${exercise === e.id ? 'active' : ''}">${e.name}</button>`).join('') +
    `</div>`;
}
function wireExercisePicker() {
  app.querySelectorAll('[data-exercise]').forEach(b => b.onclick = () => {
    exercise = b.dataset.exercise; if (view === 'home') phase = 'home'; render();
  });
}
function pullupSVG() {
  return `<svg viewBox="0 0 320 190" aria-label="吊喺單槓上面嘅公仔">
  <line x1="35" y1="28" x2="285" y2="28" stroke="var(--text)" stroke-width="9" stroke-linecap="round"/>
  <line x1="128" y1="28" x2="140" y2="78" stroke="var(--text)" stroke-width="13" stroke-linecap="round"/>
  <line x1="192" y1="28" x2="180" y2="78" stroke="var(--text)" stroke-width="13" stroke-linecap="round"/>
  <circle cx="160" cy="70" r="23" fill="var(--surface)" stroke="var(--text)" stroke-width="5"/>
  <circle cx="152" cy="70" r="3.5" fill="var(--text)"/>
  <path d="M144 82 Q152 87 160 82" fill="none" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/>
  <line x1="160" y1="92" x2="160" y2="138" stroke="var(--accent)" stroke-width="24" stroke-linecap="round"/>
  <line x1="160" y1="138" x2="142" y2="178" stroke="var(--text)" stroke-width="14" stroke-linecap="round"/>
  <line x1="160" y1="138" x2="178" y2="178" stroke="var(--text)" stroke-width="14" stroke-linecap="round"/></svg>`;
}
function renderExercisePlaceholder() {
  const isPullup = exercise === 'pullup';
  app.innerHTML = `${exercisePickerHTML()}
    ${isPullup ? pullupSVG() : charSVG()}
    <h1 class="center">${isPullup ? '引體上升' : '更多運動'}</h1>
    <div class="center"><span class="setpill">Working in progress</span></div>
    <button class="primary" id="backPushup">返去</button>`;
  if (!isPullup) setChar(0);
  wireExercisePicker();
  document.getElementById('backPushup').onclick = () => { phase = 'cards'; render(); };
}
function exerciseCardHTML(def) {
  const mine = ofExercise(store.sessions, def.id);
  const p = prescription(store.sessions, Date.now(), store.overrides, def.id);
  const last = mine[mine.length - 1];
  const daysAgo = last ? Math.floor((Date.now() - last.startedAt) / 86400000) : null;
  const lastText = !last ? '未開始' : daysAgo === 0 ? '今日' : daysAgo === 1 ? '昨日' : `${daysAgo} 日前`;
  const points = baselineHistory(store.sessions, store.overrides, def.id);
  const trend = points.length > 1 ? points[points.length - 1].baseline - points[0].baseline : 0;
  const ready = def.status === 'ready';
  return `<button class="excard" data-card="${def.id}">
    <span class="excard-top"><b>${def.name}</b><span class="setpill">${ready ? `今日 ${p.target} 下` : 'Working in progress'}</span></span>
    <span class="excard-stats">
      <span><b>${p.baseline} 下</b><small>基準${trend > 0 ? ` · +${trend}` : ''}</small></span>
      <span><b>${mine.length} 次</b><small>訓練</small></span>
      <span><b>${lastText}</b><small>上次</small></span>
    </span></button>`;
}
function renderCards() {
  const hour = new Date().getHours();
  const greet = hour < 11 ? '早晨' : hour < 18 ? '午安' : '晚安';
  app.innerHTML = `<div class="fadein"><div class="kicker">${greet}</div>
    <h1>今日練邊樣？</h1>
    ${EXERCISE_DEFS.map(exerciseCardHTML).join('')}
    <button class="excard muted-card" data-card="more"><span class="excard-top"><b>更多運動</b><span class="muted">敬請期待</span></span></button></div>`;
  app.querySelectorAll('[data-card]').forEach(b => b.onclick = () => {
    exercise = b.dataset.card; phase = 'home'; render();
  });
}
function render() {
  clearInterval(timer);
document.querySelectorAll('#tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.view === view));
  if (view === 'history') return renderHistory();
  if (view === 'backup') return renderBackup();
  if (phase === 'cards') return renderCards();
  if (phase === 'home' && exercise !== 'pushup') return renderExercisePlaceholder();
  if (phase === 'home') {
    const p = prescription(store.sessions, Date.now(), store.overrides);
    target = p.target;
    plannedSets = 3;
    const hour = new Date().getHours();
    const greet = hour < 11 ? '早晨' : hour < 18 ? '午安' : '晚安';
    app.innerHTML = `<div class="fadein"><button id="backCards" style="margin-bottom:14px">‹ 全部運動</button><div class="toprow"><span class="kicker">${greet} · 掌上壓</span>${setPill(1)}</div>${charSVG()}
      <div class="hero center"><div class="kicker">今日第一 set</div>
      <div class="big">${p.target}<small> 下</small></div>
      <div class="muted">共三 set · 兩秒落，兩秒上</div></div>
      <div class="card muted">${p.reason}</div>
      ${ofExercise(store.sessions, 'pushup').length ? '' : baselineControlHTML(p.baseline, 'pushup')}
      <button class="primary" id="start">開始</button>`;
    setChar(0);
    document.getElementById('backCards').onclick = () => { phase = 'cards'; render(); };
    wireBaselineControl();
    document.getElementById('start').onclick = startSession;
  } else if (phase === 'set') {
    let blocks = '';
    for (let i = 0; i < target * 2; i++)
      blocks += `<div class="block ${i % 2 ? 'up' : 'down'}" id="b${i}">${i % 2 ? '推' : '落'}</div>`;
    app.innerHTML = `<div class="toprow"><span class="muted">目標 ${target} 下</span>${setPill(setIndex + 1)}</div>${charSVG()}
      <div class="big" id="rep">準備</div>
      <div class="center muted" id="phaseLabel">第一條 bar 嚟緊</div>
      <div class="lane"><div class="line"></div>${blocks}</div>
      <button id="hard" style="width:100%">太辛苦，做唔完呢下</button>`;
    setChar(0);
    document.getElementById('hard').onclick = midHard;
    runLane();
  } else if (phase === 'feedback') {
    app.innerHTML = `<div class="toprow"><span class="muted">呢 set 完成 · ${target} 下</span>${setPill(setIndex + 1)}</div>${charSVG()}
      <h1>感覺點？</h1>
      <div class="row"><button data-f="easy">太輕鬆</button><button data-f="right">啱啱好</button><button data-f="hard">太辛苦</button></div>`;
    setChar(0);
    app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => finishSet(b.dataset.f, target));
  } else if (phase === 'rest') {
    app.innerHTML = `<div class="toprow"><span class="muted">休息中，下一 set</span>${setPill(setIndex + 2)}</div>${charSVG()}
      <div class="big" id="rest">${restSec}</div>
      <div class="card">下一 set：<b>${nextTarget} 下</b> · <span class="muted">${reason}</span></div>
        ${lastUndoable ? '<button id="undo" style="width:100%">撳錯咗？撤銷上一個選擇</button>' : ''}`;
    setChar(0);
    const undoBtn = document.getElementById('undo');
    if (undoBtn) undoBtn.onclick = undo;
    let left = restSec;
    timer = setInterval(() => {
      left--;
      const el = document.getElementById('rest');
      if (el) el.textContent = Math.max(left, 0);
      if (left === 5) sound('bamboo');
      if (left <= 0) {
        clearInterval(timer); sound('bamboo');
        setIndex++; target = nextTarget; phase = 'set'; render();
      }
    }, 1000);
  } else if (phase === 'done') {
    const rows = session.sets.map((s, i) =>
      `第 ${i + 1} set：目標 ${s.target}，完成 ${s.done}，${LABEL[s.feedback]}${s.failedRep ? `（第 ${s.failedRep} 下做唔完）` : ''}` +
      (s.restAfterSec ? `，之後休息 ${s.restAfterSec} 秒` : '')).join('<br>');
    const doneTotal = session.sets.reduce((t, x) => t + x.done, 0);
    app.innerHTML = `<div class="fadein"><div class="toprow"><span class="kicker">今日完成</span>${setPill(session.sets.length)}</div>${charSVG()}
      <div class="hero center"><div class="big">${doneTotal}<small> 下</small></div>
      </div>
      <h1>做得好。</h1></div>
        <button class="primary" id="home">返主頁</button>`;
    setChar(0);
    document.getElementById('home').onclick = () => { phase = 'cards'; render(); };
  }
}

let baselineBefore = null;
function startSession() {
  sound('wood');
  baselineBefore = deriveBaseline(store.sessions, store.overrides, 'pushup');
  const p = prescription(store.sessions, Date.now(), store.overrides);
  target = p.target; setIndex = 0; plannedSets = 3;
  session = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    startedAt: Date.now(), endedAt: null, exercise: 'pushup',
    tempo: { ...TEMPO }, algorithmVersion: ALGORITHM_VERSION,
    prescriptionReason: p.reason, sets: [] };
  phase = 'set';
  if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {});
  render();
}
function elapsed() { return (Date.now() - startAt) / 1000; }
function completedReps() {
  return clamp(Math.floor((elapsed() - 2) / 4), 0, target);
}
function runLane() {
  startAt = Date.now(); lastSeg = -99;
  timer = setInterval(() => {
    const t = elapsed(), total = 2 + target * 4;
    if (t >= total) {
      clearInterval(timer); sound('ceramic'); phase = 'feedback'; render(); return;
    }
    for (let i = 0; i < target * 2; i++) {
      const el = document.getElementById('b' + i); if (!el) continue;
      const x = 50 + (2 + i * 2 - t) * 23;
      el.style.left = x + '%';
      el.style.opacity = (x < -48 || x > 104) ? '0' : '1';
    }
    const seg = Math.floor((t - 2) / 2);
    const repEl = document.getElementById('rep'), ph = document.getElementById('phaseLabel');
    if (!repEl) { clearInterval(timer); return; }
    if (seg < 0) { repEl.textContent = '準備'; ph.textContent = '第一條 bar 嚟緊'; setChar(0); }
    else {
      const frac = ((t - 2) % 2) / 2;
      setChar(seg % 2 ? 1 - frac : frac);
      repEl.textContent = Math.floor(seg / 2) + 1;
      ph.textContent = seg % 2 ? '推上嚟' : '落去';
      if (seg !== lastSeg) { lastSeg = seg; const rep = Math.floor(seg / 2); sound(seg % 2 ? 'repUp' : 'repDown', rep, rep === target - 1); }
    }
  }, 30);
}
function finishSet(feedback, done) {
  sound(feedback);
  const failedRep = done < target ? done + 1 : null;
  session.sets.push({ target, done, feedback, failedRep,
    tempo: { ...TEMPO }, recordedAt: Date.now() });
  lastUndoable = done === target ? { setIndex, target } : null;
  const failures = session.sets.filter(s => s.done < s.target).length;
  const earlyStop = done < target && done < target / 2;
  const allEasy = session.sets.length === 3 && session.sets.every(s => s.feedback === 'easy');
  if (earlyStop || failures >= 2) {
    reason = '休息兩至三日';
    return endSession();
  }
  if (setIndex >= 3 || (setIndex === 2 && !allEasy)) {
    reason = '休息兩至三日';
    return endSession();
  }
  const adj = nextSetAdjustment(target, done, feedback);
  if (setIndex === 2 && allEasy) {
    plannedSets = 4;
    nextTarget = Math.max(1, Math.ceil(target * 0.6));
    restSec = 90;
    reason = '加第四 set';
  } else {
    nextTarget = adj.next; restSec = adj.rest; reason = adj.reason;
  }
  session.sets[session.sets.length - 1].restAfterSec = restSec;
  phase = 'rest'; render();
}
function midHard() {
  const done = completedReps();
  clearInterval(timer);
  finishSet('hard', done);
}
function undo() {
  if (!lastUndoable) return;
  session.sets.pop();
  setIndex = lastUndoable.setIndex; target = lastUndoable.target;
  lastUndoable = null; phase = 'feedback'; render();
}
function endSession() {
  session.endedAt = Date.now();
  store.sessions.push(session);
  store.sessions.sort((a, b) => a.startedAt - b.startedAt);
  saveStore();
  const baselineAfter = deriveBaseline(store.sessions, store.overrides, 'pushup');
  sound(baselineBefore !== null && baselineAfter > baselineBefore ? 'stone' : 'ceramic');
  phase = 'done'; render();
}

function infographicHTML(exId) {
  const mine = ofExercise(store.sessions, exId);
  if (!mine.length) return '';
  const points = baselineHistory(store.sessions, store.overrides, exId);
  const first = points[0].baseline, current = points[points.length - 1].baseline;
  let total = 0, fb = { easy: 0, right: 0, hard: 0 }, bestSet = 0, bestSession = 0;
  mine.forEach(s2 => { let t = 0; s2.sets.forEach(x => { total += x.done; t += x.done; fb[x.feedback]++; bestSet = Math.max(bestSet, x.done); }); bestSession = Math.max(bestSession, t); });
  const sets = fb.easy + fb.right + fb.hard;
  const rightPct = sets ? Math.round(fb.right / sets * 100) : 0;
  const days = Math.max(1, Math.round((mine[mine.length - 1].startedAt - mine[0].startedAt) / 86400000));
  const gap = mine.length > 1 ? (days / (mine.length - 1)).toFixed(1) : '—';
  const lo = Math.min(...points.map(p2 => p2.baseline)) - 1, hi = Math.max(...points.map(p2 => p2.baseline)) + 1;
  const W = 320, H = 128, t0 = points[0].at, t1 = Math.max(points[points.length - 1].at, t0 + 1);
  const X = at => 12 + (at - t0) / (t1 - t0) * (W - 24);
  const Y = b => H - 30 - (b - lo) / Math.max(1, hi - lo) * (H - 50);
  let d = `M${X(points[0].at)},${Y(first)}`;
  points.forEach(p2 => { d += ` L${X(p2.at)},${Y(p2.baseline)}`; });
  const trained = new Set(mine.map(s2 => new Date(s2.startedAt).toDateString()));
  let dots = '';
  for (let i = 34; i >= 0; i--) {
    const day = new Date(); day.setDate(day.getDate() - i);
    dots += `<div class="dot${trained.has(day.toDateString()) ? ' on' : ''}"></div>`;
  }
  const change = current - first;
  const insight = change > 0 ? `+${change} 下` : change < 0 ? `${change} 下` : '企穩';
  return `<div class="hero fadein"><div class="kicker">${exerciseName(exId)} · 基準走勢</div>
    <div class="big" style="text-align:left">${first}<small> 下 → </small>${current}<small> 下</small></div>
    <div class="insight">${insight}</div>
    <svg viewBox="0 0 ${W} ${H}"><path d="${d}" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${X(points[0].at)}" cy="${Y(first)}" r="5" fill="var(--accent)"/>
    <circle cx="${X(points[points.length - 1].at)}" cy="${Y(current)}" r="6" fill="var(--text)"/>
    <line x1="12" y1="${H - 22}" x2="${W - 12}" y2="${H - 22}" stroke="var(--border)" stroke-width="1.5"/>
    <text x="12" y="${H - 6}" font-size="12" fill="var(--sub)">${fmtDate(points[0].at)}</text>
    <text x="${W / 2}" y="${H - 6}" font-size="12" fill="var(--sub)" text-anchor="middle">${fmtDate((points[0].at + points[points.length - 1].at) / 2)}</text>
    <text x="${W - 12}" y="${H - 6}" font-size="12" fill="var(--sub)" text-anchor="end">${fmtDate(points[points.length - 1].at)}</text></svg>
    <div class="stats">
      <div class="stat"><div class="n">${mine.length}</div><div class="l">次訓練</div></div>
      <div class="stat"><div class="n">${total}</div><div class="l">總下數</div></div>
      <div class="stat"><div class="n">${gap} 日</div><div class="l">平均間隔</div></div>
    </div>
    <div class="mix"><div style="width:${sets ? fb.easy / sets * 100 : 0}%;background:var(--easy)"></div><div style="width:${sets ? fb.right / sets * 100 : 0}%;background:var(--right)"></div><div style="width:${sets ? fb.hard / sets * 100 : 0}%;background:var(--hard)"></div></div>
    <div class="muted small">啱啱好 ${rightPct}% · 太輕鬆 ${sets ? Math.round(fb.easy / sets * 100) : 0}% · 太辛苦 ${sets ? Math.round(fb.hard / sets * 100) : 0}%</div>
    <div class="dots">${dots}</div>
    <div class="muted small">最近五星期</div>
    <div class="stats" style="grid-template-columns:1fr 1fr">
      <div class="stat"><div class="n">${bestSet} 下</div><div class="l">單 set 最高</div></div>
      <div class="stat"><div class="n">${bestSession} 下</div><div class="l">單次總下數最高</div></div>
    </div></div>`;
}
function renderHistory() {
  if (exercise === 'more') exercise = 'pushup';
  const p = prescription(store.sessions, Date.now(), store.overrides, exercise);
  const mine = ofExercise(store.sessions, exercise);
  const items = [...mine].reverse().map(s => {
    const rows = s.sets.map((x, i) =>
      `第 ${i + 1} set：${x.done}/${x.target} 下，${LABEL[x.feedback]}` +
      (x.restAfterSec ? `，之後休息 ${x.restAfterSec} 秒` : '')).join('<br>');
    return `<div class="session"><b>${fmtDate(s.startedAt)}</b><br>${rows}<br>
      <button data-del="${s.id}">刪除呢次紀錄</button></div>`;
  }).join('');
  app.innerHTML = `<h1>紀錄</h1>
    ${exercisePickerHTML()}
    ${infographicHTML(exercise)}
    ${baselineControlHTML(p.baseline, exercise)}
    ${items || '<p class="muted">未有紀錄</p>'}`;
  wireExercisePicker();
  wireBaselineControl();
  app.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const s = store.sessions.find(x => x.id === b.dataset.del);
    if (confirm(`刪除 ${fmtDate(s.startedAt)} 呢次紀錄？刪除之後基準會重新推算。`)) {
      store.sessions = store.sessions.filter(x => x.id !== s.id);
      saveStore(); render();
    }
  });
}

function renderBackup() {
  app.innerHTML = `<h1>備份</h1>
    <h2>匯出</h2>
    <textarea id="exportText" readonly>${encodeBackup(store.sessions, store.overrides)}</textarea>
    <div class="row" style="margin-top:10px">
      <button id="copy">複製備份文字</button>
      <button id="download">下載文字檔</button>
    </div>
    <h2>恢復</h2>
    <textarea id="importText" placeholder="將備份文字貼喺呢度"></textarea>
    <div id="importMsg" class="card muted"></div>
    <button class="primary" id="check">檢查備份</button>
    <h2>重新嚟過</h2>
    <button id="resetAll" style="width:100%;color:#b3402a;border-color:#e0b3a6">剷除所有資料</button>`;
  document.getElementById('resetAll').onclick = () => {
    if (!confirm('剷除所有資料？全部運動嘅紀錄同基準都會冇晒。')) return;
    if (!confirm('真係剷除？冇得返轉頭。')) return;
    store = { version: 1, sessions: [], overrides: [] };
    saveStore(); exercise = 'pushup'; phase = 'cards'; view = 'home'; render();
  };
  document.getElementById('copy').onclick = async () => {
    const t = document.getElementById('exportText');
    t.select();
    try { await navigator.clipboard.writeText(t.value); alert('已複製。'); }
    catch (e) { document.execCommand('copy'); alert('已複製。'); }
  };
  document.getElementById('download').onclick = () => {
    const blob = new Blob([document.getElementById('exportText').value], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pushup-backup-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click(); URL.revokeObjectURL(a.href);
  };
  document.getElementById('check').onclick = () => {
    const msg = document.getElementById('importMsg');
    try {
      const incomingData = decodeBackup(document.getElementById('importText').value);
      const incoming = incomingData.sessions;
      incoming.forEach(x => x.exercise = x.exercise || 'pushup');
      incomingData.overrides.forEach(x => x.exercise = x.exercise || 'pushup');
      const merged = mergeSessions(store.sessions, incoming);
      const mergedO = mergeOverrides(store.overrides, incomingData.overrides);
      const last = incoming[incoming.length - 1];
      const perEx = EXERCISE_DEFS.map(e => ({ e, n: ofExercise(incoming, e.id).length })).filter(x => x.n)
        .map(x => `${x.e.name} ${x.n} 次`).join('、');
      msg.innerHTML = `${incoming.length} 次${perEx ? `（${perEx}）` : ''} · 新增 ${merged.added} 次 · 共 ${merged.sessions.length} 次` +
        `<br><button id="confirmImport" style="margin-top:10px">確認合併</button>`;
      document.getElementById('confirmImport').onclick = () => {
        store.sessions = merged.sessions; store.overrides = mergedO.overrides; saveStore();
        alert('恢復完成。'); view = 'history'; render();
      };
    } catch (e) { msg.textContent = e.message; }
  };
}

document.addEventListener('pointerdown', e => {
  const b = e.target.closest('button');
  if (b && !b.dataset.f) sound('wood');
});
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  if (phase === 'set' || phase === 'rest') return; // don't leave mid-session
  view = b.dataset.view; if (view === 'home' && phase !== 'set' && phase !== 'rest' && phase !== 'feedback') phase = 'cards'; render();
});
render();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
}
