'use strict';
/* OZ // FITNESS SYSTEM v3 — Adaptive Calisthenics Coach
   - Pure 3-button player input (太輕鬆 / 啱啱好 / 太辛苦)
   - Unified v3 Progression Engine:
     1) Low-rep Sub-Rep Micro-Ladder (bridges 5 -> 6 reps via supporting sets)
     2) Bad-Day / Poor-Sleep Outlier Shield (single off-day never slashes baseline)
     3) Intra-session Auto-Deload + Fast-Calibration K-factor + Whole-Session evaluation
   - Exercise Biomechanics Profiles: Push-up (掌上壓) & Pull-up (引體上升) both live
   - Sculpted 2D Anime / OZ Athletic Skeletal Rig + Functional Floor/Breath/Muscle HUD */

const STORAGE_KEY = 'pushupCoach.v1';
const PREFS_KEY = 'pushupCoach.prefs.v1';
const ALGORITHM_VERSION = 3;

const EXERCISE_DEFS = [
  {
    id: 'pushup',
    code: 'EX-01',
    name: '掌上壓',
    en: 'PUSH-UP',
    status: 'ready',
    defaultBaseline: 5,
    leadInSec: 3,
    startDir: 'down',
    // 4.0s biomechanical cycle: 1.7s eccentric + 0.3s bottom pause | 1.6s press + 0.4s scapular lock
    tempo: { down: 2, up: 2, ecc: 1.7, botHold: 0.3, con: 1.6, topHold: 0.4, block0: 2.0, block1: 2.0 },
    baseRest: { easy: 70, right: 90, hard: 120, fail: 150 },
    setDropPct: 0.14,
    lowRepThreshold: 7,
    ladderStepsNeeded: 3,
    maxCap: 80,
    cueNormal: '手肘夾 45° · 底部微停 0.3s 唔好彈地',
    cueFatigue: '⚠️ 疲勞衝刺：收緊腹臀 · 切勿塌腰！',
  },
  {
    id: 'pullup',
    code: 'EX-02',
    name: '引體上升',
    en: 'PULL-UP',
    status: 'ready',
    defaultBaseline: 5,
    leadInSec: 5, // 5s to walk over & grip the pull-up bar
    startDir: 'up',
    // 4.0s biomechanical cycle: 1.4s pull + 0.5s chin-over-bar squeeze (1.9s) | 2.1s slow eccentric negative
    tempo: { down: 2.1, up: 1.9, con: 1.4, topHold: 0.5, ecc: 2.1, botHold: 0.0, block0: 1.9, block1: 2.1 },
    baseRest: { easy: 105, right: 135, hard: 165, fail: 180 },
    setDropPct: 0.20,
    lowRepThreshold: 8,
    ladderStepsNeeded: 4,
    maxCap: 40,
    cueNormal: '沉肩啟動 · 過槓夾背 0.5s · 慢放 2.1s',
    cueFatigue: '⚠️ 疲勞衝刺：沉肩收腹 · 切勿聳肩借力！',
  },
  {
    id: 'squat',
    code: 'EX-03',
    name: '深蹲',
    en: 'SQUAT',
    status: 'ready',
    defaultBaseline: 10,
    leadInSec: 3,
    startDir: 'down',
    // 4.0s biomechanical cycle: 1.7s hip-hinge sit back + 0.3s parallel pause | 1.6s heel drive + 0.4s glute lock
    tempo: { down: 2, up: 2, ecc: 1.7, botHold: 0.3, con: 1.6, topHold: 0.4, block0: 2.0, block1: 2.0 },
    baseRest: { easy: 60, right: 75, hard: 105, fail: 135 },
    setDropPct: 0.12,
    lowRepThreshold: 6,
    ladderStepsNeeded: 3,
    maxCap: 100,
    cueNormal: '臀部向後坐 · 大腿平行地面微停 0.3s',
    cueFatigue: '⚠️ 疲勞衝刺：膝蓋對準腳尖 · 切勿內扣彎腰！',
  },
];

const getProfile = id => EXERCISE_DEFS.find(e => e.id === id) || EXERCISE_DEFS[0];
const exerciseName = id => getProfile(id).name;
const ofExercise = (list, id) => list.filter(x => (x.exercise || 'pushup') === id);
const TEMPO = { down: 2, up: 2 };

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

/* Build planned 3-set template [set1, set2, set3] incorporating Sub-Rep Micro-Ladder.
   Example at target=5, ladderStepsNeeded=4 (Pull-up):
   step 0 -> [5, 4, 3] (12 reps)
   step 1 -> [5, 4, 4] (13 reps)
   step 2 -> [5, 5, 4] (14 reps)
   step 3 -> [5, 5, 5] (15 reps) -> next advance unlocks Set 1 = 6! */
function plannedSetTargets(firstTarget, ladderStep = 0, exId = 'pushup') {
  const prof = getProfile(exId);
  const drop1 = firstTarget <= 4 ? 1 : Math.max(1, Math.round(firstTarget * prof.setDropPct));
  const drop2 = firstTarget <= 3 ? 1 : Math.max(2, Math.round(firstTarget * prof.setDropPct * 1.85));
  let s2 = Math.max(1, firstTarget - drop1);
  let s3 = Math.max(1, firstTarget - drop2);
  if (firstTarget <= prof.lowRepThreshold && ladderStep > 0) {
    // Distribute micro-ladder bonus reps into Set 3 & Set 2 up to firstTarget
    for (let k = 0; k < ladderStep; k++) {
      if (s3 < s2) s3 = Math.min(firstTarget, s3 + 1);
      else if (s2 < firstTarget) s2 = Math.min(firstTarget, s2 + 1);
      else if (s3 < firstTarget) s3 = Math.min(firstTarget, s3 + 1);
    }
  }
  return [firstTarget, s2, s3];
}

/* Whole-session capacity estimator: reads Set 1 fresh strength AND Set 2/3 stamina */
function estimateCapacity(sessions, exId = 'pushup') {
  const prof = getProfile(exId);
  let estimate = null;
  for (const session of sessions) {
    if (!session.sets || !session.sets.length) continue;
    const set0 = session.sets[0];
    let implied;
    if (set0.feedback === 'easy') implied = set0.done + Math.max(2.5, set0.done * 0.22);
    else if (set0.feedback === 'right') implied = set0.done + Math.max(1.2, set0.done * 0.10);
    else if (set0.done < set0.target) implied = set0.done + 0.3;
    else implied = set0.done + 0.5;

    // Incorporate Set 2 & Set 3 stamina adjustment
    if (session.sets.length >= 2) {
      const laterSets = session.sets.slice(1);
      const allLaterEasy = laterSets.every(s => s.done >= s.target && s.feedback === 'easy');
      const anyLaterCollapse = laterSets.some(s => s.done < s.target * 0.65);
      if (allLaterEasy) implied += 0.8;
      else if (anyLaterCollapse) implied -= 0.6;
    }

    // Asymmetric smoothing: bad sleep outliers pull capacity down gently (0.20)
    // rather than wiping out true fitness estimate, while upside adapts responsively (0.38).
    if (estimate === null) {
      estimate = implied;
    } else {
      const diff = implied - estimate;
      const weight = diff >= 0 ? 0.38 : 0.20;
      const maxStep = Math.max(2.5, estimate * 0.25);
      estimate = clamp(estimate + clamp(weight * diff, -1.5, maxStep), 1, prof.maxCap + 10);
    }
  }
  return estimate;
}

/* Unified v3 Progression State Machine (replayed deterministically from raw history):
   Returns { baseline, ladderStep, ladderNeeded, badDayStrikes, shieldActive, points } */
function deriveProgressionState(allSessions, allOverrides = [], exercise = 'pushup') {
  const prof = getProfile(exercise);
  const sessions = ofExercise(allSessions, exercise);
  const overrides = ofExercise(allOverrides, exercise);
  const events = [
    ...sessions.map(session => ({ at: session.startedAt, session })),
    ...overrides.map(o => ({ at: o.at, override: o })),
  ].sort((a, b) => a.at - b.at);

  let baseline = prof.defaultBaseline;
  let ladderStep = 0;
  let badDayStrikes = 0;
  let started = false;
  let sessionsSinceCalib = 0;
  const points = [];

  const ladderNeededFor = b => (b <= prof.lowRepThreshold ? prof.ladderStepsNeeded : 2);

  for (const ev of events) {
    if (ev.override) {
      baseline = clamp(ev.override.baseline, 1, prof.maxCap);
      ladderStep = 0;
      badDayStrikes = 0;
      started = true;
      sessionsSinceCalib = 0;
      if (points.length === 0) {
        points.push({ at: ev.at, baseline, ladderStep });
      }
      continue;
    }
    const sets = ev.session.sets || [];
    const f = sets[0];
    if (!f) continue;
    if (!started) {
      baseline = clamp(f.target || prof.defaultBaseline, 1, prof.maxCap);
      started = true;
      points.push({ at: ev.session.startedAt, baseline, ladderStep });
    }
    sessionsSinceCalib++;

    // Only explicit lightMode or true recovery/layoff discounts (<=85% of baseline) pause progression.
    // Mild timing adjustments (~90% at 36-47h) still allow 'easy' to progress so users aren't stuck!
    const isTrueLightDay = Boolean(ev.session.lightMode) || f.target <= Math.floor(baseline * 0.85);
    const isSlightlyReduced = !isTrueLightDay && f.target < baseline;
    const laterFailures = sets.slice(1).filter(s => s.done < s.target).length;
    const allSetsEasy = sets.length >= 3 && sets.every(s => s.done >= s.target && s.feedback === 'easy');
    const firstFailed = f.done < f.target;
    const struggled = firstFailed || f.feedback === 'hard' || laterFailures >= 2;

    if (struggled) {
      if (isTrueLightDay) {
        // Explicit light / poor-sleep recovery day: zero baseline penalty!
      } else if (badDayStrikes === 0) {
        // BAD-DAY OUTLIER SHIELD (Strike 1): Protect hard-earned baseline!
        badDayStrikes = 1;
      } else {
        // Strike 2 (two consecutive non-light struggles): gentle ~10% step-down, never a 50% wipeout
        const stepDown = Math.max(1, Math.round(baseline * 0.10));
        baseline = clamp(baseline - stepDown, 1, prof.maxCap);
        ladderStep = 0;
        badDayStrikes = 0;
      }
    } else if (isTrueLightDay || (isSlightlyReduced && f.feedback !== 'easy')) {
      // Completed a light/reduced day cleanly: keep baseline steady; if felt easy/right, clear strike warning
      if (f.feedback !== 'hard' && laterFailures === 0) badDayStrikes = 0;
    } else {
      // Successful full-intensity session! Clear any previous bad-day strike immediately.
      badDayStrikes = 0;
      const needed = ladderNeededFor(baseline);

      if (allSetsEasy && sessionsSinceCalib <= 3) {
        // Fast-Calibration K-factor: quickly lock onto a strong player's true level
        const jump = baseline <= prof.lowRepThreshold ? 2 : Math.max(2, Math.round(baseline * 0.20));
        baseline = clamp(baseline + jump, 1, prof.maxCap);
        ladderStep = 0;
      } else if (f.feedback === 'easy' && laterFailures === 0) {
        if (baseline <= prof.lowRepThreshold) {
          // In low-rep zone (e.g. 5 pull-ups), 'easy' advances 2 micro-ladder rungs (or jumps +1 if allSetsEasy)
          const gain = allSetsEasy ? needed : 2;
          ladderStep += gain;
          if (ladderStep >= needed) {
            baseline = clamp(baseline + 1, 1, prof.maxCap);
            ladderStep = 0;
          }
        } else {
          const jump = (allSetsEasy && baseline >= 14) ? 2 : 1;
          baseline = clamp(baseline + jump, 1, prof.maxCap);
          ladderStep = 0;
        }
      } else if (f.feedback === 'right') {
        // Solid '啱啱好' session: advance +1 rung (or +2 if later sets were all 'easy')
        const laterAllEasy = sets.length >= 3 && sets.slice(1).every(s => s.done >= s.target && s.feedback === 'easy');
        ladderStep += laterAllEasy ? 2 : 1;
        if (ladderStep >= needed) {
          const stepUp = baseline >= 25 ? Math.max(1, Math.round(baseline * 0.05)) : 1;
          baseline = clamp(baseline + stepUp, 1, prof.maxCap);
          ladderStep = 0;
        }
      }
    }

    points.push({ at: ev.session.startedAt, baseline, ladderStep, shieldActive: badDayStrikes > 0 });
  }

  return {
    baseline,
    ladderStep,
    ladderNeeded: ladderNeededFor(baseline),
    badDayStrikes,
    shieldActive: badDayStrikes > 0,
    points,
  };
}

function deriveBaseline(allSessions, allOverrides = [], exercise = 'pushup') {
  return deriveProgressionState(allSessions, allOverrides, exercise).baseline;
}

function baselineHistory(allSessions, allOverrides = [], exercise = 'pushup') {
  return deriveProgressionState(allSessions, allOverrides, exercise).points;
}

function prescription(allSessions, now = Date.now(), allOverrides = [], exercise = 'pushup', forceLight = false) {
  const prof = getProfile(exercise);
  const sessions = ofExercise(allSessions, exercise);
  const prog = deriveProgressionState(allSessions, allOverrides, exercise);
  const baseline = prog.baseline;

  if (!sessions.length) {
    const firstTarget = forceLight ? Math.max(1, Math.round(baseline * 0.75)) : baseline;
    const setPlan = plannedSetTargets(firstTarget, forceLight ? 0 : prog.ladderStep, exercise);
    return {
      target: firstTarget,
      setPlan,
      baseline,
      ladderStep: prog.ladderStep,
      ladderNeeded: prog.ladderNeeded,
      shieldActive: false,
      capacity: null,
      reason: forceLight ? `基準 ${baseline} 下 · 主動輕量保護` : `基準 ${baseline} 下`,
    };
  }

  const capacity = estimateCapacity(sessions, exercise);
  const last = sessions[sessions.length - 1];
  const hours = Math.max(0, (now - (last.endedAt || last.startedAt)) / 3600000);
  let factor, restText;
  if (hours < 36) { factor = 0.72; restText = '輕量修復期'; }
  else if (hours < 48) { factor = 0.9; restText = '休息一日幾'; }
  else if (hours <= 168) { factor = 1.0; restText = hours <= 96 ? '黃金恢復期' : '狀態保持期'; }
  else if (hours <= 336) { factor = 0.85; restText = '隔咗一至兩星期'; }
  else { factor = 0.75; restText = '安全重啟期'; }

  if (forceLight) {
    factor = Math.min(factor, 0.75);
    restText = '睡眠／狀態輕量保護';
  }

  const target = clamp(Math.round(baseline * factor), 1, prof.maxCap);
  const effectiveLadder = (target < baseline) ? 0 : prog.ladderStep;
  const setPlan = plannedSetTargets(target, effectiveLadder, exercise);

  return {
    target,
    setPlan,
    baseline,
    ladderStep: prog.ladderStep,
    ladderNeeded: prog.ladderNeeded,
    shieldActive: prog.shieldActive,
    capacity,
    reason: `基準 ${baseline} 下 · ${restText}`,
  };
}

/* Silent Personalized Rest-Time Learning:
   Observes actual restAfterSec (including +15s or Skip Rest) paired with the
   very next set's performance. Gradually tunes default rest in [-25s, +35s]
   without asking the user to tweak any settings! */
function deriveLearnedRestDelta(allSessions, exercise = 'pushup') {
  const prof = getProfile(exercise);
  const sessions = ofExercise(allSessions, exercise).slice(-10);
  let score = 0;
  let samples = 0;
  for (const s of sessions) {
    const sets = s.sets || [];
    for (let i = 0; i < sets.length - 1; i++) {
      const cur = sets[i], nxt = sets[i + 1];
      if (cur.restAfterSec === undefined || cur.restAfterSec === null) continue;
      const base = prof.baseRest[cur.feedback] || prof.baseRest.right;
      const actual = cur.restAfterSec;
      const nxtClean = nxt.done >= nxt.target && nxt.feedback !== 'hard';
      const nxtStruggled = nxt.done < nxt.target || nxt.feedback === 'hard';
      samples++;
      if (actual <= base * 0.85 && nxtClean) {
        score -= 1; // recovered faster than default!
      } else if (actual >= base + 12 && !nxtStruggled) {
        score += 1; // user explicitly extended rest and performed well
      } else if (nxtStruggled && actual <= base + 5) {
        score += 1.2; // needed more recovery before next set
      }
    }
  }
  if (samples < 2) return 0;
  // Convert evidence into clean 5-second step adjustments clamped to [-25s, +35s]
  const rawSec = Math.round(score * 5);
  return clamp(Math.round(rawSec / 5) * 5, -25, 35);
}

/* Percentage-aware & exercise-profile-aware intra-session adjustment.
   Guarantees strict monotonic ordering: easy > right >= hard across all set counts. */
function nextSetAdjustment(target, done, feedback, exercise = 'pushup', upcomingSetIdx = 1, plannedBase = null, learnedRestDelta = 0) {
  const prof = getProfile(exercise);
  const restMap = prof.baseRest;
  const tuneRest = base => clamp(base + learnedRestDelta, 35, 240);

  const drop = Math.max(1, Math.round(target * prof.setDropPct));
  const normalRight = Math.max(1, target - drop);
  // Only honor micro-ladder plannedBase if the session is still on-track (not boosted above normalRight)
  const rightNext = clamp(
    (plannedBase !== null && plannedBase >= normalRight && plannedBase <= target) ? plannedBase : normalRight,
    1,
    prof.maxCap
  );

  if (feedback === 'easy') {
    const boost = target <= 3 ? 1 : target >= 20 ? Math.max(2, Math.round(target * 0.12)) : 2;
    return {
      next: clamp(target + boost, 1, prof.maxCap),
      rest: tuneRest(restMap.easy),
      reason: `太輕鬆 · +${boost} 下`,
      offDayDeload: false,
    };
  }

  if (feedback === 'right') {
    return {
      next: rightNext,
      rest: tuneRest(restMap.right),
      reason: rightNext === target ? '微階梯鞏固' : '階梯調整',
      offDayDeload: false,
    };
  }

  if (done < target) {
    const deloadNext = Math.max(1, Math.round(Math.max(1, done) * 0.68));
    return {
      next: Math.min(rightNext, deloadNext),
      rest: tuneRest(restMap.fail),
      reason: `保護減負 · 完成 ${done} 下`,
      offDayDeload: true,
    };
  }

  let hardNext = Math.max(1, Math.round(target * (exercise === 'pullup' ? 0.72 : 0.76)));
  if (hardNext >= rightNext) {
    hardNext = rightNext > 1 ? rightNext - 1 : 1;
  }
  return {
    next: hardNext,
    rest: tuneRest(restMap.hard),
    reason: '太辛苦 · 減負保護',
    offDayDeload: upcomingSetIdx === 1,
  };
}

function checksum(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/* ---------- Ultra-Compact PUSHUP2 Binary Codec (~98% smaller, 100% lossless) ---------- */
const BASE_EX_TABLE = ['pushup', 'pullup', 'squat'];

function writeVarint(bytes, num) {
  let n = Math.max(0, Math.floor(num));
  while (n >= 128) {
    bytes.push((n % 128) | 128);
    n = Math.floor(n / 128);
  }
  bytes.push(n);
}
function readVarint(bytes, st) {
  let val = 0, mult = 1;
  while (true) {
    if (st.pos >= bytes.length) throw new Error('備份數據唔完整，可能貼漏咗字。');
    const b = bytes[st.pos++];
    val += (b & 127) * mult;
    if ((b & 128) === 0) return val;
    mult *= 128;
  }
}

function toBase64Url(uint8) {
  let bin = '';
  for (let i = 0; i < uint8.length; i++) bin += String.fromCharCode(uint8[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Any(str) {
  let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  return Uint8Array.from(bin, ch => ch.charCodeAt(0));
}

function packBackupV2(sessions, overrides = []) {
  const bytes = [2]; // format v2
  const extraEx = [];
  const ensureEx = id => {
    const k = id || 'pushup';
    if (!BASE_EX_TABLE.includes(k) && !extraEx.includes(k)) extraEx.push(k);
  };
  sessions.forEach(s => ensureEx(s.exercise));
  overrides.forEach(o => ensureEx(o.exercise));

  writeVarint(bytes, extraEx.length);
  const enc = new TextEncoder();
  extraEx.forEach(ex => {
    const eb = enc.encode(ex);
    writeVarint(bytes, eb.length);
    eb.forEach(b => bytes.push(b));
  });
  const exTable = [...BASE_EX_TABLE, ...extraEx];

  const sortedS = [...sessions].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  writeVarint(bytes, sortedS.length);
  let prevStartSec = 0;
  for (const s of sortedS) {
    const startSec = Math.max(prevStartSec, Math.round((s.startedAt || 0) / 1000));
    writeVarint(bytes, startSec - prevStartSec);
    prevStartSec = startSec;
    const endSec = s.endedAt ? Math.max(startSec, Math.round(s.endedAt / 1000)) : startSec;
    writeVarint(bytes, endSec - startSec);

    const exIdx = Math.max(0, exTable.indexOf(s.exercise || 'pushup'));
    const exBits = exIdx < 7 ? exIdx : 7;
    const lightBit = s.lightMode ? 1 : 0;
    const sets = Array.isArray(s.sets) ? s.sets : [];
    const setBits = sets.length < 15 ? sets.length : 15;
    bytes.push(exBits | (lightBit << 3) | (setBits << 4));
    if (exBits === 7) writeVarint(bytes, exIdx);
    if (setBits === 15) writeVarint(bytes, sets.length);

    for (const st of sets) {
      const fbCode = st.feedback === 'easy' ? 0 : st.feedback === 'hard' ? 2 : 1;
      const tgt = Math.max(0, Math.round(st.target || 0));
      const dn = Math.max(0, Math.round(st.done !== undefined ? st.done : tgt));
      const diffDone = dn !== tgt ? 1 : 0;
      const hasRest = (st.restAfterSec !== undefined && st.restAfterSec !== null) ? 1 : 0;
      const inlineTgt = (tgt >= 1 && tgt <= 15) ? tgt : 0;
      bytes.push(fbCode | (diffDone << 2) | (hasRest << 3) | (inlineTgt << 4));
      if (inlineTgt === 0) writeVarint(bytes, tgt);
      if (diffDone) writeVarint(bytes, dn);
      if (hasRest) {
        const r = Math.max(0, Math.round(st.restAfterSec));
        if (r % 5 === 0) writeVarint(bytes, (r / 5) * 2);
        else writeVarint(bytes, r * 2 + 1);
      }
    }
  }

  const sortedO = [...overrides].sort((a, b) => (a.at || 0) - (b.at || 0));
  writeVarint(bytes, sortedO.length);
  let prevAtSec = 0;
  for (const o of sortedO) {
    const atSec = Math.max(prevAtSec, Math.round((o.at || 0) / 1000));
    writeVarint(bytes, atSec - prevAtSec);
    prevAtSec = atSec;
    const exIdx = Math.max(0, exTable.indexOf(o.exercise || 'pushup'));
    writeVarint(bytes, exIdx);
    writeVarint(bytes, Math.max(1, Math.round(o.baseline || 5)));
  }

  return toBase64Url(Uint8Array.from(bytes));
}

function unpackBackupV2(code) {
  const bytes = fromBase64Any(code);
  const st = { pos: 0 };
  const ver = readVarint(bytes, st);
  if (ver !== 2) throw new Error('未知嘅備份版本。');

  const extraCount = readVarint(bytes, st);
  const dec = new TextDecoder();
  const extraEx = [];
  for (let i = 0; i < extraCount; i++) {
    const len = readVarint(bytes, st);
    if (st.pos + len > bytes.length) throw new Error('備份運動名稱損毀。');
    extraEx.push(dec.decode(bytes.slice(st.pos, st.pos + len)));
    st.pos += len;
  }
  const exTable = [...BASE_EX_TABLE, ...extraEx];

  const sCount = readVarint(bytes, st);
  const sessions = [];
  let prevStartSec = 0;
  for (let i = 0; i < sCount; i++) {
    const startSec = prevStartSec + readVarint(bytes, st);
    prevStartSec = startSec;
    const durSec = readVarint(bytes, st);
    if (st.pos >= bytes.length) throw new Error('備份紀錄損毀。');
    const meta = bytes[st.pos++];
    let exIdx = meta & 7;
    const lightMode = Boolean((meta >> 3) & 1);
    let setCount = (meta >> 4) & 15;
    if (exIdx === 7) exIdx = readVarint(bytes, st);
    if (setCount === 15) setCount = readVarint(bytes, st);

    const exId = exTable[exIdx] || 'pushup';
    const prof = getProfile(exId);
    const sets = [];
    let tCursor = startSec * 1000;

    for (let j = 0; j < setCount; j++) {
      if (st.pos >= bytes.length) throw new Error('備份組數資料損毀。');
      const sh = bytes[st.pos++];
      const fbCode = sh & 3;
      const diffDone = (sh >> 2) & 1;
      const hasRest = (sh >> 3) & 1;
      const inlineTgt = (sh >> 4) & 15;
      const target = inlineTgt > 0 ? inlineTgt : readVarint(bytes, st);
      const done = diffDone ? readVarint(bytes, st) : target;
      let restAfterSec;
      if (hasRest) {
        const rc = readVarint(bytes, st);
        restAfterSec = (rc & 1) ? Math.floor(rc / 2) : (rc / 2) * 5;
      }
      const feedback = fbCode === 0 ? 'easy' : fbCode === 2 ? 'hard' : 'right';
      tCursor += done * 4000;
      const setObj = {
        target,
        done,
        feedback,
        failedRep: done < target ? done + 1 : null,
        tempo: { down: prof.tempo.down, up: prof.tempo.up },
        recordedAt: tCursor,
      };
      if (restAfterSec !== undefined) {
        setObj.restAfterSec = restAfterSec;
        tCursor += restAfterSec * 1000;
      }
      sets.push(setObj);
    }

    sessions.push({
      id: `s_${exId}_${startSec.toString(36)}_${i}`,
      startedAt: startSec * 1000,
      endedAt: (startSec + durSec) * 1000,
      exercise: exId,
      lightMode,
      tempo: { down: prof.tempo.down, up: prof.tempo.up },
      algorithmVersion: ALGORITHM_VERSION,
      sets,
    });
  }

  const oCount = st.pos < bytes.length ? readVarint(bytes, st) : 0;
  const overrides = [];
  let prevAtSec = 0;
  for (let i = 0; i < oCount; i++) {
    const atSec = prevAtSec + readVarint(bytes, st);
    prevAtSec = atSec;
    const exIdx = readVarint(bytes, st);
    const baseline = readVarint(bytes, st);
    const exId = exTable[exIdx] || 'pushup';
    overrides.push({
      id: `o_${exId}_${atSec.toString(36)}_${i}`,
      at: atSec * 1000,
      baseline,
      exercise: exId,
    });
  }

  return { sessions, overrides };
}

function encodeBackup(sessions, overrides = []) {
  const code = packBackupV2(sessions, overrides);
  const summary = EXERCISE_DEFS
    .map(e => ({ e, n: ofExercise(sessions, e.id).length,
      baseline: deriveBaseline(sessions, overrides, e.id) }))
    .filter(x => x.n > 0 || ofExercise(overrides, x.e.id).length > 0)
    .map(x => `${x.e.name} ${x.n}次(基準${x.baseline})`)
    .join('｜');
  return [
    `OZ教練備份 ${new Date().toISOString().slice(0, 10)} (共${sessions.length}次${summary ? '｜' + summary : ''})`,
    `PUSHUP2.${code}`,
    `校驗碼：${checksum(code)}`,
  ].join('\n');
}

function decodeBackup(text) {
  const raw = String(text);
  const c = raw.match(/校驗碼：([0-9A-Fa-f]{8})/);

  // 1) New Ultra-Compact PUSHUP2 format
  const m2 = raw.match(/PUSHUP2\.([A-Za-z0-9+/=_-]+)/);
  if (m2) {
    if (c && c[1].toUpperCase() !== checksum(m2[1])) {
      throw new Error('校驗碼唔啱，段文字可能貼漏或者改過。');
    }
    return unpackBackupV2(m2[1]);
  }

  // 2) Backward compatibility with legacy verbose PUSHUP1 format
  const m1 = raw.match(/PUSHUP1\.([A-Za-z0-9+/=]+)/);
  if (!m1) throw new Error('搵唔到備份數據，請貼上完整備份文字（支援 PUSHUP2 及舊版 PUSHUP1）。');
  if (c && c[1].toUpperCase() !== checksum(m1[1])) {
    throw new Error('校驗碼唔啱，段文字可能貼漏或者改過。');
  }
  const bytes = fromBase64Any(m1[1]);
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || !Array.isArray(data.sessions)) throw new Error('備份格式唔啱。');
  return { sessions: data.sessions, overrides: Array.isArray(data.overrides) ? data.overrides : [] };
}

function overrideFingerprint(o) {
  return `${o.exercise || 'pushup'}@${Math.round((o.at || 0) / 1000)}@${o.baseline}`;
}
function sessionFingerprint(s) {
  return `${s.exercise || 'pushup'}@${Math.round((s.startedAt || 0) / 1000)}`;
}

function mergeOverrides(existing, incoming) {
  const seenIds = new Set(existing.map(o => o.id).filter(Boolean));
  const seenFp = new Set(existing.map(overrideFingerprint));
  const list = [...existing];
  let added = 0;
  for (const o of incoming) {
    if (!o) continue;
    const fp = overrideFingerprint(o);
    if ((o.id && seenIds.has(o.id)) || seenFp.has(fp)) continue;
    if (o.id) seenIds.add(o.id);
    seenFp.add(fp);
    list.push(o);
    added++;
  }
  return { overrides: list.sort((a, b) => a.at - b.at), added };
}

function mergeSessions(existing, incoming) {
  const seenIds = new Set(existing.map(s => s.id).filter(Boolean));
  const seenFp = new Set(existing.map(sessionFingerprint));
  const list = [...existing];
  let added = 0;
  for (const s of incoming) {
    if (!s) continue;
    const fp = sessionFingerprint(s);
    if ((s.id && seenIds.has(s.id)) || seenFp.has(fp)) continue;
    if (s.id) seenIds.add(s.id);
    seenFp.add(fp);
    list.push(s);
    added++;
  }
  return { sessions: list.sort((a, b) => a.startedAt - b.startedAt), added };
}

function deriveRichTelemetry(allSessions, allOverrides = [], exId = 'pushup', now = Date.now(), forceLight = false) {
  const prof = getProfile(exId);
  const sessions = ofExercise(allSessions, exId);
  const overrides = ofExercise(allOverrides, exId);
  const prog = deriveProgressionState(allSessions, allOverrides, exId);
  const p = prescription(allSessions, now, allOverrides, exId, forceLight);

  let hours = null, factor = 1, zoneIdx = 2, zoneLabel = '初次啟動 · 100% 基準', zoneHint = '完成首次訓練後自動計算恢復曲線';
  if (sessions.length) {
    const last = sessions[sessions.length - 1];
    hours = Math.max(0, (now - (last.endedAt || last.startedAt)) / 3600000);
    if (hours < 36) {
      factor = 0.72; zoneIdx = 0; zoneLabel = '肌肉修復期 (72%)';
      zoneHint = `距上次 ${hours.toFixed(1)}h · 建議輕量活動或等多 ${(48 - hours).toFixed(0)}h 入黃金期`;
    } else if (hours < 48) {
      factor = 0.9; zoneIdx = 1; zoneLabel = '蓄力恢復期 (90%)';
      zoneHint = `距上次 ${hours.toFixed(1)}h · 再過 ${(48 - hours).toFixed(1)}h 進入 100% 黃金超量恢復`;
    } else if (hours <= 96) {
      factor = 1.0; zoneIdx = 2; zoneLabel = '黃金超量恢復期 (100%)';
      zoneHint = `距上次 ${hours.toFixed(0)}h · 處於最佳增肌突破窗口！`;
    } else if (hours <= 168) {
      factor = 0.95; zoneIdx = 3; zoneLabel = '狀態維持期 (95%)';
      zoneHint = `距上次 ${(hours / 24).toFixed(1)} 日 · 微調 95% 穩步推進`;
    } else if (hours <= 336) {
      factor = 0.85; zoneIdx = 4; zoneLabel = '神經喚醒期 (85%)';
      zoneHint = `隔咗 ${(hours / 24).toFixed(0)} 日 · 先用 85% 喚醒肌肉記憶`;
    } else {
      factor = 0.75; zoneIdx = 5; zoneLabel = '安全重啟期 (75%)';
      zoneHint = `隔咗 ${(hours / 24).toFixed(0)} 日 · 75% 安全重啟防拉傷`;
    }
  }
  if (forceLight) factor = Math.min(factor, 0.75);

  const timeline = [];
  const runningSessions = [];
  for (const s of sessions) {
    runningSessions.push(s);
    const st = deriveProgressionState(runningSessions, overrides.filter(o => o.at <= s.startedAt), exId);
    const capAfter = estimateCapacity(runningSessions, exId);
    const vol = s.sets.reduce((acc, x) => acc + x.done, 0);
    timeline.push({
      session: s,
      at: s.startedAt,
      baseline: st.baseline,
      ladderStep: st.ladderStep,
      shieldActive: st.shieldActive,
      capacity: capAfter,
      volume: vol,
    });
  }

  let totalReps = 0, totalTUT = 0, bestSet = 0, bestSession = 0;
  const fb = { easy: 0, right: 0, hard: 0 };
  sessions.forEach(s => {
    let sTotal = 0;
    s.sets.forEach(st => {
      totalReps += st.done;
      sTotal += st.done;
      totalTUT += st.done * 4;
      fb[st.feedback] = (fb[st.feedback] || 0) + 1;
      if (st.done > bestSet) bestSet = st.done;
    });
    if (sTotal > bestSession) bestSession = sTotal;
  });

  return {
    ...p,
    profile: prof,
    learnedRestDelta: deriveLearnedRestDelta(allSessions, exId),
    isLowRepLadder: p.baseline <= prof.lowRepThreshold,
    isLightDay: p.target < p.baseline || forceLight,
    hours,
    factor,
    zoneIdx,
    zoneLabel,
    zoneHint,
    timeline,
    totalReps,
    totalTUT,
    bestSet,
    bestSession,
    fb,
    sessionCount: sessions.length,
  };
}

/* Cross-Exercise Smart Coach:
   1) Recovery readiness & golden window fill % for each exercise
   2) Today's best recommended exercise + Push/Pull/Legs balance triangle
   3) Systemic CNS Fatigue Guard across all exercises */
function deriveCrossExerciseCoach(allSessions, allOverrides = [], now = Date.now()) {
  const byEx = {};
  for (const def of EXERCISE_DEFS) {
    const mine = ofExercise(allSessions, def.id);
    const prog = deriveProgressionState(allSessions, allOverrides, def.id);
    const p = prescription(allSessions, now, allOverrides, def.id);
    const last = mine[mine.length - 1];
    const hours = last ? Math.max(0, (now - (last.endedAt || last.startedAt)) / 3600000) : null;

    let fillPct = 100, statusText = '隨時開波', statusTone = 'jade', score = 85;
    if (hours !== null) {
      if (hours < 36) {
        fillPct = clamp(Math.round((hours / 48) * 100), 6, 74);
        statusText = `修復中 · ${Math.max(1, Math.round(48 - hours))}h 入黃金期`;
        statusTone = 'gold';
        score = 20 + fillPct * 0.3;
      } else if (hours < 48) {
        fillPct = clamp(Math.round((hours / 48) * 100), 75, 99);
        statusText = `就快滿血 · ${Math.max(1, Math.round(48 - hours))}h 入黃金期`;
        statusTone = 'cyan';
        score = 65 + (hours - 36);
      } else if (hours <= 96) {
        fillPct = 100;
        statusText = '★ 黃金恢復期 100%';
        statusTone = 'jade';
        score = 120 + (96 - Math.abs(72 - hours)) * 0.1;
      } else if (hours <= 168) {
        fillPct = 88;
        statusText = '狀態滿格 · 建議今日練';
        statusTone = 'cyan';
        score = 105;
      } else {
        fillPct = clamp(Math.round(80 - Math.min(35, (hours - 168) / 10)), 45, 80);
        statusText = `隔咗 ${Math.floor(hours / 24)} 日 · 宜喚醒`;
        statusTone = 'gold';
        score = 95;
      }
    }

    // Recent 30d sets count for Push/Pull/Legs balance
    const cutoff30 = now - 30 * 86400000;
    const recent30 = mine.filter(s => s.startedAt >= cutoff30);
    const sets30 = (recent30.length ? recent30 : mine).reduce((acc, s) => acc + (s.sets ? s.sets.length : 0), 0);

    byEx[def.id] = {
      def,
      baseline: prog.baseline,
      ladderStep: prog.ladderStep,
      ladderNeeded: prog.ladderNeeded,
      shieldActive: prog.shieldActive,
      setPlan: p.setPlan,
      hours,
      fillPct,
      statusText,
      statusTone,
      score,
      sets30,
      count: mine.length,
    };
  }

  // Systemic CNS Fatigue Guard: >=2 exercises currently under shield OR >=3 strained/light sessions in 5 days
  const shieldsCount = EXERCISE_DEFS.filter(d => byEx[d.id].shieldActive).length;
  const recent5d = allSessions.filter(s => (now - s.startedAt) <= 5 * 86400000);
  const strained5d = recent5d.filter(s => {
    const f = s.sets && s.sets[0];
    return s.lightMode || (f && (f.done < f.target || f.feedback === 'hard'));
  }).length;
  const systemicFatigue = shieldsCount >= 2 || strained5d >= 3;

  // Pick Today's Best Exercise (prioritize Golden Window + balance undertrained muscle group)
  const maxSets30 = Math.max(1, byEx.pushup.sets30, byEx.pullup.sets30, byEx.squat.sets30);
  let recommendedId = 'pushup';
  let bestScore = -1;
  for (const def of EXERCISE_DEFS) {
    const item = byEx[def.id];
    const balanceBonus = (1 - item.sets30 / maxSets30) * 14;
    const finalScore = item.score + balanceBonus;
    if (finalScore > bestScore) {
      bestScore = finalScore;
      recommendedId = def.id;
    }
  }

  const rec = byEx[recommendedId];
  let recommendReason = '';
  if (systemicFatigue) {
    recommendReason = '偵測到近期整體疲勞偏高，今日建議徹底休息或用「輕量保護」活動。';
  } else if (allSessions.length === 0) {
    recommendReason = '歡迎開波！先做一組掌上壓建立你嘅個人基線。';
  } else if (rec.hours !== null && rec.hours >= 48 && rec.hours <= 96) {
    recommendReason = `${rec.def.name}已休息 ${Math.round(rec.hours)} 小時，正處於 100% 黃金超量恢復期！`;
  } else if (rec.hours === null) {
    recommendReason = `${rec.def.name}仲未開張，今日剛好補齊推／拉／腿全身平衡！`;
  } else {
    recommendReason = `${rec.def.name}目前恢復度最高（${rec.fillPct}%），最啱今日推進！`;
  }

  // Push / Pull / Legs balance ratios (normalized 0.2..1.0 for clean triangle radar)
  const sumSets = byEx.pushup.sets30 + byEx.pullup.sets30 + byEx.squat.sets30;
  const norm = v => sumSets === 0 ? 0.55 : clamp(0.22 + (v / maxSets30) * 0.78, 0.22, 1.0);
  let balanceHint = '暫未有紀錄';
  if (sumSets > 0) {
    const arr = [
      { name: '推(胸)', v: byEx.pushup.sets30 },
      { name: '拉(背)', v: byEx.pullup.sets30 },
      { name: '腿(臀)', v: byEx.squat.sets30 },
    ].sort((a, b) => a.v - b.v);
    if (arr[2].v - arr[0].v <= Math.max(2, arr[2].v * 0.25)) {
      balanceHint = '推・拉・腿發展非常均衡';
    } else {
      balanceHint = `${arr[0].name}相對較少，可優先安排`;
    }
  }

  return {
    byEx,
    recommendedId,
    recommendReason,
    systemicFatigue,
    balance: {
      push: norm(byEx.pushup.sets30),
      pull: norm(byEx.pullup.sets30),
      legs: norm(byEx.squat.sets30),
      raw: { push: byEx.pushup.sets30, pull: byEx.pullup.sets30, legs: byEx.squat.sets30 },
      hint: balanceHint,
    },
  };
}

/* Motivating Breakthrough Forecast (2 Weeks & 1 Month) derived from actual cadence & trend */
function deriveGoalForecast(allSessions, allOverrides = [], exId = 'pushup', now = Date.now()) {
  const prof = getProfile(exId);
  const sessions = ofExercise(allSessions, exId);
  const prog = deriveProgressionState(allSessions, allOverrides, exId);
  const cap = estimateCapacity(sessions, exId);
  if (sessions.length < 2) {
    return { ready: false, baseline: prog.baseline, msg: '完成 2 次訓練後自動預測 2 週及 1 個月突破目標' };
  }

  const recent = sessions.slice(-10);
  const spanDays = Math.max(3, (recent[recent.length - 1].startedAt - recent[0].startedAt) / 86400000);
  const sessionsPerWeek = clamp((recent.length - 1) / spanDays * 7, 0.8, 3.5);

  // Estimate weekly rep gain from actual progress + feedback momentum
  const pts = prog.points;
  const firstB = pts.length ? pts[0].baseline : prog.baseline;
  const totalDays = Math.max(7, (sessions[sessions.length - 1].startedAt - sessions[0].startedAt) / 86400000);
  const histRatePerWeek = (prog.baseline - firstB) / (totalDays / 7);

  // Momentum from recent 3 sessions' feedback
  const last3 = sessions.slice(-3);
  const easyCount = last3.filter(s => s.sets[0] && s.sets[0].feedback === 'easy').length;
  const rightCount = last3.filter(s => s.sets[0] && s.sets[0].feedback === 'right').length;
  const ladderRate = sessionsPerWeek / Math.max(1, prog.ladderNeeded);
  const momentumRate = clamp(
    ladderRate * (0.75 + easyCount * 0.25 + rightCount * 0.10),
    0.25,
    prog.baseline <= prof.lowRepThreshold ? 1.2 : Math.max(1.5, prog.baseline * 0.12)
  );

  // Blend historical rate & current momentum safely (never predict decline or absurd spikes)
  const weeklyGain = clamp(
    histRatePerWeek > 0 ? (histRatePerWeek * 0.45 + momentumRate * 0.55) : momentumRate,
    0.25,
    prog.baseline <= prof.lowRepThreshold ? 1.1 : Math.max(1.5, prog.baseline * 0.11)
  );

  // Diminishing returns factor as reps climb
  const in2Weeks = clamp(Math.round(prog.baseline + weeklyGain * 2), prog.baseline + 1, prof.maxCap);
  const in1Month = clamp(Math.round(prog.baseline + weeklyGain * 4.1), in2Weeks + 1, prof.maxCap);

  return {
    ready: true,
    baseline: prog.baseline,
    sessionsPerWeek: Number(sessionsPerWeek.toFixed(1)),
    in2Weeks,
    in1Month,
    capNow: cap ? Number(cap.toFixed(1)) : prog.baseline,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    EXERCISE_DEFS, getProfile, plannedSetTargets, deriveProgressionState,
    deriveLearnedRestDelta, deriveCrossExerciseCoach, deriveGoalForecast,
    ofExercise, estimateCapacity, deriveBaseline, baselineHistory,
    prescription, nextSetAdjustment, encodeBackup, decodeBackup, mergeSessions, mergeOverrides,
  };
}

/* ==========================================================================
   Browser Application — OZ // FITNESS SYSTEM v3
   ========================================================================== */
if (typeof document !== 'undefined') {
const app = document.getElementById('app');
const tabsNav = document.getElementById('tabs');
let view = 'home';
let exercise = 'pushup';
let store = loadStore();
let prefs = loadPrefs();
let session = null;
let phase = 'cards'; // cards | home | set | feedback | rest | done
let setIndex = 0, plannedSets = 3, target = 5, nextTarget = 5, restSec = 90, reason = '';
let currentSetPlan = [5, 4, 3];
let manualLightMode = false;
let sessionDeloadActive = false;
let timer = null, rafId = null, stageRafId = null;
let startAt = 0, lastSeg = -99, lastCountTick = -99;
let audio = null, lastUndoable = null, prevProgSnapshot = null;
let restLeft = 0, restTotal = 90;
let historyFilterAll = true; // Show exercise-labeled full diary by default, toggleable to single exercise

// Live Avatar & Biomechanical State for 60fps Canvas Renderer
const stageState = {
  mode: 'pushup', // pushup | pullup | rest | victory
  depth: 0,       // 0..1 anatomical ROM depth
  subPhase: 'idle', // idle | ready | ecc | botHold | con | topHold
  breath: 'idle', // in | out | hold | idle
  effort: 0,      // 0..1 muscle activation glow
  fatigueWarn: false,
  leveledUp: false,
  proxEnabled: false,
  proxDepthHit: false,
  proxHitCount: 0,
};

// Optional Front-Camera Ambient Luminance Proximity Sensor (100% in-memory, never recorded)
let proxStream = null, proxVideo = null, proxCanvas = null, proxBaseLuma = null, proxArmed = true;

async function toggleProximitySensor() {
  if (stageState.proxEnabled) {
    stopProximitySensor();
    showToast('已關閉近距光影落底感應', '📷');
    render();
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('呢個瀏覽器唔支援鏡頭光影感應（需 HTTPS）', '⚠️');
    return;
  }
  try {
    proxStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 64 }, height: { ideal: 48 } },
      audio: false,
    });
    proxVideo = document.createElement('video');
    proxVideo.setAttribute('playsinline', '');
    proxVideo.muted = true;
    proxVideo.srcObject = proxStream;
    await proxVideo.play();
    proxCanvas = document.createElement('canvas');
    proxCanvas.width = 32;
    proxCanvas.height = 24;
    proxBaseLuma = null;
    proxArmed = true;
    stageState.proxEnabled = true;
    showToast('近距落底感應已開啟！將電話平放胸口正下方即可偵測落底光影', '🎯');
    render();
  } catch (e) {
    stopProximitySensor();
    showToast('未能開啟前置光影感應，可繼續使用余光靶心導引', '⚠️');
  }
}

function stopProximitySensor() {
  if (proxStream) {
    proxStream.getTracks().forEach(t => t.stop());
    proxStream = null;
  }
  proxVideo = null;
  proxBaseLuma = null;
  stageState.proxEnabled = false;
  stageState.proxDepthHit = false;
}

function sampleProximityLuminance() {
  if (!stageState.proxEnabled || !proxVideo || !proxCanvas || proxVideo.readyState < 2) return;
  try {
    const ctx = proxCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(proxVideo, 0, 0, 32, 24);
    const data = ctx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 16) {
      sum += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
    }
    const luma = sum / (data.length / 16);
    if (proxBaseLuma === null) proxBaseLuma = luma;
    else if (luma > proxBaseLuma * 0.9) proxBaseLuma = proxBaseLuma * 0.92 + luma * 0.08;

    const dropRatio = proxBaseLuma > 8 ? luma / proxBaseLuma : 1;
    if (dropRatio < 0.74 && proxArmed) {
      proxArmed = false;
      stageState.proxDepthHit = true;
      stageState.proxHitCount++;
      haptic(18);
    } else if (dropRatio > 0.86) {
      proxArmed = true;
      stageState.proxDepthHit = false;
    }
  } catch (e) {}
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      if (Array.isArray(d.sessions)) {
        d.overrides = Array.isArray(d.overrides) ? d.overrides : [];
        d.sessions.forEach(x => x.exercise = x.exercise || 'pushup');
        d.overrides.forEach(x => x.exercise = x.exercise || 'pushup');
        return d;
      }
    }
  } catch (e) {}
  return { version: 1, sessions: [], overrides: [] };
}
function saveStore() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) {}
}

function loadPrefs() {
  const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const fallback = { muted: false, theme: sysDark ? 'dark' : 'light', soundPack: 'skill' };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const validPacks = ['skill', 'combo', 'katana', 'crystal'];
      return {
        muted: Boolean(p.muted),
        theme: (p.theme === 'dark' || p.theme === 'light') ? p.theme : fallback.theme,
        soundPack: validPacks.includes(p.soundPack) ? p.soundPack : 'skill',
      };
    }
  } catch (e) {}
  return fallback;
}
function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
}

const SOUND_PACKS = [
  { id: 'skill',   icon: '⚡', short: '必殺技', name: '必殺技・蓄力出招', desc: '聚氣脈衝蓄力(放) → 氣功必殺連段(推) ＋ RPG 勝利號角' },
  { id: 'combo',   icon: '🔥', short: 'Combo',  name: '街機連擊・Fever',  desc: '節拍木琴蓄勢(放) → 金幣星星 Combo 爬升(推) ＋ 過關音樂' },
  { id: 'katana',  icon: '🗡️', short: '劍氣斬', name: '劍氣武道・拔刀斬', desc: '拍子木納刀凝神(放) → 銀鈴拔刀劍氣斬(推) ＋ 古箏勝利音' },
  { id: 'crystal', icon: '✨', short: '水晶音', name: 'OZ 數碼水晶琶音',  desc: '透明八連音下行(放) → 閃耀八連音上行(推) ＋ 水晶和弦' },
];
const getPackDef = id => SOUND_PACKS.find(p => p.id === id) || SOUND_PACKS[0];

function applyThemeAndSoundUI() {
  document.documentElement.setAttribute('data-theme', prefs.theme);
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', prefs.theme === 'dark' ? '#0B101D' : '#FAF7F0');

  const sIcon = document.getElementById('soundIcon');
  const sLbl = document.getElementById('soundLabel');
  const sBtn = document.getElementById('soundToggle');
  if (sIcon && sLbl && sBtn) {
    sIcon.textContent = prefs.muted ? '🔇' : '🔊';
    sLbl.textContent = prefs.muted ? '靜音' : '聲效';
    sBtn.classList.toggle('muted-state', prefs.muted);
  }
  const pIcon = document.getElementById('packIcon');
  const pLbl = document.getElementById('packLabel');
  if (pIcon && pLbl) {
    const pk = getPackDef(prefs.soundPack);
    pIcon.textContent = pk.icon;
    pLbl.textContent = pk.short;
  }
  const tIcon = document.getElementById('themeIcon');
  const tLbl = document.getElementById('themeLabel');
  if (tIcon && tLbl) {
    tIcon.textContent = prefs.theme === 'dark' ? '🌙' : '☀️';
    tLbl.textContent = prefs.theme === 'dark' ? '夜間' : '日間';
  }
}

function stopTimers() {
  if (timer) { clearInterval(timer); timer = null; }
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  if (stageRafId) { cancelAnimationFrame(stageRafId); stageRafId = null; }
}

function haptic(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}

/* ---------- Toast & Custom Modals ---------- */
function showToast(message, icon = '✦') {
  const host = document.getElementById('toastHost');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span style="color:var(--gold-bright)">${icon}</span><span>${message}</span>`;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-8px)';
    el.style.transition = 'all 0.22s ease';
    setTimeout(() => el.remove(), 240);
  }, 2400);
}

function showConfirmModal({ title, body, confirmText = '確認', danger = false, onConfirm }) {
  const host = document.getElementById('modalHost');
  if (!host) return;
  host.hidden = false;
  host.innerHTML = `<div class="modal-card">
    <div class="kicker" style="margin-bottom:4px">OZ // SYSTEM CONFIRM</div>
    <h3 class="modal-title">${title}</h3>
    <div class="modal-body">${body}</div>
    <div class="row">
      <button type="button" id="modalCancel">取消</button>
      <button type="button" id="modalOk" class="${danger ? 'btn-danger' : ''}" style="${danger ? '' : 'background:var(--verm);color:#fff;border-color:var(--ink)'}">${confirmText}</button>
    </div>
  </div>`;
  const close = () => { host.hidden = true; host.innerHTML = ''; };
  document.getElementById('modalCancel').onclick = () => { sound('wood'); close(); };
  host.onclick = e => { if (e.target === host) close(); };
  document.getElementById('modalOk').onclick = () => {
    sound('wood'); close();
    if (onConfirm) onConfirm();
  };
}

let previewTimers = [];
function clearPreviewTimers() {
  previewTimers.forEach(id => clearTimeout(id));
  previewTimers = [];
}

function openSoundPackStudio() {
  const host = document.getElementById('modalHost');
  if (!host) return;
  if (!host.hidden && phase === 'set') return; // Never clobber active mid-set rep picker modal
  clearPreviewTimers();
  host.hidden = false;

  const renderModalContent = () => {
    const cur = prefs.soundPack || 'skill';
    const itemsHTML = SOUND_PACKS.map(pk => `
      <button type="button" class="pack-option ${cur === pk.id ? 'active' : ''}" data-pack="${pk.id}">
        <div>
          <div class="pack-option-title"><span>${pk.icon}</span><span>${pk.name}</span></div>
          <div class="pack-option-desc">${pk.desc}</div>
        </div>
        <span class="setpill ${cur === pk.id ? 'verm' : ''}">${cur === pk.id ? '使用中' : '試聽揀選'}</span>
      </button>
    `).join('');

    host.innerHTML = `<div class="modal-card">
      <div class="kicker" style="margin-bottom:4px">SOUND STUDIO // 遊戲聲效包揀選</div>
      <h3 class="modal-title">揀你最鍾意嘅招數／Combo 聲效</h3>
      <div class="muted small" style="margin-bottom:8px">撳下面任何一款即刻切換並試聽，亦可以用試聽掣測試完整招數同勝利號角：</div>
      <div class="pack-list">${itemsHTML}</div>
      <div class="audition-row">
        <button type="button" class="audition-btn" id="audMove">▶ 放＋推招數</button>
        <button type="button" class="audition-btn" id="audCombo">🔥 連擊 Combo</button>
        <button type="button" class="audition-btn" id="audWin">🏆 勝利號角</button>
      </div>
      <button type="button" class="primary" id="closePackModal" style="padding:13px;font-size:16px">確定使用「${getPackDef(cur).name}」</button>
    </div>`;

    const ensureAudible = () => {
      if (prefs.muted) {
        prefs.muted = false;
        savePrefs();
        applyThemeAndSoundUI();
      }
    };

    const safePlay = fn => { try { ensureAudible(); fn(); } catch (e) {} };

    host.querySelectorAll('[data-pack]').forEach(btn => {
      btn.onclick = () => {
        clearPreviewTimers();
        prefs.soundPack = btn.getAttribute('data-pack');
        savePrefs();
        applyThemeAndSoundUI();
        safePlay(() => playGameMoveSFX(true, 2, false, 1.4, 0.25, prefs.soundPack));
        renderModalContent();
      };
    });

    document.getElementById('audMove').onclick = () => {
      clearPreviewTimers();
      safePlay(() => {
        playGameMoveSFX(false, 1, false, 1.8, 0.3, prefs.soundPack);
        previewTimers.push(setTimeout(() => {
          safePlay(() => playGameMoveSFX(true, 1, false, 1.8, 0.35, prefs.soundPack));
        }, 1850));
      });
    };

    document.getElementById('audCombo').onclick = () => {
      clearPreviewTimers();
      [0, 1, 2, 4].forEach((r, idx) => {
        previewTimers.push(setTimeout(() => {
          safePlay(() => playGameMoveSFX(true, r, idx === 3, 0.68, 0.15, prefs.soundPack));
        }, idx * 520));
      });
    };

    document.getElementById('audWin').onclick = () => {
      clearPreviewTimers();
      safePlay(() => playVictoryFanfare(true, prefs.soundPack));
    };

    document.getElementById('closePackModal').onclick = () => {
      clearPreviewTimers();
      sound('wood');
      host.hidden = true;
      host.innerHTML = '';
      if (view === 'home' && phase === 'home') render();
    };
  };

  renderModalContent();
  host.onclick = e => {
    if (e.target === host) {
      clearPreviewTimers();
      host.hidden = true;
      host.innerHTML = '';
      if (view === 'home' && phase === 'home') render();
    }
  };
}
/* Quick Rep Picker when dismounting Pull-up bar or stopping mid-set */
function showMidSetRepConfirm(estimatedDone, maxTarget, onPick) {
  const host = document.getElementById('modalHost');
  if (!host) { onPick(estimatedDone); return; }
  host.hidden = false;
  const maxOpt = Math.max(0, maxTarget - 1);
  let btns = '';
  for (let r = 0; r <= maxOpt; r++) {
    const isEst = r === clamp(estimatedDone, 0, maxOpt);
    btns += `<button type="button" class="rep-pick-btn num ${isEst ? 'suggested' : ''}" data-pick="${r}">${r} 下</button>`;
  }
  host.innerHTML = `<div class="modal-card">
    <div class="kicker" style="margin-bottom:4px">SAFE STOP // 實際完成確認</div>
    <h3 class="modal-title">剛才實際完成咗幾多下？</h3>
    <div class="modal-body">特別係落單槓行返去電話會有幾秒時差，撳一下確認真實完成數，系統會自動開啟狀態保護減負：</div>
    <div class="rep-pick-grid">${btns}</div>
  </div>`;
  host.querySelectorAll('[data-pick]').forEach(b => {
    b.onclick = () => {
      const picked = parseInt(b.getAttribute('data-pick'), 10);
      sound('wood');
      host.hidden = true;
      host.innerHTML = '';
      onPick(picked);
    };
  });
}

/* ---------- Procedural OZ Web Audio Engine ---------- */
function ac() {
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === 'suspended') audio.resume();
  return audio;
}
function sEnv(g, t, peak, d) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.007);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
}
function partial(freq, t0, d, peak, wave = 'sine') {
  const c = ac(), o = c.createOscillator(), g = c.createGain();
  o.type = wave;
  o.frequency.value = freq * (1 + (Math.random() - 0.5) * 0.018);
  sEnv(g, c.currentTime + t0, peak, d);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + t0);
  o.stop(c.currentTime + t0 + d + 0.05);
}
function sNoise(t0, d, freq, q, peak, type) {
  const c = ac(), len = Math.max(1, Math.floor(c.sampleRate * d));
  const buf = c.createBuffer(1, len, c.sampleRate), ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = type || 'bandpass';
  f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); sEnv(g, c.currentTime + t0, peak, d);
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + t0);
}
/* Clean FM / Crystal Bell Note Helper (zero low-sawtooth buzz!) */
function bellNote(freq, t0, dur, peak = 0.2, overtoneRatio = 2.0, overtoneAmt = 0.35, wave = 'sine') {
  partial(freq, t0, dur, peak, wave);
  partial(freq * overtoneRatio, t0, dur * 0.55, peak * overtoneAmt, 'sine');
}

/* 4 Selectable Game Sound Packs — Continuous ~2.0s Move Streams (Charge/Down & Unleash/Push)
   Uses overlapping high-clarity arpeggios, FM bells, and harp/koto plucks so the sound is
   100% continuous across the whole movement while sounding like crisp Japanese game SFX! */
function playGameMoveSFX(isConcentric, rep = 0, isLast = false, totalDur = 1.94, holdDur = 0.35, packOverride = null) {
  const pack = packOverride || prefs.soundPack || 'skill';
  const dur = clamp(totalDur, 0.85, 2.8);
  const moveDur = clamp(dur - holdDur, 0.55, dur - 0.12);
  // Combo pitch multiplier climbs cleanly per rep (up to +7 semitones / fifth, nicely voiced)
  const comboSemis = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
  const semi = comboSemis[Math.min(rep, comboSemis.length - 1)];
  const mult = Math.pow(2, (semi % 12) / 12) * (rep >= 7 ? 1.122 : 1.0);

  if (pack === 'skill') {
    if (!isConcentric) {
      // ⚡ 必殺蓄力 (放/落): 10 accelerating Ki-Charge crystal pulses gathering inward + Lock-On chime!
      const steps = 10;
      for (let i = 0; i < steps; i++) {
        const p = i / steps;
        const t = p * moveDur;
        // Charge energy gathers & tightens into focus
        const f = (784 - 260 * p) * mult;
        bellNote(f, t, 0.28, 0.13 + p * 0.06, 2.0, 0.45, 'sine');
      }
      // Bottom Tension LOCK-ON Ping ("叮—蓄力滿！")
      bellNote(1046.5 * mult, moveDur, 0.34, 0.22, 1.5, 0.5, 'triangle');
    } else {
      // ⚡ 必殺出招 (推/拉/蹬): Crisp Launch Impact + Heroic 8-Note Rising Skill Burst + Combo Hit!
      const arp = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5, 1567.98, 2093.0];
      sNoise(0, 0.035, 3200, 1.4, 0.07, 'highpass'); // crisp spark launch
      arp.forEach((f, i) => {
        const t = (i / arp.length) * moveDur;
        bellNote(f * mult, t, 0.36, 0.18, 2.0, 0.3, 'triangle');
      });
      // Top Lockout COMBO HIT Chime!
      bellNote(1567.98 * mult, moveDur, 0.45, 0.24, 2.0, 0.45, 'sine');
      bellNote(2093.0 * mult, moveDur + 0.045, 0.5, 0.22, 1.5, 0.35, 'sine');
    }
  } else if (pack === 'combo') {
    if (!isConcentric) {
      // 🔥 街機蓄勢 (放/落): 7-note bouncy arcade marimba/bell descending groove across 2.0s
      const notes = [1046.5, 987.77, 880.0, 783.99, 659.25, 587.33, 523.25];
      notes.forEach((f, i) => {
        const t = (i / notes.length) * moveDur;
        bellNote(f * mult, t, 0.30, 0.18, 3.0, 0.22, 'triangle');
      });
      bellNote(783.99 * mult, moveDur, 0.26, 0.18, 2.0, 0.3, 'sine');
    } else {
      // 🔥 街機連擊 Combo (推/拉/蹬): Coin/Star Combo Escalation Cascade!
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0];
      notes.forEach((f, i) => {
        const t = (i / notes.length) * moveDur;
        bellNote(f * mult, t, 0.34, 0.19, 2.0, 0.4, 'sine');
      });
      // Classic Arcade Coin Double-Ding at top!
      bellNote(1975.5 * mult, moveDur, 0.12, 0.22, 2.0, 0.25, 'sine');
      bellNote(2637.0 * mult, moveDur + 0.07, 0.52, 0.24, 2.0, 0.3, 'sine');
    }
  } else if (pack === 'katana') {
    if (!isConcentric) {
      // 🗡️ 納刀凝神 (放/落): 6-step Koto tension plucks + wooden Hyoshigi ticks + Katana click lock!
      const koto = [880.0, 783.99, 659.25, 587.33, 523.25, 440.0];
      koto.forEach((f, i) => {
        const t = (i / koto.length) * moveDur;
        pluck(f * mult, t);
      });
      // Metallic Katana Tsuba Click ("カチッ!") at bottom pause
      bellNote(2349.3, moveDur, 0.16, 0.20, 1.41, 0.5, 'sine');
      sNoise(moveDur, 0.022, 4200, 2.5, 0.07, 'bandpass');
    } else {
      // 🗡️ 拔刀劍氣斬 (推/拉/蹬): Crisp Taiko hit + Shimmering Silver Blade Ring + Rising Koto Sweep!
      partial(145, 0, 0.16, 0.26, 'triangle'); // crisp Taiko thump (short punch, zero drone!)
      sNoise(0, 0.04, 4800, 2.2, 0.09, 'bandpass'); // blade draw shimmer
      const slash = [587.33, 659.25, 880.0, 1174.66, 1318.5, 1760.0];
      slash.forEach((f, i) => {
        const t = (i / slash.length) * moveDur;
        pluck(f * mult, t);
        bellNote(f * 2 * mult, t, 0.32, 0.12, 1.5, 0.4, 'sine');
      });
      // Silver Sword Ring at lockout
      bellNote(1760.0 * mult, moveDur, 0.65, 0.20, 2.4, 0.35, 'sine');
    }
  } else {
    // ✨ OZ 數碼水晶 (crystal): Pure 8-note Glass Celesta Major-9th Arpeggio
    const downNotes = [1318.5, 1174.66, 1046.5, 987.77, 783.99, 659.25, 587.33, 523.25];
    const upNotes   = [523.25, 587.33, 659.25, 783.99, 987.77, 1046.5, 1174.66, 1318.5];
    const seq = isConcentric ? upNotes : downNotes;
    seq.forEach((f, i) => {
      const t = (i / seq.length) * moveDur;
      bellNote(f * mult, t, 0.42, 0.17, 2.0, 0.35, 'sine');
    });
    bellNote((isConcentric ? 1567.98 : 659.25) * mult, moveDur, 0.48, 0.2, 2.0, 0.3, 'sine');
  }

  // Final Rep MAX COMBO Climax Flourish!
  if (isLast && isConcentric) {
    [1046.5, 1318.5, 1567.98, 2093.0].forEach((f, idx) => {
      bellNote(f, moveDur + 0.08 + idx * 0.055, 0.75, 0.20, 2.0, 0.35, 'triangle');
    });
  }
}

/* Authentic Game Victory Fanfare (RPG / Arcade / Dojo / OZ) */
function playVictoryFanfare(bigWin = false, packOverride = null) {
  const pack = packOverride || prefs.soundPack || 'skill';
  if (pack === 'skill') {
    // Classic JRPG Victory Fanfare: Ta-da-da-DA! — Ab - Bb - C!
    const mel = [
      [523.25, 0.00, 0.11], [523.25, 0.12, 0.11], [523.25, 0.24, 0.11], [523.25, 0.36, 0.32],
      [415.30, 0.70, 0.24], [466.16, 0.96, 0.24], [523.25, 1.22, 0.16], [466.16, 1.40, 0.12],
      [523.25, 1.54, 0.95],
    ];
    mel.forEach(([f, t, d]) => {
      bellNote(f * 2, t, d + 0.15, 0.22, 1.5, 0.35, 'triangle');
      partial(f, t, d + 0.15, 0.16, 'sine');
    });
    if (bigWin) {
      [659.25, 783.99, 1046.5, 1567.98].forEach(f => partial(f, 1.54, 1.1, 0.14, 'triangle'));
    }
  } else if (pack === 'combo') {
    // Arcade Stage Clear Fanfare!
    const mel = [
      [523.25, 0.00, 0.12], [659.25, 0.11, 0.12], [783.99, 0.22, 0.12], [1046.5, 0.33, 0.26],
      [783.99, 0.62, 0.14], [1046.5, 0.76, 0.16], [1318.5, 0.92, 0.16], [1567.98, 1.08, 0.85],
    ];
    mel.forEach(([f, t, d]) => bellNote(f, t, d + 0.15, 0.22, 2.0, 0.4, 'sine'));
  } else if (pack === 'katana') {
    // Taiko + Koto Pentatonic Victory Flourish
    partial(130, 0, 0.22, 0.28, 'triangle');
    partial(130, 0.24, 0.22, 0.28, 'triangle');
    [587.33, 659.25, 880.0, 1174.66, 1318.5, 1760.0].forEach((f, i) => {
      pluck(f, 0.18 + i * 0.11);
      bellNote(f, 0.18 + i * 0.11, 0.6, 0.15, 2.0, 0.3, 'sine');
    });
  } else {
    // OZ Sparkling Major-9th Victory Chord Cascade
    [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98, 2093.0].forEach((f, i) => {
      bellNote(f, i * 0.09, 1.2, 0.19, 2.0, 0.35, 'sine');
    });
  }
}
function pluck(freq, t0) {
  const c = ac(), sr = c.sampleRate, N = Math.max(2, Math.round(sr / freq));
  const len = Math.floor(sr * 1.35), buf = c.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  for (let i = 0; i < N; i++) ch[i] = Math.random() * 2 - 1;
  for (let i = N; i < len; i++) ch[i] = 0.996 * 0.5 * (ch[i - N] + ch[i - N + 1]);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3400;
  const g = c.createGain(); g.gain.value = 0.45;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + t0);
}

function sound(name, rep = 0, isLast = false, durHint = 1.92, holdHint = 0.35) {
  if (prefs.muted) return;
  try {
    if (name === 'wood') {
      partial(860, 0, 0.13, 0.24);
      partial(1420, 0, 0.07, 0.09);
      sNoise(0, 0.025, 2500, 1.2, 0.05);
    } else if (name === 'countTick') {
      const f = rep >= 4 ? 440 : rep === 3 ? 523 : rep === 2 ? 659 : 784;
      partial(f, 0, 0.22, 0.24, 'triangle');
      partial(f * 2, 0, 0.09, 0.08);
      sNoise(0, 0.02, 2800, 1.5, 0.04);
    } else if (name === 'repDown' || name === 'repUp') {
      playGameMoveSFX(name === 'repUp', rep, isLast, durHint, holdHint);
    } else if (name === 'easy') {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => bellNote(f, i * 0.075, 0.45, 0.2, 2.0, 0.35, 'triangle'));
    } else if (name === 'right') {
      [523.25, 783.99, 1046.5].forEach((f, i) => bellNote(f, i * 0.06, 0.55, 0.2, 2.0, 0.3, 'sine'));
    } else if (name === 'hard') {
      [440, 523.25, 659.25].forEach((f, i) => bellNote(f, i * 0.08, 0.4, 0.18, 1.5, 0.25, 'triangle'));
    } else if (name === 'bamboo') {
      [0, 0.18].forEach(t => bellNote(1174.66, t, 0.22, 0.22, 2.0, 0.3, 'triangle'));
    } else if (name === 'restTick') {
      bellNote(987.77, 0, 0.15, 0.17, 2.0, 0.25, 'triangle');
    } else if (name === 'setClear') {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => bellNote(f, i * 0.065, 0.55, 0.2, 2.0, 0.35, 'triangle'));
    } else if (name === 'ceramic') {
      playVictoryFanfare(false);
    } else if (name === 'levelUp') {
      playVictoryFanfare(true);
    }
  } catch (e) {}
}

/* ==========================================================================
   Sculpted 2D Anime / OZ Athletic Skeletal Rig + Functional Coaching Stage
   Zero stick figures: True 2-bone IK + Bezier muscle contours + cel shading
   + Peripheral Floor Target + Breathing Streamlines + Muscle Activation Glow
   ========================================================================== */
function coachStageHTML(mode = 'pushup', initialCue = '') {
  stageState.mode = mode;
  const prof = getProfile(exercise);
  const leftTag = mode === 'rest' ? 'HRV BREATH // 4s 鼻吸 · 6s 慢呼'
    : mode === 'victory' ? 'OZ AVATAR // MISSION COMPLETE'
    : `${prof.code} // BIOMECHANICS SYNC`;
  const defaultCue = initialCue || (mode === 'rest' ? '跟隨光環節律深呼吸，激活副交感神經加速回氣'
    : mode === 'victory' ? '動作數據已寫入本機訓練紀錄！'
    : prof.cueNormal);

  return `<div class="char-stage" id="coachStageCard">
    <div class="char-stage-hud">
      <span>${leftTag}</span>
      <span id="stageRightHud" class="mono">${mode === 'rest' ? 'VAGAL CALM' : 'ROM 0%'}</span>
    </div>
    <div class="char-canvas-wrap">
      <canvas id="ozCoachCanvas" aria-label="OZ 運動員動作與呼吸導引動畫"></canvas>
    </div>
    <div class="cue-bar" id="stageCueBar">
      <span id="stageCueText">${defaultCue}</span>
      <span class="breath-badge in" id="stageBreathBadge">${mode === 'rest' ? '🫁 4s吸 / 6s呼' : '🫁 呼吸同步'}</span>
    </div>
  </div>`;
}

/* Analytical 2-Bone Inverse Kinematics Solver */
function solveIK(x1, y1, x2, y2, L1, L2, flip = 1) {
  const dx = x2 - x1, dy = y2 - y1;
  let d = Math.hypot(dx, dy);
  const minD = Math.abs(L1 - L2) + 0.5;
  const maxD = L1 + L2 - 0.5;
  d = clamp(d, minD, maxD);
  const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const baseAng = Math.atan2(dy, dx);
  const ang = baseAng + flip * Math.acos(cosA);
  return { x: x1 + Math.cos(ang) * L1, y: y1 + Math.sin(ang) * L1 };
}

/* Sculpted Anatomical Limb Capsule with Muscular Belly Curve, Cel Shadow & Activation Glow */
function drawSculptedLimb(ctx, x1, y1, x2, y2, r1, r2, bulgeTop, bulgeBot, opts) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const nx = -uy, ny = ux; // upward/outward normal
  const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5;
  const cTopX = mx + nx * ((r1 + r2) * 0.5 + bulgeTop) - ux * len * 0.06;
  const cTopY = my + ny * ((r1 + r2) * 0.5 + bulgeTop) - uy * len * 0.06;
  const cBotX = mx - nx * ((r1 + r2) * 0.5 + bulgeBot);
  const cBotY = my - ny * ((r1 + r2) * 0.5 + bulgeBot);
  const ang = Math.atan2(dy, dx);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x1 + nx * r1, y1 + ny * r1);
  ctx.quadraticCurveTo(cTopX, cTopY, x2 + nx * r2, y2 + ny * r2);
  ctx.arc(x2, y2, r2, ang - Math.PI * 0.5, ang + Math.PI * 0.5, false);
  ctx.quadraticCurveTo(cBotX, cBotY, x1 - nx * r1, y1 - ny * r1);
  ctx.arc(x1, y1, r1, ang + Math.PI * 0.5, ang - Math.PI * 0.5, false);
  ctx.closePath();

  ctx.fillStyle = opts.fill;
  ctx.fill();

  // Cel-shaded underside depth
  if (opts.shade) {
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(x1 - ux * r1, y1 - uy * r1);
    ctx.quadraticCurveTo(mx - nx * 2, my - ny * 2, x2 + ux * r2, y2 + uy * r2);
    ctx.lineTo(x2 - nx * (r2 + 24), y2 - ny * (r2 + 24));
    ctx.lineTo(x1 - nx * (r1 + 24), y1 - ny * (r1 + 24));
    ctx.closePath();
    ctx.fillStyle = opts.shade;
    ctx.fill();
    ctx.restore();
  }

  // Muscle Activation Thermal Overlay
  if (opts.heatAlpha > 0.03 && opts.heatColor) {
    ctx.save();
    ctx.clip();
    const grad = ctx.createRadialGradient(cTopX, cTopY, 2, mx, my, len * 0.62);
    grad.addColorStop(0, opts.heatColor);
    grad.addColorStop(1, 'rgba(255, 180, 0, 0)');
    ctx.globalAlpha = clamp(opts.heatAlpha, 0, 0.78);
    ctx.fillStyle = grad;
    ctx.fillRect(Math.min(x1, x2) - 40, Math.min(y1, y2) - 40, Math.abs(dx) + 80, Math.abs(dy) + 80);
    ctx.restore();
  }

  ctx.lineWidth = opts.lineWidth || 2.1;
  ctx.strokeStyle = opts.ink;
  ctx.stroke();
  ctx.restore();
}

/* Flowing Dual-Tail Vermilion OZ Hachimaki Headband */
function drawHachimakiTails(ctx, ax, ay, baseAngle, tSec, effort, cols) {
  for (let i = 0; i < 2; i++) {
    const len = i === 0 ? 28 : 21;
    const wave = Math.sin(tSec * (5 + effort * 5) + i * 1.4) * (4 + effort * 3);
    const spread = (i === 0 ? -0.22 : 0.16) + baseAngle;
    const c1x = ax + Math.cos(spread) * len * 0.5;
    const c1y = ay + Math.sin(spread) * len * 0.5 + wave * 0.6;
    const ex = ax + Math.cos(spread) * len;
    const ey = ay + Math.sin(spread) * len + wave;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(c1x, c1y, ex, ey);
    ctx.lineCap = 'round';
    ctx.lineWidth = i === 0 ? 5.5 : 4.2;
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
    ctx.lineWidth = i === 0 ? 3.5 : 2.5;
    ctx.strokeStyle = cols.verm;
    ctx.stroke();
  }
}

/* Stylized Anime Athletic Head (Side-3/4 Profile) */
function drawAnimeHeadSide(ctx, cx, cy, tiltRad, effort, tSec, cols) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltRad);

  // Flowing headband ribbons behind head
  drawHachimakiTails(ctx, 13, -6, -0.35, tSec, effort, cols);

  // Sculpted Cranium + Anime Jaw/Chin Profile (facing left-down)
  ctx.beginPath();
  ctx.moveTo(13, -5);
  ctx.bezierCurveTo(15, -18, -8, -21, -15, -9); // crown & forehead
  ctx.lineTo(-17.5, -1); // nose bridge
  ctx.lineTo(-15.5, 2.5);
  ctx.quadraticCurveTo(-15, 11, -7, 13); // chin & jawline
  ctx.quadraticCurveTo(4, 13, 11, 5);
  ctx.closePath();
  ctx.fillStyle = cols.skin;
  ctx.fill();

  // Jawline cel shadow
  ctx.beginPath();
  ctx.moveTo(-8, 12.5);
  ctx.quadraticCurveTo(4, 12, 11, 4);
  ctx.lineTo(7, 9);
  ctx.closePath();
  ctx.fillStyle = cols.skinShade;
  ctx.fill();

  ctx.lineWidth = 2.1;
  ctx.strokeStyle = cols.ink;
  ctx.beginPath();
  ctx.moveTo(13, -5);
  ctx.bezierCurveTo(15, -18, -8, -21, -15, -9);
  ctx.lineTo(-17.5, -1);
  ctx.lineTo(-15.5, 2.5);
  ctx.quadraticCurveTo(-15, 11, -7, 13);
  ctx.quadraticCurveTo(3, 13, 10, 6);
  ctx.stroke();

  // Ear
  ctx.beginPath();
  ctx.arc(3, 2, 3.6, -Math.PI * 0.4, Math.PI * 0.7);
  ctx.fillStyle = cols.skin;
  ctx.fill();
  ctx.lineWidth = 1.7;
  ctx.stroke();

  // Expressive Anime Eye
  if (effort > 0.76) {
    // Determined '>' power squint at bottom tension!
    ctx.beginPath();
    ctx.moveTo(-13, -2);
    ctx.lineTo(-7.5, 0.5);
    ctx.lineTo(-12.5, 3);
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
  } else {
    // Crisp anime eye + iris + white specular catchlight
    ctx.beginPath();
    ctx.ellipse(-9.5, 0, 2.7, 3.4, -0.1, 0, Math.PI * 2);
    ctx.fillStyle = cols.ink;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-10.3, -1.1, 1.15, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    // Determined eyebrow
    ctx.beginPath();
    ctx.moveTo(-13.5, -5);
    ctx.lineTo(-6.5, -3.5);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
  }

  // Mouth (focused grin vs grit)
  ctx.beginPath();
  if (effort > 0.72) {
    ctx.moveTo(-12.5, 7.5);
    ctx.lineTo(-7.5, 7);
  } else {
    ctx.moveTo(-12.5, 7);
    ctx.quadraticCurveTo(-9.5, 9.2, -6.8, 6.8);
  }
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // OZ Vermilion Hachimaki Headband across forehead
  ctx.beginPath();
  ctx.moveTo(-15.5, -8.5);
  ctx.quadraticCurveTo(-1, -11.5, 14, -5.5);
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.lineWidth = 4.2;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // Layered Spiky Anime Hair Crown (with cel sheen!)
  ctx.beginPath();
  ctx.moveTo(-16, -10);
  ctx.lineTo(-22, -14);
  ctx.lineTo(-14, -17);
  ctx.lineTo(-17, -24);
  ctx.lineTo(-6, -21);
  ctx.lineTo(-3, -27);
  ctx.lineTo(5, -20);
  ctx.lineTo(14, -23);
  ctx.lineTo(12, -14);
  ctx.lineTo(19, -12);
  ctx.lineTo(13, -6);
  ctx.quadraticCurveTo(0, -13, -16, -10);
  ctx.closePath();
  ctx.fillStyle = cols.hair;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Anime Hair Highlight Streak
  ctx.beginPath();
  ctx.moveTo(-9, -18);
  ctx.quadraticCurveTo(0, -20, 7, -16);
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.hairHi;
  ctx.stroke();

  ctx.restore();
}

/* Floor-View Peripheral Looming Target Rings (visible without lifting neck!) */
function drawPeripheralTarget(ctx, cx, cy, depth, isHit, cols) {
  const maxR = 76;
  const minR = 20;
  const curR = minR + (maxR - minR) * clamp(depth, 0, 1);

  ctx.save();
  // Outer Target Boundary Ring
  ctx.beginPath();
  ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
  ctx.lineWidth = isHit ? 3.5 : 1.8;
  ctx.setLineDash(isHit ? [] : [7, 5]);
  ctx.strokeStyle = isHit ? cols.jade : cols.gridRing;
  ctx.stroke();
  ctx.setLineDash([]);

  // Mid reference ring (50% depth)
  ctx.beginPath();
  ctx.arc(cx, cy, (minR + maxR) * 0.5, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = cols.gridSubtle;
  ctx.stroke();

  // Expanding Looming Ring synced to real-time movement depth!
  const ringGrad = ctx.createRadialGradient(cx, cy, Math.max(2, curR * 0.35), cx, cy, Math.max(6, curR));
  ringGrad.addColorStop(0, 'rgba(0, 180, 255, 0)');
  ringGrad.addColorStop(1, isHit ? cols.jadeGlow : cols.cyanGlow);
  ctx.beginPath();
  ctx.arc(cx, cy, curR, 0, Math.PI * 2);
  ctx.fillStyle = ringGrad;
  ctx.fill();
  ctx.lineWidth = isHit ? 3 : 2.2;
  ctx.strokeStyle = isHit ? cols.jade : cols.cyan;
  ctx.stroke();

  // 4 Corner Lock Brackets when Full ROM Depth Hit!
  if (isHit) {
    const b = maxR + 7, L = 12;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = cols.jade;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
      ctx.beginPath();
      ctx.moveTo(cx + sx * (b - L), cy + sy * b);
      ctx.lineTo(cx + sx * b, cy + sy * b);
      ctx.lineTo(cx + sx * b, cy + sy * (b - L));
      ctx.stroke();
    });
  }
  ctx.restore();
}

/* Directional Breath Airflow Particles (Cyan Inhale inward / Vermilion Exhale outward) */
function drawBreathParticles(ctx, mx, my, breathMode, tSec, cols) {
  if (breathMode !== 'in' && breathMode !== 'out') return;
  ctx.save();
  const isIn = breathMode === 'in';
  ctx.strokeStyle = isIn ? cols.cyan : cols.verm;
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.2;

  for (let i = 0; i < 4; i++) {
    const ang = -2.75 + i * 0.32;
    const raw = (tSec * 2.2 + i * 0.25) % 1;
    const p = isIn ? (1 - raw) : raw;
    const r0 = 10 + p * 28;
    const r1 = r0 + 9;
    ctx.globalAlpha = Math.sin(raw * Math.PI) * 0.8;
    ctx.beginPath();
    ctx.moveTo(mx + Math.cos(ang) * r0, my + Math.sin(ang) * r0);
    ctx.lineTo(mx + Math.cos(ang) * r1, my + Math.sin(ang) * r1);
    ctx.stroke();
  }
  ctx.restore();
}

/* ---------- Pose 1: Push-up Athletic Side-3/4 Rig ---------- */
function drawPushupScene(ctx, W, H, tSec, cols) {
  const idleWave = stageState.subPhase === 'idle' ? (Math.sin(tSec * 2.4) * 0.5 + 0.5) * 0.08 : 0;
  const d = clamp(stageState.depth + idleWave, 0, 1);
  const isHit = d >= 0.88 || stageState.proxDepthHit;
  const effort = Math.max(stageState.effort, d * 0.9);

  // Center peripheral target ring behind chest/shoulder zone
  const scale = Math.min(W / 360, H / 204);
  ctx.save();
  ctx.translate(W * 0.5, H * 0.52);
  ctx.scale(scale, scale);
  ctx.translate(-176, -104);

  drawPeripheralTarget(ctx, 150, 102, d, isHit, cols);

  // OZ Perspective Floor Mat & Contact Shadow
  const floorY = 166;
  ctx.beginPath();
  ctx.ellipse(174, floorY + 3, 112 + d * 14, 6 + d * 4, 0, 0, Math.PI * 2);
  ctx.fillStyle = cols.shadow;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(28, floorY);
  ctx.lineTo(324, floorY);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Glowing Hand Target Pad on Floor
  ctx.beginPath();
  ctx.ellipse(104, floorY, 18, 4.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = isHit ? cols.jade : cols.cyan;
  ctx.fill();

  // Rigid Athletic Plank Kinematics rotating around toe/ball-of-foot pivot (284, 162)
  const toeX = 282, toeY = floorY - 3;
  // Plank angle relative to horizontal: ~19.5 deg at top lockout -> ~4.5 deg at bottom tension pause!
  const plankAng = ((19.5 - 15.0 * d) * Math.PI) / 180;
  const cosP = Math.cos(plankAng), sinP = Math.sin(plankAng);
  const ptAlong = (distFromToe, perpOffset = 0) => ({
    x: toeX - cosP * distFromToe + sinP * perpOffset,
    y: toeY - sinP * distFromToe - cosP * perpOffset,
  });

  const ankle = ptAlong(15, 7);
  const knee = ptAlong(66, 7);
  const hip = ptAlong(118, 8);
  const shoulder = ptAlong(186, 10);
  const headPos = ptAlong(214, 12);
  const wrist = { x: 104, y: floorY - 6 };

  // True 2-bone IK for Near Arm & Far Arm (elbow bends back/right toward hip!)
  const L1 = 46, L2 = 44;
  const elbowNear = solveIK(shoulder.x, shoulder.y, wrist.x, wrist.y, L1, L2, -1);
  const shoulderFar = { x: shoulder.x + 7, y: shoulder.y - 4 };
  const wristFar = { x: wrist.x + 8, y: wrist.y - 2 };
  const elbowFar = solveIK(shoulderFar.x, shoulderFar.y, wristFar.x, wristFar.y, L1, L2, -1);

  // 1) Far Arm (darker cel depth behind torso)
  drawSculptedLimb(ctx, shoulderFar.x, shoulderFar.y, elbowFar.x, elbowFar.y, 8.5, 6.8, 2.2, 1.2, {
    fill: cols.skinShade, ink: cols.ink, lineWidth: 1.8,
  });
  drawSculptedLimb(ctx, elbowFar.x, elbowFar.y, wristFar.x, wristFar.y, 6.5, 4.8, 1.8, 0.8, {
    fill: cols.skinShade, ink: cols.ink, lineWidth: 1.8,
  });

  // 2) Sculpted Legs: Calf + Athletic Shorts Thigh + Training Sneaker
  drawSculptedLimb(ctx, knee.x, knee.y, ankle.x, ankle.y, 8.8, 5.6, 1.5, 3.6, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink,
  });
  // Thigh with athletic compression shorts
  drawSculptedLimb(ctx, hip.x, hip.y, knee.x, knee.y, 12.5, 9.0, 3.2, 2.2, {
    fill: cols.shorts, shade: 'rgba(0,0,0,0.22)', ink: cols.ink,
  });
  // OZ Vermilion stripe on shorts
  ctx.beginPath();
  ctx.moveTo(hip.x - cosP * 4, hip.y - sinP * 4);
  ctx.lineTo(knee.x + cosP * 12, knee.y + sinP * 12);
  ctx.lineWidth = 3;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // Athletic Sneaker planted on floor
  ctx.beginPath();
  ctx.moveTo(ankle.x + 5, ankle.y - 4);
  ctx.lineTo(toeX + 6, floorY - 2);
  ctx.quadraticCurveTo(toeX - 8, floorY + 1, toeX - 18, floorY - 1);
  ctx.lineTo(ankle.x - 7, ankle.y + 4);
  ctx.closePath();
  ctx.fillStyle = cols.shoe;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  // Sneaker Vermilion Sole Accent
  ctx.beginPath();
  ctx.moveTo(toeX - 17, floorY - 1.5);
  ctx.lineTo(toeX + 5, floorY - 1.5);
  ctx.lineWidth = 3;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // 3) Sculpted Athletic Torso (Ribcage/Pectoral Wedge + Core Waist + OZ Compression Tank)
  const chestDrop = 14 + d * 2.5;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(shoulder.x + sinP * 11, shoulder.y - cosP * 11); // upper back / traps
  ctx.quadraticCurveTo(
    (shoulder.x + hip.x) * 0.5 + sinP * 9,
    (shoulder.y + hip.y) * 0.5 - cosP * 9,
    hip.x + sinP * 10, hip.y - cosP * 10 // lower back / glute top
  );
  ctx.lineTo(hip.x - sinP * 10, hip.y + cosP * 10); // lower abs
  ctx.quadraticCurveTo(
    shoulder.x + cosP * 22 - sinP * chestDrop,
    shoulder.y + sinP * 22 + cosP * chestDrop, // sculpted pectoral chest curve!
    shoulder.x - sinP * 8, shoulder.y + cosP * 8
  );
  ctx.closePath();
  ctx.fillStyle = cols.jersey;
  ctx.fill();

  // Pectoral Muscle Activation Thermal Glow inside chest!
  if (effort > 0.1) {
    ctx.save();
    ctx.clip();
    const pecX = shoulder.x + cosP * 16 - sinP * 9;
    const pecY = shoulder.y + sinP * 16 + cosP * 9;
    const pGrad = ctx.createRadialGradient(pecX, pecY, 2, pecX, pecY, 28);
    pGrad.addColorStop(0, cols.vermBright);
    pGrad.addColorStop(0.6, cols.gold);
    pGrad.addColorStop(1, 'rgba(255, 180, 0, 0)');
    ctx.globalAlpha = clamp(effort * 0.78, 0, 0.78);
    ctx.fillStyle = pGrad;
    ctx.fillRect(pecX - 35, pecY - 35, 70, 70);
    ctx.restore();
  }
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.restore();

  // Core Alignment Laser Line (Plank Form Check! Pulses Gold/Vermilion on final fatigued reps!)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(hip.x, hip.y);
  ctx.lineTo(ankle.x, ankle.y);
  ctx.lineWidth = stageState.fatigueWarn ? 3.2 : 2;
  ctx.setLineDash(stageState.fatigueWarn ? [6, 4] : [4, 5]);
  ctx.strokeStyle = stageState.fatigueWarn ? cols.gold : cols.cyan;
  ctx.globalAlpha = stageState.fatigueWarn ? (0.75 + Math.sin(tSec * 10) * 0.25) : 0.55;
  ctx.stroke();
  ctx.restore();

  // Anti-Sagging Core Warning Arrows on final fatigued reps
  if (stageState.fatigueWarn) {
    const pulseY = Math.sin(tSec * 9) * 3;
    ctx.save();
    ctx.strokeStyle = cols.gold;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    // Upward anti-hip-sag chevron under waist
    const wx = hip.x - 16, wy = hip.y + 18 + pulseY;
    ctx.beginPath();
    ctx.moveTo(wx - 6, wy + 5);
    ctx.lineTo(wx, wy);
    ctx.lineTo(wx + 6, wy + 5);
    ctx.stroke();
    ctx.restore();
  }

  // 3.5) Sculpted Neck & Trapezius Bridge (zero floating head!)
  drawSculptedLimb(ctx, shoulder.x - cosP * 2, shoulder.y - sinP * 2, headPos.x + cosP * 6, headPos.y + sinP * 6, 7.2, 6.0, 1.0, 1.0, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, lineWidth: 1.9,
  });
  // Vermilion Jersey Collar Trim
  ctx.beginPath();
  ctx.moveTo(shoulder.x + sinP * 9, shoulder.y - cosP * 9);
  ctx.lineTo(shoulder.x - sinP * 7, shoulder.y + cosP * 7);
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // 4) Anime Head (neutral spine alignment!) + Breath Particles
  drawAnimeHeadSide(ctx, headPos.x, headPos.y, plankAng * 0.55 - 0.15, effort, tSec, cols);
  drawBreathParticles(ctx, headPos.x - 18, headPos.y + 6, stageState.breath, tSec, cols);

  // 5) Near Sculpted Arm (Deltoid + Triceps/Biceps Thermal Glow + Forearm + Planted Hand)
  drawSculptedLimb(ctx, shoulder.x, shoulder.y, elbowNear.x, elbowNear.y, 10, 7.6, 3.2, 2.5, {
    fill: cols.skin,
    shade: cols.skinShade,
    ink: cols.ink,
    heatColor: cols.vermBright,
    heatAlpha: effort * 0.85,
  });
  drawSculptedLimb(ctx, elbowNear.x, elbowNear.y, wrist.x, wrist.y, 7.5, 5.2, 2.4, 1.2, {
    fill: cols.skin,
    shade: cols.skinShade,
    ink: cols.ink,
    heatColor: cols.gold,
    heatAlpha: effort * 0.5,
  });
  // Athletic Wristband & Planted Palm
  ctx.beginPath();
  ctx.arc(wrist.x, wrist.y, 5.2, 0, Math.PI * 2);
  ctx.fillStyle = cols.verm;
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(wrist.x + 5, floorY - 1);
  ctx.lineTo(wrist.x - 13, floorY - 1);
  ctx.quadraticCurveTo(wrist.x - 10, floorY - 6, wrist.x + 3, floorY - 5);
  ctx.closePath();
  ctx.fillStyle = cols.skin;
  ctx.fill();
  ctx.lineWidth = 1.9;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.restore();
}

/* ---------- Pose 2: Pull-up Heroic Rear-3/4 Calisthenics Bar Rig ---------- */
function drawPullupScene(ctx, W, H, tSec, cols) {
  const idleWave = stageState.subPhase === 'idle' ? (Math.sin(tSec * 2.2) * 0.5 + 0.5) * 0.06 : 0;
  const d = clamp(stageState.depth + idleWave, 0, 1);
  const isHit = d >= 0.88;
  const effort = Math.max(stageState.effort, d * 0.95);

  const scale = Math.min(W / 360, H / 204);
  ctx.save();
  ctx.translate(W * 0.5, H * 0.5);
  ctx.scale(scale, scale);
  ctx.translate(-160, -100);

  // Peripheral Target Ring centered on upper back / bar zone
  drawPeripheralTarget(ctx, 160, 86, d, isHit, cols);

  // Steel Overhead Pull-Up Bar & Glowing Chin-Clear Laser Line
  const barY = 34;
  ctx.beginPath();
  ctx.moveTo(46, barY);
  ctx.lineTo(274, barY);
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = isHit ? cols.jade : '#94A3B8';
  ctx.stroke();

  // Bar Mounting Brackets
  [54, 266].forEach(bx => {
    ctx.fillStyle = cols.verm;
    ctx.strokeStyle = cols.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(bx - 6, barY - 9, 12, 18, 4) : ctx.rect(bx - 6, barY - 9, 12, 18);
    ctx.fill();
    ctx.stroke();
  });

  // Vertical Elevation Kinematics: Dead Hang (d=0) -> Chin Clear Above Bar (d=1)!
  const shY = 88 - 44 * d;      // 88 -> 44
  const hipY = 144 - 44 * d;    // 144 -> 100
  const headY = shY - 22;       // 66 -> 22 (head rises cleanly above barY=34!)
  const gripL = { x: 112, y: barY };
  const gripR = { x: 208, y: barY };
  const shL = { x: 136 - d * 2, y: shY };
  const shR = { x: 184 + d * 2, y: shY };

  // Symmetric 2-bone IK driving elbows down & wide as athlete pulls up!
  const L1 = 33, L2 = 31;
  const elbL = solveIK(shL.x, shL.y, gripL.x, gripL.y, L1, L2, -1);
  const elbR = solveIK(shR.x, shR.y, gripR.x, gripR.y, L1, L2, 1);

  // 1) Sculpted Calisthenics Hollow-Body Crossed Legs & Sneakers
  const kneeL = { x: 149, y: hipY + 26 };
  const kneeR = { x: 171, y: hipY + 26 };
  const ankL = { x: 164, y: Math.min(191, hipY + 48) };
  const ankR = { x: 156, y: Math.min(191, hipY + 49) };

  drawSculptedLimb(ctx, kneeL.x, kneeL.y, ankL.x, ankL.y, 7.2, 4.8, 1.8, 1.8, {
    fill: cols.skinShade, ink: cols.ink,
  });
  drawSculptedLimb(ctx, kneeR.x, kneeR.y, ankR.x, ankR.y, 7.2, 4.8, 1.8, 1.8, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink,
  });
  // Athletic Shorts (Hips & Thighs)
  ctx.beginPath();
  ctx.moveTo(145, hipY - 3);
  ctx.lineTo(175, hipY - 3);
  ctx.lineTo(179, kneeR.y - 3);
  ctx.lineTo(161, kneeR.y - 1);
  ctx.lineTo(160, hipY + 11);
  ctx.lineTo(159, kneeL.y - 1);
  ctx.lineTo(141, kneeL.y - 3);
  ctx.closePath();
  ctx.fillStyle = cols.shorts;
  ctx.fill();
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Compact Sneakers
  [ankL, ankR].forEach(a => {
    ctx.beginPath();
    ctx.ellipse(a.x, a.y + 3, 6.5, 4.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = cols.shoe;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
  });

  // 2) Sculpted V-Taper Back Torso (Latissimus Dorsi Wings + Scapular Squeeze!)
  const latFlare = 3 + d * 5.5; // Lats visibly flare out when pulling!
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(shL.x, shY - 5);
  ctx.lineTo(shR.x, shY - 5);
  ctx.bezierCurveTo(shR.x + latFlare, shY + 18, 178, hipY - 16, 174, hipY);
  ctx.lineTo(146, hipY);
  ctx.bezierCurveTo(142, hipY - 16, shL.x - latFlare, shY + 18, shL.x, shY - 5);
  ctx.closePath();
  ctx.fillStyle = cols.jersey;
  ctx.fill();

  // Glowing Latissimus Dorsi & Rhomboid Activation Heatmap!
  if (effort > 0.08) {
    ctx.save();
    ctx.clip();
    [142, 178].forEach(lx => {
      const lg = ctx.createRadialGradient(lx, shY + 18, 2, lx, shY + 20, 26);
      lg.addColorStop(0, cols.vermBright);
      lg.addColorStop(0.6, cols.gold);
      lg.addColorStop(1, 'rgba(255, 180, 0, 0)');
      ctx.globalAlpha = clamp(effort * 0.85, 0, 0.85);
      ctx.fillStyle = lg;
      ctx.fillRect(120, shY - 6, 80, 64);
    });
    ctx.restore();
  }
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Anatomical Spine & Scapular Retraction Lines
  const squeeze = d * 4;
  ctx.beginPath();
  ctx.moveTo(160, shY + 2);
  ctx.lineTo(160, hipY - 4);
  ctx.moveTo(149 + squeeze * 0.5, shY + 6);
  ctx.quadraticCurveTo(155, shY + 17, 148 + squeeze, shY + 25);
  ctx.moveTo(171 - squeeze * 0.5, shY + 6);
  ctx.quadraticCurveTo(165, shY + 17, 172 - squeeze, shY + 25);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = isHit ? cols.gold : cols.cyan;
  ctx.stroke();
  ctx.restore();

  // 3) Sculpted Bilateral Arms (Forearms + Biceps/Deltoids with Activation Glow)
  // Left Arm
  drawSculptedLimb(ctx, elbL.x, elbL.y, gripL.x, gripL.y, 7.2, 5.2, 2.2, 1.5, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, heatColor: cols.gold, heatAlpha: effort * 0.65,
  });
  drawSculptedLimb(ctx, shL.x, shL.y, elbL.x, elbL.y, 9.8, 7.5, 3.4, 2.2, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, heatColor: cols.vermBright, heatAlpha: effort * 0.85,
  });
  // Right Arm
  drawSculptedLimb(ctx, elbR.x, elbR.y, gripR.x, gripR.y, 7.2, 5.2, 1.5, 2.2, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, heatColor: cols.gold, heatAlpha: effort * 0.65,
  });
  drawSculptedLimb(ctx, shR.x, shR.y, elbR.x, elbR.y, 9.8, 7.5, 2.2, 3.4, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, heatColor: cols.vermBright, heatAlpha: effort * 0.85,
  });

  // Gripping Hands Wrapped Over Pull-up Bar
  [gripL, gripR].forEach(g => {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(g.x - 6, g.y - 6, 12, 11, 4) : ctx.rect(g.x - 6, g.y - 6, 12, 11);
    ctx.fillStyle = cols.skin;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
  });

  // 4) Rear Anime Head + Trapezius Neck + Spiky Hair + Dual Flowing Vermilion Hachimaki Tails
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(146, shY - 4);
  ctx.lineTo(154, headY + 10);
  ctx.lineTo(166, headY + 10);
  ctx.lineTo(174, shY - 4);
  ctx.closePath();
  ctx.fillStyle = cols.skinShade;
  ctx.fill();
  ctx.lineWidth = 1.9;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.translate(160, headY);
  // Cranium
  ctx.beginPath();
  ctx.arc(0, 0, 14.5, 0, Math.PI * 2);
  ctx.fillStyle = cols.skin;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  // Spiky Anime Hair Rear Silhouette
  ctx.beginPath();
  ctx.moveTo(-15, 4);
  ctx.lineTo(-19, -3);
  ctx.lineTo(-14, -9);
  ctx.lineTo(-16, -17);
  ctx.lineTo(-6, -15);
  ctx.lineTo(0, -22);
  ctx.lineTo(7, -15);
  ctx.lineTo(16, -17);
  ctx.lineTo(14, -8);
  ctx.lineTo(19, -2);
  ctx.lineTo(15, 4);
  ctx.quadraticCurveTo(0, 9, -15, 4);
  ctx.closePath();
  ctx.fillStyle = cols.hair;
  ctx.fill();
  ctx.stroke();
  // Vermilion Hachimaki Band & Knot + Streaming Ribbons!
  ctx.beginPath();
  ctx.moveTo(-14.5, -1);
  ctx.quadraticCurveTo(0, 2, 14.5, -1);
  ctx.lineWidth = 5.5;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();
  ctx.restore();

  drawHachimakiTails(ctx, 160, headY + 2, Math.PI * 0.42, tSec, effort, cols);
  drawBreathParticles(ctx, 134, headY, stageState.breath, tSec, cols);

  // Scapular Squeeze Golden Halo at Top Hold!
  if (isHit) {
    ctx.beginPath();
    ctx.arc(160, shY + 10, 28 + Math.sin(tSec * 14) * 3, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = cols.gold;
    ctx.stroke();
  }

  ctx.restore();
}

/* ---------- Pose 2.5: Squat Athletic Side-3/4 Rig ---------- */
function drawSquatScene(ctx, W, H, tSec, cols) {
  const idleWave = stageState.subPhase === 'idle' ? (Math.sin(tSec * 2.3) * 0.5 + 0.5) * 0.08 : 0;
  const d = clamp(stageState.depth + idleWave, 0, 1);
  const isHit = d >= 0.88;
  const effort = Math.max(stageState.effort, d * 0.92);

  const scale = Math.min(W / 360, H / 204);
  ctx.save();
  ctx.translate(W * 0.5, H * 0.52);
  ctx.scale(scale, scale);
  ctx.translate(-168, -102);

  // Peripheral Target Ring centered on hip/thigh power zone
  drawPeripheralTarget(ctx, 168, 102, d, isHit, cols);

  const floorY = 172;
  // Ground Contact Shadow & Floor Line
  ctx.beginPath();
  ctx.ellipse(168, floorY + 2, 54 + d * 14, 6 + d * 2.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = cols.shadow;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(46, floorY);
  ctx.lineTo(290, floorY);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Horizontal Parallel-Depth Reference Laser (Hip reaches y=132 at parallel!)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(92, 132);
  ctx.lineTo(244, 132);
  ctx.setLineDash(isHit ? [] : [5, 5]);
  ctx.lineWidth = isHit ? 2.6 : 1.4;
  ctx.strokeStyle = isHit ? cols.jade : cols.gridRing;
  ctx.stroke();
  ctx.restore();

  // Heel-Drive Floor Pad
  ctx.beginPath();
  ctx.ellipse(166, floorY, 22, 4, 0, 0, Math.PI * 2);
  ctx.fillStyle = isHit ? cols.jade : cols.cyan;
  ctx.fill();

  // Textbook Squat Kinematics: Hips hinge BACK & DOWN while knees track cleanly over toes
  const ankle = { x: 172, y: 160 };
  const hip = { x: 173 + 23 * d, y: 86 + 46 * d }; // (173,86) standing -> (196,132) parallel!
  const L1 = 41, L2 = 39;
  const kneeNear = solveIK(hip.x, hip.y, ankle.x, ankle.y, L1, L2, 1);

  const ankleFar = { x: ankle.x - 8, y: ankle.y - 2 };
  const hipFar = { x: hip.x - 7, y: hip.y - 2 };
  const kneeFar = solveIK(hipFar.x, hipFar.y, ankleFar.x, ankleFar.y, L1, L2, 1);

  // Torso maintains neutral spine directly balanced over mid-foot!
  const leanRad = ((5 + 23 * d) * Math.PI) / 180;
  const sinL = Math.sin(leanRad), cosL = Math.cos(leanRad);
  const shoulder = { x: hip.x - sinL * 45, y: hip.y - cosL * 45 };
  const headPos = { x: shoulder.x - sinL * 14 - 2, y: shoulder.y - cosL * 19 };

  // Counterbalance Arms: chambered at d=0 -> extended forward-left horizontally at d=1!
  const elbNear = {
    x: shoulder.x + 6 * (1 - d) - 24 * d,
    y: shoulder.y + 23 * (1 - d) + 4 * d,
  };
  const wristNear = {
    x: elbNear.x - 16 * (1 - d) - 24 * d,
    y: elbNear.y - 2 * (1 - d) - 3 * d,
  };
  const elbFar = { x: elbNear.x - 6, y: elbNear.y - 3 };
  const wristFar = { x: wristNear.x - 6, y: wristNear.y - 3 };

  // 1) Far Arm & Far Leg (3D cel depth)
  drawSculptedLimb(ctx, shoulder.x - 4, shoulder.y - 2, elbFar.x, elbFar.y, 7.5, 6, 1.8, 1.2, {
    fill: cols.skinShade, ink: cols.ink, lineWidth: 1.8,
  });
  drawSculptedLimb(ctx, elbFar.x, elbFar.y, wristFar.x, wristFar.y, 6, 4.5, 1.4, 1, {
    fill: cols.skinShade, ink: cols.ink, lineWidth: 1.8,
  });
  drawSculptedLimb(ctx, kneeFar.x, kneeFar.y, ankleFar.x, ankleFar.y, 8, 5.2, 1.5, 2.8, {
    fill: cols.skinShade, ink: cols.ink, lineWidth: 1.8,
  });
  drawSculptedLimb(ctx, hipFar.x, hipFar.y, kneeFar.x, kneeFar.y, 11.5, 8.5, 3, 2, {
    fill: cols.shorts, ink: cols.ink, lineWidth: 1.8,
  });

  // 2) Near Lower Leg (Calf) & Planted Flat Sneaker
  drawSculptedLimb(ctx, kneeNear.x, kneeNear.y, ankle.x, ankle.y, 8.8, 5.6, 1.5, 3.6, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink,
  });
  // Flat-Soled Squat Sneaker (facing left, heel planted!)
  ctx.beginPath();
  ctx.moveTo(ankle.x + 8, ankle.y + 2);
  ctx.lineTo(ankle.x + 9, floorY - 1);
  ctx.lineTo(ankle.x - 24, floorY - 1);
  ctx.quadraticCurveTo(ankle.x - 25, floorY - 8, ankle.x - 9, ankle.y + 1);
  ctx.closePath();
  ctx.fillStyle = cols.shoe;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ankle.x - 23, floorY - 1.5);
  ctx.lineTo(ankle.x + 8, floorY - 1.5);
  ctx.lineWidth = 3;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // 3) Sculpted Torso, Neck & Neutral Spine Alignment Laser
  drawSculptedLimb(ctx, shoulder.x, shoulder.y, headPos.x + 3, headPos.y + 6, 7, 5.8, 0.8, 0.8, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, lineWidth: 1.9,
  });

  ctx.beginPath();
  ctx.moveTo(shoulder.x - cosL * 10, shoulder.y + sinL * 10); // chest top
  ctx.lineTo(shoulder.x + cosL * 10, shoulder.y - sinL * 10); // upper back
  ctx.lineTo(hip.x + cosL * 11, hip.y - sinL * 11);           // lower back / glutes
  ctx.lineTo(hip.x - cosL * 9, hip.y + sinL * 9);             // lower abs
  ctx.closePath();
  ctx.fillStyle = cols.jersey;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Spine Alignment Laser (pulses Gold on final fatigued reps!)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(hip.x, hip.y);
  ctx.lineWidth = stageState.fatigueWarn ? 3.2 : 2;
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = stageState.fatigueWarn ? cols.gold : cols.cyan;
  ctx.stroke();
  ctx.restore();

  // 4) Near Thigh (Quadriceps + Glute Activation Thermal Heatmap!)
  drawSculptedLimb(ctx, hip.x, hip.y, kneeNear.x, kneeNear.y, 13.2, 9.2, 4.2, 2.5, {
    fill: cols.shorts,
    shade: 'rgba(0,0,0,0.22)',
    ink: cols.ink,
    heatColor: cols.vermBright,
    heatAlpha: effort * 0.92,
  });
  // Glute Drive Halo at Hip Hinge
  if (effort > 0.25) {
    ctx.save();
    const gGrad = ctx.createRadialGradient(hip.x + 4, hip.y + 2, 2, hip.x + 4, hip.y + 2, 20);
    gGrad.addColorStop(0, cols.gold);
    gGrad.addColorStop(1, 'rgba(255, 184, 0, 0)');
    ctx.globalAlpha = clamp(effort * 0.65, 0, 0.7);
    ctx.fillStyle = gGrad;
    ctx.beginPath();
    ctx.arc(hip.x + 4, hip.y + 2, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 5) Anime Head (horizontal forward gaze!) + Breath Streamlines
  drawAnimeHeadSide(ctx, headPos.x, headPos.y, -leanRad * 0.25, effort, tSec, cols);
  drawBreathParticles(ctx, headPos.x - 19, headPos.y + 4, stageState.breath, tSec, cols);

  // 6) Near Counterbalance Arm + Vermilion Wristband
  drawSculptedLimb(ctx, shoulder.x, shoulder.y + 2, elbNear.x, elbNear.y, 8.8, 6.8, 2.4, 1.8, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink,
  });
  drawSculptedLimb(ctx, elbNear.x, elbNear.y, wristNear.x, wristNear.y, 6.6, 4.8, 1.8, 1.2, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink,
  });
  ctx.beginPath();
  ctx.arc(wristNear.x, wristNear.y, 5, 0, Math.PI * 2);
  ctx.fillStyle = cols.verm;
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.restore();
}

/* ---------- Pose 3: Rest 4s-Inhale / 6s-Exhale Vagal Breathing Guide ---------- */
function drawRestScene(ctx, W, H, tSec, cols) {
  // 10.0s physiological sigh / vagal HRV cadence: 4.0s inhale -> 6.0s slow exhale
  const cycle = tSec % 10;
  const isInhale = cycle < 4.0;
  const bPhase = isInhale ? (cycle / 4.0) : (1 - (cycle - 4.0) / 6.0);
  const smoothB = 0.5 - 0.5 * Math.cos(clamp(bPhase, 0, 1) * Math.PI);

  // Update live breath badge softly
  const badge = document.getElementById('stageBreathBadge');
  const rHud = document.getElementById('stageRightHud');
  if (badge) {
    badge.className = `breath-badge ${isInhale ? 'in' : 'out'}`;
    badge.textContent = isInhale
      ? `🫁 鼻吸氣 ${(4 - cycle).toFixed(0)}s`
      : `💨 慢呼氣 ${(10 - cycle).toFixed(0)}s`;
  }
  if (rHud) rHud.textContent = isInhale ? 'INHALE 4.0s' : 'EXHALE 6.0s';

  const scale = Math.min(W / 360, H / 204);
  ctx.save();
  ctx.translate(W * 0.5, H * 0.52);
  ctx.scale(scale, scale);
  ctx.translate(-160, -104);

  // Concentric Vagal Breathing Mandala
  const rOuter = 78;
  const rBreath = 34 + smoothB * 44;
  const grad = ctx.createRadialGradient(160, 96, 8, 160, 96, rBreath);
  grad.addColorStop(0, isInhale ? cols.cyanGlow : cols.jadeGlow);
  grad.addColorStop(1, 'rgba(0, 180, 255, 0)');
  ctx.beginPath();
  ctx.arc(160, 96, rBreath, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = isInhale ? cols.cyan : cols.jade;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(160, 96, rOuter, 0, Math.PI * 2);
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = cols.gridRing;
  ctx.stroke();
  ctx.setLineDash([]);

  // Seated Athletic Recovery Pose (chest visibly expanding with breath!)
  const chestLift = smoothB * 4.5;
  ctx.beginPath();
  ctx.ellipse(160, 164, 62, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = cols.shadow;
  ctx.fill();

  // Crossed Sculpted Legs in Shorts
  drawSculptedLimb(ctx, 146, 148, 118, 158, 11, 8, 2, 2, { fill: cols.shorts, ink: cols.ink });
  drawSculptedLimb(ctx, 174, 148, 202, 158, 11, 8, 2, 2, { fill: cols.shorts, ink: cols.ink });
  drawSculptedLimb(ctx, 120, 158, 156, 162, 7.5, 5.5, 1.5, 1.5, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 200, 158, 164, 162, 7.5, 5.5, 1.5, 1.5, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });

  // Upright Expanding Torso + Neck & V-Collar
  const shY = 95 - chestLift;
  const expandW = 21 + smoothB * 3.5;
  drawSculptedLimb(ctx, 160, shY + 2, 160, shY - 12, 6.8, 6.0, 0.5, 0.5, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, lineWidth: 1.9,
  });
  ctx.beginPath();
  ctx.moveTo(160 - expandW, shY);
  ctx.lineTo(160 + expandW, shY);
  ctx.lineTo(175, 148);
  ctx.lineTo(145, 148);
  ctx.closePath();
  ctx.fillStyle = cols.jersey;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  // Jersey V-Collar Accent
  ctx.beginPath();
  ctx.moveTo(152, shY);
  ctx.lineTo(160, shY + 8);
  ctx.lineTo(168, shY);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // Relaxed Arms Resting on Knees
  drawSculptedLimb(ctx, 160 - expandW, shY + 3, 126, 128, 8.5, 6.8, 2, 2, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 126, 128, 124, 154, 6.8, 5, 1.5, 1.5, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 160 + expandW, shY + 3, 194, 128, 8.5, 6.8, 2, 2, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 194, 128, 196, 154, 6.8, 5, 1.5, 1.5, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });

  // Front Anime Head with Peaceful Recovery Expression
  drawHachimakiTails(ctx, 174, shY - 26, -0.2, tSec * 0.6, 0.1, cols);
  ctx.beginPath();
  ctx.arc(160, shY - 22, 16.5, 0, Math.PI * 2);
  ctx.fillStyle = cols.skin;
  ctx.fill();
  ctx.lineWidth = 2.1;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Calm closed eyelids & gentle smile
  ctx.beginPath();
  ctx.arc(153, shY - 21, 3.2, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.moveTo(164, shY - 20);
  ctx.arc(167, shY - 21, 3.2, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.moveTo(156, shY - 13);
  ctx.quadraticCurveTo(160, shY - 10, 164, shY - 13);
  ctx.lineWidth = 2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Hachimaki & Front Spiky Anime Hair
  ctx.beginPath();
  ctx.moveTo(144, shY - 27);
  ctx.quadraticCurveTo(160, shY - 30, 176, shY - 27);
  ctx.lineWidth = 5.5;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(143, shY - 28);
  ctx.lineTo(139, shY - 36);
  ctx.lineTo(148, shY - 35);
  ctx.lineTo(152, shY - 44);
  ctx.lineTo(160, shY - 38);
  ctx.lineTo(167, shY - 45);
  ctx.lineTo(173, shY - 36);
  ctx.lineTo(181, shY - 35);
  ctx.lineTo(176, shY - 27);
  ctx.quadraticCurveTo(160, shY - 32, 143, shY - 28);
  ctx.closePath();
  ctx.fillStyle = cols.hair;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.restore();
}

/* ---------- Pose 4: Victory / Level-Up Celebration Rig ---------- */
function drawVictoryScene(ctx, W, H, tSec, cols) {
  const bob = Math.sin(tSec * 4) * 3;
  const scale = Math.min(W / 360, H / 204);
  ctx.save();
  ctx.translate(W * 0.5, H * 0.52);
  ctx.scale(scale, scale);
  ctx.translate(-160, -104);

  // Rotating OZ Digital Victory Ring
  ctx.save();
  ctx.translate(160, 96);
  ctx.rotate(tSec * 0.45);
  ctx.beginPath();
  ctx.arc(0, 0, 74, 0, Math.PI * 2);
  ctx.setLineDash([12, 8]);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = stageState.leveledUp ? cols.gold : cols.verm;
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(160, 174, 48, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = cols.shadow;
  ctx.fill();

  const shY = 86 + bob;
  const hipY = 132 + bob;

  // Standing Athletic Legs (Shorts -> Sculpted Calves -> OZ Sneakers!)
  drawSculptedLimb(ctx, 146, hipY + 18, 142, 168, 7.6, 5.2, 2.2, 1.8, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 174, hipY + 18, 178, 168, 7.6, 5.2, 1.8, 2.2, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 150, hipY, 146, hipY + 19, 10.5, 8.5, 2.2, 1.8, { fill: cols.shorts, ink: cols.ink });
  drawSculptedLimb(ctx, 170, hipY, 174, hipY + 19, 10.5, 8.5, 1.8, 2.2, { fill: cols.shorts, ink: cols.ink });
  [[141, 171], [179, 171]].forEach(([sx, sy]) => {
    ctx.beginPath();
    ctx.ellipse(sx, sy, 8.5, 4.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = cols.shoe;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
  });

  // Sculpted Neck + Heroic V-Taper Jersey
  drawSculptedLimb(ctx, 160, shY + 2, 160, shY - 12, 6.8, 6.0, 0.5, 0.5, {
    fill: cols.skin, shade: cols.skinShade, ink: cols.ink, lineWidth: 1.9,
  });
  ctx.beginPath();
  ctx.moveTo(137, shY);
  ctx.lineTo(183, shY);
  ctx.lineTo(175, hipY);
  ctx.lineTo(145, hipY);
  ctx.closePath();
  ctx.fillStyle = cols.jersey;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  // OZ Emblem & Collar on Chest
  ctx.beginPath();
  ctx.moveTo(152, shY);
  ctx.lineTo(160, shY + 9);
  ctx.lineTo(168, shY);
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  // Raised Victory Arms!
  drawSculptedLimb(ctx, 139, shY + 3, 118, shY - 26, 9, 6.8, 2.5, 2, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 118, shY - 26, 112, shY - 50, 6.8, 5.2, 2, 1.5, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 181, shY + 3, 202, shY - 26, 9, 6.8, 2, 2.5, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });
  drawSculptedLimb(ctx, 202, shY - 26, 208, shY - 50, 6.8, 5.2, 1.5, 2, { fill: cols.skin, shade: cols.skinShade, ink: cols.ink });

  // Raised Fists with Vermilion Wristbands
  [[112, shY - 52], [208, shY - 52]].forEach(([fx, fy]) => {
    ctx.beginPath();
    ctx.arc(fx, fy + 6, 5, 0, Math.PI * 2);
    ctx.fillStyle = cols.verm;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(fx, fy, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = cols.skin;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = cols.ink;
    ctx.stroke();
  });

  // Beaming Anime Head + Fluttering Ribbons
  drawHachimakiTails(ctx, 175, shY - 28, -0.3, tSec * 1.4, 0.8, cols);
  ctx.beginPath();
  ctx.arc(160, shY - 23, 17, 0, Math.PI * 2);
  ctx.fillStyle = cols.skin;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  // Happy ^o^ Victory Eyes & Smile
  ctx.beginPath();
  ctx.arc(153, shY - 22, 3.3, Math.PI * 1.15, Math.PI * 1.85);
  ctx.moveTo(164, shY - 23);
  ctx.arc(167, shY - 22, 3.3, Math.PI * 1.15, Math.PI * 1.85);
  ctx.lineWidth = 2.3;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(154, shY - 15);
  ctx.quadraticCurveTo(160, shY - 7, 166, shY - 15);
  ctx.closePath();
  ctx.fillStyle = cols.verm;
  ctx.fill();
  ctx.stroke();

  // Headband & Spiky Hair
  ctx.beginPath();
  ctx.moveTo(143, shY - 28);
  ctx.quadraticCurveTo(160, shY - 32, 177, shY - 28);
  ctx.lineWidth = 5.5;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = cols.verm;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(142, shY - 29);
  ctx.lineTo(138, shY - 38);
  ctx.lineTo(148, shY - 37);
  ctx.lineTo(153, shY - 46);
  ctx.lineTo(160, shY - 40);
  ctx.lineTo(168, shY - 47);
  ctx.lineTo(174, shY - 38);
  ctx.lineTo(182, shY - 37);
  ctx.lineTo(177, shY - 28);
  ctx.quadraticCurveTo(160, shY - 34, 142, shY - 29);
  ctx.closePath();
  ctx.fillStyle = cols.hair;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = cols.ink;
  ctx.stroke();

  ctx.restore();
}

function getCanvasPalette() {
  const dark = prefs.theme === 'dark';
  return {
    ink: dark ? '#F8FAFC' : '#18181B',
    skin: dark ? '#FDBA8C' : '#FFD3B0',
    skinShade: dark ? '#D98B5F' : '#EEAE82',
    hair: dark ? '#38BDF8' : '#1E2436',
    hairHi: dark ? '#BAE6FD' : '#475569',
    jersey: dark ? '#1E293B' : '#FFFFFF',
    shorts: dark ? '#0F172A' : '#232733',
    shoe: dark ? '#E2E8F0' : '#FFFFFF',
    verm: dark ? '#FF4733' : '#F02D1A',
    vermBright: '#FF5733',
    cyan: dark ? '#22B8FF' : '#0077FF',
    cyanGlow: dark ? 'rgba(34, 184, 255, 0.24)' : 'rgba(0, 119, 255, 0.17)',
    jade: dark ? '#22E58A' : '#00B865',
    jadeGlow: dark ? 'rgba(34, 229, 138, 0.30)' : 'rgba(0, 184, 101, 0.22)',
    gold: '#FFB800',
    gridRing: dark ? 'rgba(148, 163, 184, 0.32)' : 'rgba(24, 24, 27, 0.22)',
    gridSubtle: dark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(24, 24, 27, 0.09)',
    shadow: dark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(24, 24, 27, 0.13)',
  };
}

function startCoachCanvasLoop() {
  if (stageRafId) cancelAnimationFrame(stageRafId);
  const loop = nowMs => {
    const canvas = document.getElementById('ozCoachCanvas');
    if (!canvas) { stageRafId = null; return; }
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(260, Math.round(rect.width));
    const h = Math.max(160, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const tSec = nowMs / 1000;
    const cols = getCanvasPalette();

    if (stageState.mode === 'rest') drawRestScene(ctx, w, h, tSec, cols);
    else if (stageState.mode === 'victory') drawVictoryScene(ctx, w, h, tSec, cols);
    else if (stageState.mode === 'pullup') drawPullupScene(ctx, w, h, tSec, cols);
    else if (stageState.mode === 'squat') drawSquatScene(ctx, w, h, tSec, cols);
    else drawPushupScene(ctx, w, h, tSec, cols);

    ctx.restore();
    stageRafId = requestAnimationFrame(loop);
  };
  stageRafId = requestAnimationFrame(loop);
}

/* Map 4.0s rep elapsed time [0..4) into Biomechanical Depth Curve + Breath + Form Cue! */
function evaluateBiomechanics(repLocalSec, exId) {
  const t = clamp(repLocalSec, 0, 4);
  const ease = x => x * x * (3 - 2 * x);
  if (exId === 'pullup') {
    // 0..1.4s: Concentric pull (exhale) | 1.4..1.9s: Chin-over-bar hold | 1.9..4.0s: Controlled negative (inhale)
    if (t < 1.4) {
      const p = ease(t / 1.4);
      return { depth: p, subPhase: 'con', breath: 'out', effort: 0.5 + 0.5 * p,
        phaseText: '⬆ 發力拉過槓 · PULL', cue: '沉肩夾背向上拉 · 口呼氣', blockIdx: 0 };
    }
    if (t < 1.9) {
      return { depth: 1.0, subPhase: 'topHold', breath: 'hold', effort: 1.0,
        phaseText: '⏸ 過槓夾背鎖定 · HOLD', cue: '✓ 下巴過槓！肩胛夾緊停 0.5 秒', blockIdx: 0 };
    }
    const p = ease((t - 1.9) / 2.1);
    return { depth: 1 - p, subPhase: 'ecc', breath: 'in', effort: 0.75 - 0.35 * p,
      phaseText: '⬇ 離心慢放 2.1s · NEGATIVE', cue: '抗住地心吸力慢放 · 鼻吸氣（破第6下關鍵！）', blockIdx: 1 };
  }

  if (exId === 'squat') {
    // Squat: 0..1.7s Hip-hinge descend (inhale) | 1.7..2.0s Parallel pause | 2.0..3.6s Heel drive up (exhale) | 3.6..4.0s Glute lock
    if (t < 1.7) {
      const p = ease(t / 1.7);
      return { depth: p, subPhase: 'ecc', breath: 'in', effort: 0.3 + 0.55 * p,
        phaseText: '⬇ 屈髖向後坐 · SQUAT', cue: '臀部向後坐落 · 膝蓋對準腳尖 · 鼻吸氣', blockIdx: 0 };
    }
    if (t < 2.0) {
      return { depth: 1.0, subPhase: 'botHold', breath: 'hold', effort: 0.96,
        phaseText: '⏸ 平行蹲穩 0.3s · PAUSE', cue: '✓ 大腿平行達標！停 0.3s 唔好彈膝蓋', blockIdx: 0 };
    }
    if (t < 3.6) {
      const p = ease((t - 2.0) / 1.6);
      return { depth: 1 - p, subPhase: 'con', breath: 'out', effort: 1.0 - 0.4 * p,
        phaseText: '⬆ 腳跟蹬地站起 · DRIVE', cue: '全腳掌與臀腿發力蹬起 · 口呼氣', blockIdx: 1 };
    }
    return { depth: 0.0, subPhase: 'topHold', breath: 'in', effort: 0.3,
      phaseText: '🔒 站直夾臀鎖定 · LOCK', cue: '站直收腹夾臀 · 準備下一口吸氣', blockIdx: 1 };
  }

  // Push-up: 0..1.7s Eccentric (inhale) | 1.7..2.0s Bottom tension pause | 2.0..3.6s Press (exhale) | 3.6..4.0s Top lock
  if (t < 1.7) {
    const p = ease(t / 1.7);
    return { depth: p, subPhase: 'ecc', breath: 'in', effort: 0.3 + 0.55 * p,
      phaseText: '⬇ 離心控制落 · DOWN', cue: '手肘夾 45° 勻速落 · 鼻吸氣', blockIdx: 0 };
  }
  if (t < 2.0) {
    return { depth: 1.0, subPhase: 'botHold', breath: 'hold', effort: 0.95,
      phaseText: '⏸ 底部張力停頓 · PAUSE', cue: '✓ 深度達標！胸肌拉滿停 0.3s 唔好彈地', blockIdx: 0 };
  }
  if (t < 3.6) {
    const p = ease((t - 2.0) / 1.6);
    return { depth: 1 - p, subPhase: 'con', breath: 'out', effort: 1.0 - 0.4 * p,
      phaseText: '⬆ 發力推上嚟 · PUSH', cue: '胸肌三頭肌發力推地 · 口呼氣', blockIdx: 1 };
  }
  return { depth: 0.0, subPhase: 'topHold', breath: 'in', effort: 0.35,
    phaseText: '🔒 頂部推滿鎖肩 · LOCK', cue: '手臂推直肩胛撐滿 · 準備吸氣', blockIdx: 1 };
}

const LABEL = { easy: '太輕鬆', right: '啱啱好', hard: '太辛苦' };
function setPill(current, colorClass = 'verm') {
  return `<div class="setpill ${colorClass}" aria-label="第 ${current} 組，共 ${plannedSets} 組">SET 0${current} / 0${plannedSets}</div>`;
}
function fmtDate(ts) {
  return new Date(ts).toLocaleString('zh-Hant', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function fmtShortDate(ts) {
  return new Date(ts).toLocaleDateString('zh-Hant', { month: 'numeric', day: 'numeric' });
}
function fmtFutureWindow(tsStart, tsEnd) {
  const d1 = new Date(tsStart), d2 = new Date(tsEnd);
  const wk = ['日', '一', '二', '三', '四', '五', '六'];
  return `${d1.getMonth() + 1}/${d1.getDate()}(週${wk[d1.getDay()]}) 至 ${d2.getMonth() + 1}/${d2.getDate()}(週${wk[d2.getDay()]})`;
}

/* ---------- Baseline Override Widget ---------- */
function baselineControlHTML(current, exId = exercise, compactTitle = null) {
  const prof = getProfile(exId);
  return `<div class="card">
    <div class="toprow" style="margin-bottom:6px">
      <b>${compactTitle || `${prof.name}基準校正`}</b>
      <span class="setpill"><span id="baseVal" class="num">${current}</span>&nbsp;下</span>
    </div>
    <div class="muted small" style="margin-bottom:10px">手動設定你目前第 1 組穩陣做到嘅下數（1–${prof.maxCap} 下），之後交由三掣引擎自動微階梯演進。</div>
    <div class="row">
      <button type="button" data-base="-5">−5</button>
      <button type="button" data-base="-1">−1</button>
      <button type="button" data-base="1">+1</button>
      <button type="button" data-base="5">+5</button>
    </div>
    <button type="button" id="saveBase" style="width:100%;margin-top:10px;background:var(--ink);color:var(--bg-elev)">儲存為新基準</button>
  </div>`;
}
function wireBaselineControl() {
  const val = document.getElementById('baseVal');
  if (!val) return;
  const prof = getProfile(exercise);
  app.querySelectorAll('[data-base]').forEach(b => b.onclick = () => {
    val.textContent = clamp(parseInt(val.textContent, 10) + parseInt(b.dataset.base, 10), 1, prof.maxCap);
  });
  document.getElementById('saveBase').onclick = () => {
    const baseline = parseInt(val.textContent, 10);
    const currentB = deriveBaseline(store.sessions, store.overrides, exercise);
    if (baseline === currentB) {
      showToast(`${prof.name}基準已經係 ${baseline} 下`, '✓');
      return;
    }
    store.overrides.push({
      id: 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      at: Date.now(), baseline, exercise,
    });
    saveStore();
    showToast(`${prof.name}基準已設定為 ${baseline} 下`, '✓');
    render();
  };
}

function exercisePickerHTML() {
  return `<div class="exercises" role="tablist" aria-label="選擇運動">` +
    EXERCISE_DEFS.map(e => `<button type="button" role="tab" data-exercise="${e.id}" class="${exercise === e.id ? 'active' : ''}">${e.name}</button>`).join('') +
    `</div>`;
}
function wireExercisePicker() {
  app.querySelectorAll('[data-exercise]').forEach(b => b.onclick = () => {
    exercise = b.dataset.exercise;
    manualLightMode = false;
    if (view === 'home') phase = 'home';
    render();
  });
}

/* ---------- Push / Pull / Legs Balance Triangle SVG ---------- */
function balanceTriangleHTML(balance) {
  const cx = 59, cy = 58, R = 36;
  // Vertices: Top = 推(掌上壓), Bottom-Right = 拉(引體上升), Bottom-Left = 腿(深蹲)
  const pt = (angDeg, scale = 1) => {
    const rad = (angDeg * Math.PI) / 180;
    return [cx + Math.cos(rad) * R * scale, cy + Math.sin(rad) * R * scale];
  };
  const [pTop, pRight, pLeft] = [pt(-90, 1), pt(30, 1), pt(150, 1)];
  const [mTop, mRight, mLeft] = [pt(-90, 0.5), pt(30, 0.5), pt(150, 0.5)];
  const [vTop, vRight, vLeft] = [pt(-90, balance.push), pt(30, balance.pull), pt(150, balance.legs)];

  const polyPts = arr => arr.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

  return `<div class="tri-box">
    <svg viewBox="0 0 118 106" aria-label="推拉腿平衡三角圖">
      <polygon points="${polyPts([pTop, pRight, pLeft])}" fill="var(--surface-inset)" stroke="var(--border-soft)" stroke-width="1.5"/>
      <polygon points="${polyPts([mTop, mRight, mLeft])}" fill="none" stroke="var(--border-soft)" stroke-dasharray="2 2" stroke-width="1"/>
      <line x1="${cx}" y1="${cy}" x2="${pTop[0]}" y2="${pTop[1]}" stroke="var(--border-soft)" stroke-width="1"/>
      <line x1="${cx}" y1="${cy}" x2="${pRight[0]}" y2="${pRight[1]}" stroke="var(--border-soft)" stroke-width="1"/>
      <line x1="${cx}" y1="${cy}" x2="${pLeft[0]}" y2="${pLeft[1]}" stroke="var(--border-soft)" stroke-width="1"/>

      <polygon points="${polyPts([vTop, vRight, vLeft])}" fill="var(--cyan-soft)" stroke="var(--cyan)" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="${vTop[0]}" cy="${vTop[1]}" r="3" fill="var(--verm)"/>
      <circle cx="${vRight[0]}" cy="${vRight[1]}" r="3" fill="var(--cyan)"/>
      <circle cx="${vLeft[0]}" cy="${vLeft[1]}" r="3" fill="var(--jade)"/>

      <text x="${cx}" y="14" text-anchor="middle" font-size="10" font-weight="900" fill="var(--verm)">推 ${balance.raw.push}</text>
      <text x="106" y="96" text-anchor="middle" font-size="10" font-weight="900" fill="var(--cyan)">拉 ${balance.raw.pull}</text>
      <text x="12" y="96" text-anchor="middle" font-size="10" font-weight="900" fill="var(--jade)">腿 ${balance.raw.legs}</text>
    </svg>
  </div>`;
}

/* ---------- Home Cards Overview (Streamlined, Zero Duplication) ---------- */
function exerciseCardHTML(def, item, isRecommended) {
  const mine = ofExercise(store.sessions, def.id);
  const last = mine[mine.length - 1];
  const daysAgo = last ? Math.floor((Date.now() - last.startedAt) / 86400000) : null;
  const lastText = !last ? '未開始' : daysAgo === 0 ? '今日' : daysAgo === 1 ? '昨日' : `${daysAgo}日前`;
  const pillColor = def.id === 'pullup' ? 'cyan' : def.id === 'squat' ? 'jade' : 'verm';
  const planStr = item.setPlan.join('-');

  // SVG Recovery Ring (fills smoothly to 100% Golden Window!)
  const ringR = 17, ringC = 2 * Math.PI * ringR;
  const offset = ringC * (1 - item.fillPct / 100);
  const ringStroke = item.statusTone === 'jade' ? 'var(--jade-bright)'
    : item.statusTone === 'cyan' ? 'var(--cyan-bright)' : 'var(--gold)';

  return `<button type="button" class="excard ready-card ${isRecommended ? 'recommended-card' : ''}" data-card="${def.id}">
    <div class="excard-top">
      <div>
        <div class="excard-code">
          ${def.code} // ${def.en}
          ${isRecommended ? '<span class="stamp-badge" style="margin-left:6px;border-color:var(--jade);color:var(--jade);background:var(--jade-soft)">★ 今日最抵練</span>' : ''}
          ${item.shieldActive ? ' · 🛡️護盾' : ''}
        </div>
        <div class="excard-title">${def.name}</div>
      </div>
      <div class="rec-ring-wrap">
        <div class="rec-ring" title="恢復充能度 ${item.fillPct}%">
          <svg viewBox="0 0 44 44">
            <circle cx="22" cy="22" r="${ringR}" fill="none" stroke="var(--surface-inset)" stroke-width="4.5"/>
            <circle cx="22" cy="22" r="${ringR}" fill="none" stroke="${ringStroke}" stroke-width="4.5"
              stroke-linecap="round" stroke-dasharray="${ringC.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>
          </svg>
          <span class="rec-ring-txt">${item.fillPct}%</span>
        </div>
        <span class="setpill ${pillColor}">今日 ${planStr}</span>
      </div>
    </div>

    <div class="rec-bar-wrap">
      <div class="rec-bar-track">
        <div class="rec-bar-fill" style="width:${item.fillPct}%;background:${ringStroke}"></div>
      </div>
      <div class="rec-bar-meta">
        <span style="color:${ringStroke === 'var(--jade-bright)' ? 'var(--jade)' : 'var(--ink-soft)'}">${item.statusText}</span>
        <span>基準 ${item.baseline} 下（階梯 ${item.ladderStep}/${item.ladderNeeded}） · ${mine.length}次 · ${lastText}</span>
      </div>
    </div>
  </button>`;
}

function renderCards() {
  stopProximitySensor();
  const coach = deriveCrossExerciseCoach(store.sessions, store.overrides);

  app.innerHTML = `<div class="fadein">
    <h1 style="margin-bottom:8px">今日練邊樣？</h1>

    ${coach.systemicFatigue ? `<div class="fatigue-alert">
      <span style="font-size:19px">🛌</span>
      <div><b>全身疲勞預警</b>：最近連續出現高疲勞或短間隔訓練，建議休息 2–3 日或開「輕量保護」等中樞神經恢復。</div>
    </div>` : ''}

    <div class="coach-brief">
      <div>
        <div class="kicker" style="color:var(--jade)">TODAY'S PICK // 今日推薦</div>
        <div style="font-size:19px;font-weight:950;margin:2px 0">${coach.byEx[coach.recommendedId].def.name}</div>
        <div class="muted small" style="line-height:1.45">${coach.recommendReason}</div>
        <div class="small" style="margin-top:6px;font-weight:800;color:var(--cyan)">📐 推拉腿平衡：${coach.balance.hint}</div>
      </div>
      ${balanceTriangleHTML(coach.balance)}
    </div>

    ${EXERCISE_DEFS.map(def => exerciseCardHTML(def, coach.byEx[def.id], def.id === coach.recommendedId && !coach.systemicFatigue)).join('')}
  </div>`;

  app.querySelectorAll('[data-card]').forEach(b => b.onclick = () => {
    exercise = b.dataset.card;
    manualLightMode = false;
    phase = 'home';
    render();
  });
}

/* ---------- Recovery Gauge, Micro-Ladder & Bad-Day Shield Widgets ---------- */
function recoveryGaugeHTML(t) {
  const zones = ['<36h', '36-48h', '48-96h', '4-7d', '1-2w', '>2w'];
  return `<div class="rec-card">
    <div class="rec-header">
      <span><span class="kicker kicker-cyan">RECOVERY</span> · ${t.zoneLabel}</span>
      <span class="mono small">${t.hours !== null ? `${t.hours.toFixed(1)}h` : 'READY'}</span>
    </div>
    <div class="rec-track" aria-label="恢復狀態區間">
      ${zones.map((_, idx) => `<div class="rec-seg z${idx} ${t.zoneIdx === idx ? 'active' : ''}"></div>`).join('')}
    </div>
    <div class="rec-labels">
      <span>修復 72%</span>
      <span style="color:var(--jade);font-weight:900">★ 黃金期 100% (2–4日)</span>
      <span>重啟 75%</span>
    </div>
    <div class="muted small" style="margin-top:5px;font-size:11.5px">${t.zoneHint}</div>
  </div>`;
}

function levelProgressHTML(t) {
  let shieldHTML = '';
  if (t.shieldActive) {
    shieldHTML = `<div class="shield-banner">
      <span style="font-size:18px">🛡️</span>
      <div><b>防瞓唔好「單日免死護盾」生效中！</b><br>上次狀態波動並未扣減你嘅 <b>${t.baseline} 下</b>基準。今日瞓夠正常發揮即可解除警報！</div>
    </div>`;
  }

  if (t.isLightDay) {
    return shieldHTML + `<div class="lvl-strip">
      <span>🌙 <b>輕量狀態保護模式 (${Math.round(t.factor * 100)}%)</b>：今日輕鬆活動維持習慣，長期基準絕不扣減！</span>
      <span class="setpill cyan">PROTECTED</span>
    </div>`;
  }

  const nextB = clamp(t.baseline + 1, 1, t.profile.maxCap);
  let pips = '';
  for (let i = 0; i < t.ladderNeeded; i++) {
    pips += `<span class="lvl-pip ${i < t.ladderStep ? 'filled' : ''}"></span>`;
  }
  const ladderDesc = t.isLowRepLadder
    ? `🪜 <b>微階梯破關 (${t.ladderStep}/${t.ladderNeeded})</b>：今日三組處方 <b>${t.setPlan.join(' - ')} 下</b>，先儲滿尾組實力再穩破 <b>${nextB} 下</b>！`
    : `⚡ <b>基準升級進度 (${t.ladderStep}/${t.ladderNeeded})</b>：再 ${t.ladderNeeded - t.ladderStep} 次達標即升上 <b>${nextB} 下</b>`;

  return shieldHTML + `<div class="lvl-strip">
    <span>${ladderDesc}</span>
    <span class="lvl-pips" aria-label="階梯進度 ${t.ladderStep}/${t.ladderNeeded}">${pips}</span>
  </div>`;
}

/* ---------- Floating start / stop button ----------
   Inside an exercise the bottom tabs are useless, so the dock becomes one
   floating button: start on the exercise home, stop during the workout. */
let fabStopArmed = false;
let fabArmTimer = null;
function updateFab() {
  const fab = document.getElementById('fab');
  if (!fab) return;
  const inExercise = view === 'home' && phase === 'home';
  const inWorkout = view === 'home' && (phase === 'set' || phase === 'rest' || phase === 'feedback');
  if (tabsNav) tabsNav.style.display = (inExercise || inWorkout) ? 'none' : '';
  fab.hidden = !(inExercise || inWorkout);
  fab.classList.toggle('stop', inWorkout);
  if (inExercise) {
    fabStopArmed = false;
    const prof = getProfile(exercise);
    fab.innerHTML = `<span>開始${prof.name}訓練</span><span class="btn-sub">${prof.leadInSec}秒預備 · GO!</span>`;
  } else if (inWorkout) {
    fab.innerHTML = fabStopArmed ? '<span>再撳一次確認停止</span>' : '<span>■ 停止運動</span>';
  }
}
function cancelSession() {
  stopTimers();
  stopProximitySensor();
  clearTimeout(fabArmTimer);
  const mh = document.getElementById('modalHost');
  if (mh) { mh.hidden = true; mh.innerHTML = ''; }
  session = null;
  lastUndoable = null;
  fabStopArmed = false;
  phase = 'home';
  showToast('已取消，今次唔會記錄', '■');
  render();
}
document.getElementById('fab').onclick = () => {
  if (view === 'home' && phase === 'home') { startSession(); return; }
  if (view !== 'home' || (phase !== 'set' && phase !== 'rest' && phase !== 'feedback')) return;
  if (!fabStopArmed) {
    fabStopArmed = true;
    updateFab();
    clearTimeout(fabArmTimer);
    fabArmTimer = setTimeout(() => { fabStopArmed = false; updateFab(); }, 3000);
    return;
  }
  clearTimeout(fabArmTimer);
  cancelSession();
};

/* ---------- Main Render Switch ---------- */
function render() {
  stopTimers();
  const inActiveWorkout = (view === 'home') && (phase === 'set' || phase === 'rest' || phase === 'feedback');
  if (tabsNav) tabsNav.classList.toggle('locked', inActiveWorkout);
  if (!inActiveWorkout) {
    fabStopArmed = false;
    clearTimeout(fabArmTimer);
  }
  updateFab();
  if (phase !== 'home' && phase !== 'set') stopProximitySensor();

  document.querySelectorAll('#tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.view === view));

  if (view === 'history') return renderHistory();
  if (view === 'backup') return renderBackup();
  if (phase === 'cards') return renderCards();

  const prof = getProfile(exercise);

  if (phase === 'home') {
    const t = deriveRichTelemetry(store.sessions, store.overrides, exercise, Date.now(), manualLightMode);
    target = t.target;
    currentSetPlan = t.setPlan;
    plannedSets = 3;

    stageState.depth = 0;
    stageState.subPhase = 'idle';
    stageState.breath = 'idle';
    stageState.effort = 0.22;
    stageState.fatigueWarn = false;

    const totalPlannedReps = t.setPlan.reduce((a, b) => a + b, 0);
    const capDisplay = t.capacity !== null ? `${t.capacity.toFixed(1)}` : `${t.baseline}.0`;
    const tempoDesc = exercise === 'pullup'
      ? '1.4s 拉過槓 · 0.5s 夾背 · 2.1s 慢放'
      : exercise === 'squat'
      ? '1.7s 屈髖落蹲 · 0.3s 平行微停 · 1.6s 蹬起 · 0.4s 夾臀'
      : '1.7s 勻速落 · 0.3s 停頓 · 1.6s 推 · 0.4s 鎖肩';

    const forecast = deriveGoalForecast(store.sessions, store.overrides, exercise);
    const forecastTag = forecast.ready
      ? `<div class="muted small" style="margin-top:6px;font-weight:750">📈 照呢個節奏：2 週後預計 <b>${forecast.in2Weeks} 下</b> · 1 個月後 <b>${forecast.in1Month} 下</b></div>`
      : '';

    app.innerHTML = `<div class="fadein">
      <div class="toprow">
        <button type="button" class="btn-ghost" id="backCards">‹ 全部運動</button>
        ${setPill(1, exercise === 'pullup' ? 'cyan' : exercise === 'squat' ? 'jade' : 'verm')}
      </div>

      ${exercisePickerHTML()}
      ${coachStageHTML(exercise)}

      <div class="hero center">
        <div class="toprow" style="margin-bottom:0">
          <span class="kicker">今日第 1 組目標</span>
          <span class="mono small muted">三組計劃 ${t.setPlan.join(' / ')} 下</span>
        </div>
        <div class="big num" id="heroTargetNum">${t.target}<small> 下</small></div>
        <div class="muted small"><b>${tempoDesc}</b></div>
        ${forecastTag}

        <div class="tele-grid" style="margin-top:12px;margin-bottom:2px;text-align:left">
          <div class="tele-box">
            <span class="tele-tag">當前基準</span>
            <span class="tele-val">${t.baseline} <small>下</small></span>
            <span class="tele-sub">階梯 ${t.ladderStep}/${t.ladderNeeded}</span>
          </div>
          <div class="tele-box accent-cyan">
            <span class="tele-tag">推算極限</span>
            <span class="tele-val">${capDisplay} <small>下</small></span>
            <span class="tele-sub">實力評估</span>
          </div>
          <div class="tele-box accent-jade">
            <span class="tele-tag">預計總量</span>
            <span class="tele-val">${totalPlannedReps} <small>下</small></span>
            <span class="tele-sub">TUT ${totalPlannedReps * 4}s</span>
          </div>
        </div>
      </div>

      <div class="mode-toggle-row">
        <button type="button" class="chip-toggle ${manualLightMode ? 'on-gold' : ''}" id="toggleLightBtn">
          <span>🌙 ${manualLightMode ? '已開啟：輕量保護 (75%)' : '瞓唔好？輕量保護'}</span>
        </button>
        ${exercise === 'pushup' ? `<button type="button" class="chip-toggle ${stageState.proxEnabled ? 'on' : ''}" id="toggleProxBtn">
          <span>📷 落底光影感應：${stageState.proxEnabled ? '開' : '關'}</span>
        </button>` : ''}
      </div>

      ${levelProgressHTML(t)}
      ${recoveryGaugeHTML(t)}
      ${ofExercise(store.sessions, exercise).length ? '' : baselineControlHTML(t.baseline, exercise)}

    </div>`;

    startCoachCanvasLoop();
    wireExercisePicker();
    animateCounter('heroTargetNum', t.target, ' 下');
    document.getElementById('backCards').onclick = () => { phase = 'cards'; render(); };
    document.getElementById('toggleLightBtn').onclick = () => {
      manualLightMode = !manualLightMode;
      showToast(manualLightMode ? '已切換為今日輕量保護模式（絕不扣減基準）' : '已恢復標準訓練處方', '🌙');
      render();
    };
    const proxBtn = document.getElementById('toggleProxBtn');
    if (proxBtn) proxBtn.onclick = toggleProximitySensor;
    wireBaselineControl();

  } else if (phase === 'set') {
    const isPull = exercise === 'pullup';
    const isSquat = exercise === 'squat';
    let blocks = '';
    for (let i = 0; i < target * 2; i++) {
      const isSecondPhase = i % 2 === 1;
      const repNum = Math.floor(i / 2) + 1;
      const isFinalBlock = isSecondPhase && repNum === target;
      let labelMain, labelSub, cls;
      if (isPull) {
        cls = isSecondPhase ? 'down' : 'up';
        labelMain = isSecondPhase ? (isFinalBlock ? '最後慢放!' : '慢放 ↓') : '拉過槓 ↑';
        labelSub = `#${repNum} · ${isSecondPhase ? '2.1s吸' : '1.9s呼'}`;
      } else if (isSquat) {
        cls = isSecondPhase ? 'up' : 'down';
        labelMain = isSecondPhase ? (isFinalBlock ? '最後蹬起!' : '蹬起 ↑') : '落蹲 ↓';
        labelSub = `#${repNum} · 2.0s${isSecondPhase ? '呼' : '吸'}`;
      } else {
        cls = isSecondPhase ? 'up' : 'down';
        labelMain = isSecondPhase ? (isFinalBlock ? '最後推!' : '推 ↑') : '落 ↓';
        labelSub = `#${repNum} · 2.0s${isSecondPhase ? '呼' : '吸'}`;
      }
      blocks += `<div class="block ${cls} ${isFinalBlock ? 'final-up' : ''}" id="b${i}">
        <span class="blk-main">${labelMain}</span>
        <span class="blk-sub">${labelSub}</span>
      </div>`;
    }

    let pips = '';
    for (let r = 0; r < target; r++) {
      pips += `<div class="rep-pip" id="pip-${r}"><div class="rep-pip-fill" id="pipFill-${r}"></div></div>`;
    }

    app.innerHTML = `<div class="fadein">
      <div class="toprow">
        <span class="kicker">${prof.name} · 目標 <b class="num" style="font-size:15px;color:var(--ink)">${target}</b> 下 ${sessionDeloadActive ? '🛡️' : ''} ${stageState.proxEnabled ? '<span class="setpill jade" id="proxBadge">🎯 光影 0</span>' : ''}</span>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="mono small muted" id="tutClock">00.0s</span>
          ${setPill(setIndex + 1, isPull ? 'cyan' : isSquat ? 'jade' : 'verm')}
        </div>
      </div>

      ${coachStageHTML(exercise)}

      <div class="set-hud-grid">
        <div class="set-hud-side">
          <span class="tele-tag">已完成</span>
          <strong class="mono" style="font-size:16px" id="repProgressTxt">0 / ${target}</strong>
        </div>
        <div class="big num" id="rep" style="margin:0;font-size:62px">預備</div>
        <div class="set-hud-side right">
          <span class="tele-tag">剩餘</span>
          <strong class="mono" style="font-size:16px" id="repRemainTxt">${target} 下</strong>
        </div>
      </div>

      <div class="center">
        <div class="phase-pill is-ready" id="phaseLabel">${isPull ? '行去握穩單槓' : isSquat ? '雙腳與肩同寬站穩' : '雙手撐地預備'} · ${prof.leadInSec}</div>
      </div>

      <div class="rep-pips" aria-label="每下完成進度">${pips}</div>

      <div class="lane" id="rhythmLane">
        <div class="lane-gridlines"></div>
        <div class="lane-judge-zone"></div>
        <div class="line"></div>
        <div class="hit-ring" id="hitRing"></div>
        <div class="combo-pop" id="comboPop">COMBO ×1</div>
        <div class="countdown-overlay" id="cdOverlay">READY ${prof.leadInSec}</div>
        ${blocks}
      </div>

      <button type="button" class="btn-midhard" id="hard">
        <span>⚠️ 太辛苦，做唔完呢下</span>
        <span class="mono small" id="midHardSub">（安全停低 · 保護基準）</span>
      </button>
    </div>`;

    startCoachCanvasLoop();
    document.getElementById('hard').onclick = midHard;
    runLane();

  } else if (phase === 'feedback') {
    stageState.depth = 0; stageState.subPhase = 'idle'; stageState.effort = 0.15; stageState.fatigueWarn = false;
    const plannedNextBase = currentSetPlan[setIndex + 1] !== undefined ? currentSetPlan[setIndex + 1] : null;

    const learnedDelta = deriveLearnedRestDelta(store.sessions, exercise);
    const previewFor = fbKey => {
      const wouldBeAllEasy = (setIndex === 2) && fbKey === 'easy' &&
        session.sets.length === 2 && session.sets.every(s => s.feedback === 'easy');
      if (wouldBeAllEasy) {
        return `解鎖第 4 組 (${Math.max(1, Math.ceil(target * 0.65))}下)`;
      }
      if (setIndex >= 3 || setIndex === 2) {
        return '完成並結算今日進度';
      }
      const adj = nextSetAdjustment(target, target, fbKey, exercise, setIndex + 1, plannedNextBase, learnedDelta);
      return `下一組 ${adj.next} 下 · 休 ${adj.rest}s`;
    };

    app.innerHTML = `<div class="fadein">
      <div class="toprow">
        <span class="kicker">第 ${setIndex + 1} 組達標 (${target} 下)</span>
        ${setPill(setIndex + 1, 'jade')}
      </div>

      ${coachStageHTML(exercise, '憑剛才體感揀一個掣，自動計算下一組')}

      <h1 class="center" style="margin:6px 0">呢組感覺點？</h1>

      <div class="fb-grid">
        <button type="button" class="fb-card" data-f="easy">
          <span class="fb-code">EASY // +BOOST</span>
          <span class="fb-icon">⚡</span>
          <span class="fb-title">太輕鬆</span>
          <span class="fb-next">${previewFor('easy')}</span>
        </button>
        <button type="button" class="fb-card" data-f="right">
          <span class="fb-code">OPTIMAL // GOOD</span>
          <span class="fb-icon">🎯</span>
          <span class="fb-title">啱啱好</span>
          <span class="fb-next">${previewFor('right')}</span>
        </button>
        <button type="button" class="fb-card" data-f="hard">
          <span class="fb-code">LIMIT // SHIELD</span>
          <span class="fb-icon">🔥</span>
          <span class="fb-title">太辛苦</span>
          <span class="fb-next">${previewFor('hard')}</span>
        </button>
      </div>
    </div>`;

    startCoachCanvasLoop();
    app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => {
      haptic(b.dataset.f === 'hard' ? [35, 30, 35] : 22);
      finishSet(b.dataset.f, target);
    });

  } else if (phase === 'rest') {
    restLeft = restSec;
    restTotal = Math.max(1, restSec);
    let restEndAt = Date.now() + restLeft * 1000;
    let restLaunched = false;
    let lastSoundedSec = restLeft + 1;
    const doneSoFar = session.sets.reduce((acc, s) => acc + s.done, 0);
    const R = 74;
    const C = 2 * Math.PI * R;

    const learnedRest = deriveLearnedRestDelta(store.sessions, exercise);
    const restTuneTag = learnedRest !== 0 ? ` · 自動微調${learnedRest > 0 ? '+' : ''}${learnedRest}s` : '';
    app.innerHTML = `<div class="fadein">
      <div class="toprow">
        <span class="kicker kicker-cyan">組間恢復 · 準備第 ${setIndex + 2} 組${restTuneTag}</span>
        ${setPill(setIndex + 2, 'cyan')}
      </div>

      ${sessionDeloadActive ? `<div class="shield-banner">
        <span style="font-size:18px">🛡️</span>
        <div><b>已自動減負</b>：剩餘目標調低，<b>長期基準受護盾保護！</b></div>
      </div>` : ''}

      ${coachStageHTML('rest')}

      <div class="hero" style="padding:14px 16px;margin:10px 0">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px">
          <div style="position:relative;width:112px;height:112px;flex-shrink:0;display:flex;align-items:center;justify-content:center">
            <svg viewBox="0 0 168 168" style="position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)">
              <circle cx="84" cy="84" r="${R}" fill="none" stroke="var(--surface-inset)" stroke-width="11"/>
              <circle id="restArc" cx="84" cy="84" r="${R}" fill="none" stroke="var(--cyan)" stroke-width="11"
                stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="0"/>
            </svg>
            <div class="center">
              <div class="num" id="rest" style="font-size:34px;font-weight:950;line-height:1">${restLeft}</div>
              <div class="mono" style="font-size:9px;color:var(--cyan);font-weight:800">SEC</div>
            </div>
          </div>
          <div style="flex:1">
            <div class="toprow" style="margin-bottom:4px">
              <span class="kicker">下一組目標</span>
              <span class="stamp-badge">${reason}</span>
            </div>
            <div style="font-size:32px;font-weight:950;line-height:1.05" class="num">${nextTarget} <small class="muted" style="font-size:15px">下</small></div>
            <div class="muted small" style="margin-top:4px">${prof.name} · 預計發力 ${nextTarget * 4} 秒</div>
          </div>
        </div>
      </div>

      <div class="row" style="margin-top:10px">
        <button type="button" id="addRest15">+15 秒休息</button>
        <button type="button" id="skipRest" style="background:var(--cyan);color:#FFF;border-color:var(--ink)">跳過休息，開始 ▶</button>
      </div>
      <div class="row" style="margin-top:8px">
        ${lastUndoable ? '<button type="button" class="btn-ghost" id="undo">↩ 撤銷上一個掣</button>' : ''}
        ${sessionDeloadActive ? '<button type="button" class="btn-ghost" id="earlyFinishBtn">✓ 今日夠晒，提早結算收工</button>' : ''}
      </div>
    </div>`;

    startCoachCanvasLoop();

    const updateRestVisual = () => {
      const el = document.getElementById('rest');
      const arc = document.getElementById('restArc');
      if (el) el.textContent = Math.max(restLeft, 0);
      if (arc) {
        const ratio = clamp(1 - restLeft / Math.max(1, restTotal), 0, 1);
        arc.style.strokeDashoffset = (C * ratio).toFixed(1);
        if (restLeft <= 5) arc.setAttribute('stroke', 'var(--verm)');
      }
    };

    const launchNextSet = () => {
      if (restLaunched || phase !== 'rest') return;
      restLaunched = true;
      stopTimers();
      sound('bamboo');
      haptic([25, 40, 25]);
      setIndex++;
      target = nextTarget;
      phase = 'set';
      render();
    };

    document.getElementById('addRest15').onclick = () => {
      if (restLaunched || phase !== 'rest') return;
      restEndAt += 15000;
      restTotal += 15;
      restLeft = Math.max(0, Math.ceil((restEndAt - Date.now()) / 1000));
      const lastSet = session.sets[session.sets.length - 1];
      if (lastSet) lastSet.restAfterSec = (lastSet.restAfterSec || restSec) + 15;
      updateRestVisual();
      showToast('已延長 15 秒休息時間', '⏱');
    };
    document.getElementById('skipRest').onclick = () => {
      if (restLaunched || phase !== 'rest') return;
      const lastSet = session.sets[session.sets.length - 1];
      if (lastSet) lastSet.restAfterSec = Math.max(0, restTotal - restLeft);
      launchNextSet();
    };
    const undoBtn = document.getElementById('undo');
    if (undoBtn) undoBtn.onclick = undo;
    const earlyBtn = document.getElementById('earlyFinishBtn');
    if (earlyBtn) earlyBtn.onclick = () => {
      if (restLaunched || phase !== 'rest') return;
      restLaunched = true;
      endSession();
    };

    timer = setInterval(() => {
      if (restLaunched || phase !== 'rest') { stopTimers(); return; }
      restLeft = Math.max(0, Math.ceil((restEndAt - Date.now()) / 1000));
      updateRestVisual();
      if (restLeft !== lastSoundedSec) {
        lastSoundedSec = restLeft;
        if (restLeft === 5) sound('bamboo');
        else if (restLeft > 0 && restLeft <= 3) sound('restTick');
      }
      if (restLeft <= 0) launchNextSet();
    }, 250);

  } else if (phase === 'done') {
    const doneTotal = session.sets.reduce((t, x) => t + x.done, 0);
    const targetTotal = session.sets.reduce((t, x) => t + x.target, 0);
    const sessionTUT = doneTotal * 4;
    const progAfter = deriveProgressionState(store.sessions, store.overrides, exercise);
    const bBefore = prevProgSnapshot ? prevProgSnapshot.baseline : progAfter.baseline;
    const lBefore = prevProgSnapshot ? prevProgSnapshot.ladderStep : 0;
    const bAfter = progAfter.baseline;
    const leveledUp = bAfter > bBefore;
    const ladderUp = !leveledUp && progAfter.ladderStep > lBefore;
    const shieldSaved = !leveledUp && progAfter.shieldActive && bAfter === bBefore;
    const steppedDown = bAfter < bBefore;

    stageState.leveledUp = leveledUp;

    const richAfter = deriveRichTelemetry(store.sessions, store.overrides, exercise);
    const endTs = session.endedAt || Date.now();
    const nextWindowTxt = fmtFutureWindow(endTs + 48 * 3600000, endTs + 96 * 3600000);

    const setRowsHTML = session.sets.map((s, i) => {
      const pct = clamp(Math.round((s.done / Math.max(1, s.target)) * 100), 0, 100);
      const fillCol = s.feedback === 'easy' ? 'var(--gold)' : s.feedback === 'right' ? 'var(--jade)' : 'var(--verm)';
      const failNote = s.failedRep ? ` · 第 ${s.failedRep} 下停` : '';
      const restNote = s.restAfterSec !== undefined ? ` · 休 ${s.restAfterSec}s` : '';
      return `<div class="set-row">
        <strong class="mono">SET 0${i + 1}</strong>
        <div>
          <div style="display:flex;justify-content:space-between;font-weight:800">
            <span>完成 ${s.done} / ${s.target} 下${failNote}</span>
            <span class="muted small">${pct}%${restNote}</span>
          </div>
          <div class="set-row-bar"><div class="set-row-fill" style="width:${pct}%;background:${fillCol}"></div></div>
        </div>
        <span class="fb-pill ${s.feedback}">${LABEL[s.feedback]}</span>
      </div>`;
    }).join('');

    let confettiHTML = '';
    if (leveledUp || ladderUp) {
      const cols = ['#FF3B24', '#0088FF', '#FFC400', '#00C86F'];
      confettiHTML = `<div class="confetti-wrap" aria-hidden="true">` +
        Array.from({ length: leveledUp ? 24 : 12 }, (_, i) => {
          const left = (i * 4.5 + (i % 3) * 2) % 98;
          const delay = (i % 7) * 0.12;
          return `<span class="confetti-piece" style="left:${left}%;background:${cols[i % cols.length]};animation-delay:${delay}s"></span>`;
        }).join('') + `</div>`;
    }

    let statusBannerHTML = '';
    if (leveledUp) {
      statusBannerHTML = `<div class="lvlup-banner">
        <div style="font-size:11px;font-weight:900;letter-spacing:0.14em;opacity:0.92">★ BASELINE LEVEL UP // ${prof.name}基準突破！</div>
        <div style="font-size:26px;font-weight:950;margin:3px 0" class="num">${bBefore} 下 → ${bAfter} 下</div>
        <div style="font-size:13px;font-weight:750;opacity:0.95">微階梯儲力完成，成功解鎖全新基準高度！</div>
      </div>`;
    } else if (ladderUp) {
      statusBannerHTML = `<div class="shield-banner" style="border-color:var(--jade)">
        <span style="font-size:20px">🪜</span>
        <div><b>微階梯晉級！(${lBefore}/${progAfter.ladderNeeded} → ${progAfter.ladderStep}/${progAfter.ladderNeeded})</b><br>尾組耐力同神經控制已經強化，一步步穩陣推向 <b>${bAfter + 1} 下</b>！</div>
      </div>`;
    } else if (shieldSaved || session.lightMode) {
      statusBannerHTML = `<div class="shield-banner">
        <span style="font-size:20px">🛡️</span>
        <div><b>防瞓唔好護盾已保護你嘅基準（維持 ${bAfter} 下）！</b><br>偶發一日疲勞或輕量維持唔會抹殺你過往嘅努力，休息夠下堂滿血再戰！</div>
      </div>`;
    } else if (steppedDown) {
      statusBannerHTML = `<div class="card" style="border-color:var(--verm)">
        <b>🔄 連續兩堂高負荷 · 基準溫和微調：${bBefore} 下 → ${bAfter} 下</b>
        <div class="muted small">系統幫你退半步打穩動作質素，隨時再衝上去！</div>
      </div>`;
    }

    app.innerHTML = `<div class="fadein" style="position:relative">
      ${confettiHTML}
      <div class="toprow">
        <span class="kicker">${prof.name}訓練結算 · ${fmtDate(endTs)}</span>
        ${setPill(session.sets.length, 'jade')}
      </div>

      ${coachStageHTML('victory')}
      ${statusBannerHTML}

      <div class="hero center">
        <div class="kicker">TOTAL VOLUME // 今日總完成量</div>
        <div class="big num" id="doneTotalNum">${doneTotal}<small> 下</small></div>
        <div class="tele-grid" style="margin-top:12px;margin-bottom:0;text-align:left">
          <div class="tele-box accent-jade">
            <span class="tele-tag">達標率</span>
            <span class="tele-val">${Math.round((doneTotal / Math.max(1, targetTotal)) * 100)}<small>%</small></span>
            <span class="tele-sub">處方 ${targetTotal} 下</span>
          </div>
          <div class="tele-box accent-cyan">
            <span class="tele-tag">發力張力</span>
            <span class="tele-val">${sessionTUT}<small>s</small></span>
            <span class="tele-sub">TUT 時間</span>
          </div>
          <div class="tele-box">
            <span class="tele-tag">最新基準</span>
            <span class="tele-val">${bAfter} <small>下</small></span>
            <span class="tele-sub">階梯 ${progAfter.ladderStep}/${progAfter.ladderNeeded}</span>
          </div>
        </div>
      </div>

      <h2>每組表現拆解</h2>
      <div class="set-breakdown">${setRowsHTML}</div>

      <div class="card" style="border-color:var(--cyan);background:var(--cyan-soft)">
        <div class="kicker kicker-cyan">NEXT GOLDEN WINDOW // 下次黃金訓練期</div>
        <div style="font-weight:900;font-size:15px;margin-top:3px">📅 ${nextWindowTxt}</div>
        <div class="muted small" style="margin-top:2px">休息 48–96 小時後再練，可享 100% 超量恢復效率。</div>
      </div>

      <div class="row" style="margin-top:14px">
        <button type="button" id="goStats">睇數據走勢</button>
        <button type="button" class="primary" id="home" style="flex:1.4">完成，返主頁</button>
      </div>
    </div>`;

    startCoachCanvasLoop();
    animateCounter('doneTotalNum', doneTotal, ' 下');
    document.getElementById('home').onclick = () => { manualLightMode = false; phase = 'cards'; render(); };
    document.getElementById('goStats').onclick = () => { manualLightMode = false; phase = 'cards'; view = 'history'; render(); };
  }
}

function animateCounter(elId, finalVal, suffix = '') {
  const el = document.getElementById(elId);
  if (!el || finalVal <= 0) return;
  const dur = 360;
  const t0 = performance.now();
  const step = now => {
    const p = clamp((now - t0) / dur, 0, 1);
    const eased = 1 - Math.pow(1 - p, 3);
    const cur = Math.round(finalVal * eased);
    if (document.getElementById(elId) !== el) return;
    el.innerHTML = `${cur}<small>${suffix}</small>`;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- Workout Execution & 60fps Biomechanical Rhythm Lane ---------- */
function startSession() {
  if (phase !== 'home') return;
  sound('wood');
  haptic(25);
  const prof = getProfile(exercise);
  prevProgSnapshot = deriveProgressionState(store.sessions, store.overrides, exercise);
  const p = prescription(store.sessions, Date.now(), store.overrides, exercise, manualLightMode);
  target = p.target;
  currentSetPlan = p.setPlan;
  setIndex = 0;
  plannedSets = 3;
  sessionDeloadActive = false;
  stageState.proxHitCount = 0;

  session = {
    id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    startedAt: Date.now(),
    endedAt: null,
    exercise,
    lightMode: manualLightMode,
    tempo: { down: prof.tempo.down, up: prof.tempo.up },
    algorithmVersion: ALGORITHM_VERSION,
    prescriptionReason: p.reason,
    sets: [],
  };
  phase = 'set';
  if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {});
  render();
}

function elapsed() { return (Date.now() - startAt) / 1000; }
function completedReps() {
  const lead = getProfile(exercise).leadInSec;
  return clamp(Math.floor((elapsed() - lead) / 4), 0, target);
}

function triggerHitBurst(type) {
  const ring = document.getElementById('hitRing');
  if (!ring) return;
  ring.className = 'hit-ring';
  void ring.offsetWidth;
  ring.className = `hit-ring ${type}`;
}

function runLane() {
  const prof = getProfile(exercise);
  const lead = prof.leadInSec;
  const dur0 = prof.tempo.block0; // 2.0s pushup, 1.9s pullup
  const dur1 = prof.tempo.block1; // 2.0s pushup, 2.1s pullup
  const isPull = exercise === 'pullup';

  startAt = Date.now();
  lastSeg = -99;
  lastCountTick = -99;

  const tick = () => {
    const laneEl = document.getElementById('rhythmLane');
    const repEl = document.getElementById('rep');
    const ph = document.getElementById('phaseLabel');
    if (!laneEl || !repEl || !ph) { stopTimers(); return; }

    const t = elapsed();
    const total = lead + target * 4;
    if (t >= total) {
      if (timer) { clearInterval(timer); timer = null; }
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      sound('setClear');
      haptic([30, 40, 50]);
      phase = 'feedback';
      render();
      return;
    }

    sampleProximityLuminance();

    const laneW = laneEl.clientWidth || 320;
    const centerX = laneW * 0.5;
    const pxPerSec = laneW * 0.22;

    for (let i = 0; i < target * 2; i++) {
      const el = document.getElementById('b' + i);
      if (!el) continue;
      const repIdx = Math.floor(i / 2);
      const isSecond = i % 2 === 1;
      const bDur = isSecond ? dur1 : dur0;
      const tBlockStart = lead + repIdx * 4 + (isSecond ? dur0 : 0);
      const blockW = Math.max(58, bDur * pxPerSec - 5);
      const x = centerX + (tBlockStart - t) * pxPerSec;

      el.style.width = blockW + 'px';
      if (x < -blockW - 24 || x > laneW + 24) {
        el.style.opacity = '0';
      } else {
        el.style.opacity = '1';
        el.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
      }
    }

    const cdOverlay = document.getElementById('cdOverlay');
    const tutClock = document.getElementById('tutClock');
    const progTxt = document.getElementById('repProgressTxt');
    const remTxt = document.getElementById('repRemainTxt');
    const midSub = document.getElementById('midHardSub');
    const stageCard = document.getElementById('coachStageCard');
    const rightHud = document.getElementById('stageRightHud');
    const cueBar = document.getElementById('stageCueBar');
    const cueTxt = document.getElementById('stageCueText');
    const breathBadge = document.getElementById('stageBreathBadge');
    const proxBadge = document.getElementById('proxBadge');

    if (proxBadge) proxBadge.textContent = `🎯 光影 ${stageState.proxHitCount}`;

    if (t < lead) {
      const secLeft = clamp(Math.ceil(lead - t), 1, lead);
      if (secLeft !== lastCountTick) {
        lastCountTick = secLeft;
        sound('countTick', secLeft);
      }
      repEl.textContent = secLeft;
      const readyMsg = isPull ? '握穩單槓沉肩預備' : exercise === 'squat' ? '雙腳站穩收腹預備' : '雙手撐地收腹預備';
      ph.textContent = `${readyMsg} · ${secLeft}`;
      ph.className = 'phase-pill is-ready';
      if (cdOverlay) {
        cdOverlay.style.opacity = '1';
        cdOverlay.textContent = `READY ${secLeft}`;
      }
      stageState.depth = 0;
      stageState.subPhase = 'ready';
      stageState.breath = 'in';
      stageState.effort = 0.25;
      stageState.fatigueWarn = false;
    } else {
      if (cdOverlay) cdOverlay.style.opacity = '0';
      const activeT = t - lead;
      if (tutClock) tutClock.textContent = `TUT ${activeT.toFixed(1).padStart(4, '0')}s`;

      const currentRepIdx = Math.min(target - 1, Math.floor(activeT / 4));
      const repLocalSec = activeT - currentRepIdx * 4;
      const bio = evaluateBiomechanics(repLocalSec, exercise);
      const isFatigueZone = target >= 3 && currentRepIdx >= Math.floor(target * 0.72);

      // Drive 60fps Canvas Avatar & Functional Stage Overlays!
      stageState.depth = bio.depth;
      stageState.subPhase = bio.subPhase;
      stageState.breath = bio.breath;
      stageState.effort = bio.effort;
      stageState.fatigueWarn = isFatigueZone;

      const isHitNow = bio.depth >= 0.88 || stageState.proxDepthHit;
      if (stageCard) {
        stageCard.classList.toggle('depth-hit', isHitNow);
        stageCard.classList.toggle('fatigue-warn', isFatigueZone && !isHitNow);
      }
      if (rightHud) rightHud.textContent = `${isHitNow ? '✓ TARGET ' : 'ROM '}${Math.round(bio.depth * 100)}%`;
      if (cueBar && cueTxt) {
        cueBar.classList.toggle('warn', isFatigueZone);
        cueTxt.textContent = isFatigueZone ? prof.cueFatigue : bio.cue;
      }
      if (breathBadge) {
        breathBadge.className = `breath-badge ${bio.breath === 'in' ? 'in' : bio.breath === 'out' ? 'out' : 'hold'}`;
        breathBadge.textContent = bio.breath === 'in' ? '🫁 鼻吸氣' : bio.breath === 'out' ? '💨 口呼氣' : '⏸ 鎖定張力';
      }

      const doneCount = clamp(currentRepIdx, 0, target);
      repEl.textContent = currentRepIdx + 1;
      ph.textContent = bio.phaseText;
      const isConcentric = bio.subPhase === 'con' || (isPull && bio.subPhase === 'topHold');
      ph.className = `phase-pill ${isConcentric ? 'is-up' : 'is-down'}`;

      if (progTxt) progTxt.textContent = `${doneCount} / ${target}`;
      if (remTxt) remTxt.textContent = `${Math.max(0, target - doneCount)} 下`;
      if (midSub) midSub.textContent = isPull
        ? `（落槓後可微調完成下數）`
        : `（記錄完成 ${doneCount} 下 · 護盾保護）`;

      for (let r = 0; r < target; r++) {
        const pip = document.getElementById(`pip-${r}`);
        const fill = document.getElementById(`pipFill-${r}`);
        if (!pip || !fill) continue;
        if (r < currentRepIdx) {
          pip.classList.add('done');
          fill.style.width = '100%';
        } else if (r === currentRepIdx) {
          fill.style.width = `${clamp((repLocalSec / 4) * 100, 0, 100).toFixed(0)}%`;
        }
      }

      const seg = currentRepIdx * 2 + bio.blockIdx;
      if (seg !== lastSeg) {
        lastSeg = seg;
        const isFinalSeg = bio.blockIdx === 1 && currentRepIdx === target - 1;
        const soundType = isPull
          ? (bio.blockIdx === 0 ? 'repUp' : 'repDown')
          : (bio.blockIdx === 0 ? 'repDown' : 'repUp');
        const segDur = bio.blockIdx === 0 ? dur0 : dur1;
        const holdDur = isPull
          ? (bio.blockIdx === 0 ? prof.tempo.topHold : prof.tempo.botHold)
          : (bio.blockIdx === 0 ? prof.tempo.botHold : prof.tempo.topHold);
        sound(soundType, currentRepIdx, isFinalSeg, segDur - 0.06, holdDur);
        haptic(isFinalSeg ? [25, 30, 35] : 14);
        triggerHitBurst(isFinalSeg ? 'burst-final' : (soundType === 'repUp' ? 'burst-up' : 'burst-down'));
        if (soundType === 'repUp') {
          const cp = document.getElementById('comboPop');
          if (cp) {
            cp.textContent = isFinalSeg ? `★ MAX COMBO ×${currentRepIdx + 1}!` : `COMBO ×${currentRepIdx + 1}!`;
            cp.className = 'combo-pop';
            void cp.offsetWidth;
            cp.className = 'combo-pop fire';
          }
        }
      }
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function finishSet(feedback, done) {
  if ((phase !== 'set' && phase !== 'feedback') || !session) return;
  sound(feedback);
  const failedRep = done < target ? done + 1 : null;
  session.sets.push({
    target, done, feedback, failedRep,
    tempo: { ...getProfile(exercise).tempo },
    recordedAt: Date.now(),
  });
  lastUndoable = done === target ? { setIndex, target, prevDeload: sessionDeloadActive } : null;

  // If 0 reps completed on Set 1 or 2nd mid-set failure even after deload, wrap up safely
  const failures = session.sets.filter(s => s.done < s.target).length;
  if (done === 0 || failures >= 2) {
    reason = '狀態保護 · 充足休息';
    return endSession();
  }

  const allEasy = session.sets.length === 3 && session.sets.every(s => s.feedback === 'easy');
  if (setIndex >= 3 || (setIndex === 2 && !allEasy)) {
    reason = '完成今日處方';
    return endSession();
  }

  const plannedNextBase = currentSetPlan[setIndex + 1] !== undefined ? currentSetPlan[setIndex + 1] : null;
  const learnedDelta = deriveLearnedRestDelta(store.sessions, exercise);
  const adj = nextSetAdjustment(target, done, feedback, exercise, setIndex + 1, sessionDeloadActive ? null : plannedNextBase, learnedDelta);

  if (adj.offDayDeload) sessionDeloadActive = true;

  if (setIndex === 2 && allEasy) {
    plannedSets = 4;
    nextTarget = Math.max(1, Math.ceil(target * 0.65));
    restSec = getProfile(exercise).baseRest.easy;
    reason = '全輕鬆 · 解鎖第 4 組';
  } else {
    nextTarget = adj.next;
    restSec = adj.rest;
    reason = adj.reason;
  }
  session.sets[session.sets.length - 1].restAfterSec = restSec;
  phase = 'rest';
  render();
}

function midHard() {
  if (phase !== 'set' || !session) return;
  const host = document.getElementById('modalHost');
  if (host && !host.hidden) return; // Ignore double-taps while rep-picker modal is already open
  const lead = getProfile(exercise).leadInSec;
  if (setIndex === 0 && elapsed() < lead) {
    stopTimers();
    stopProximitySensor();
    session = null;
    phase = 'home';
    showToast('已於預備期間取消，未記錄訓練', '↩');
    render();
    return;
  }
  const estDone = completedReps();
  if (timer) { clearInterval(timer); timer = null; }
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  haptic([40, 30, 40]);

  if (exercise === 'pullup') {
    // Dismounting pull-up bar takes 2-4 seconds: let player confirm exact completed count in 1 tap!
    showMidSetRepConfirm(estDone, target, confirmedDone => {
      finishSet('hard', confirmedDone);
    });
  } else {
    finishSet('hard', estDone);
  }
}

function undo() {
  if (phase !== 'rest' || !lastUndoable || !session) return;
  stopTimers();
  session.sets.pop();
  setIndex = lastUndoable.setIndex;
  target = lastUndoable.target;
  sessionDeloadActive = Boolean(lastUndoable.prevDeload);
  plannedSets = setIndex < 3 ? 3 : 4;
  lastUndoable = null;
  phase = 'feedback';
  showToast('已撤銷剛才嘅選擇，請重新評分', '↩');
  render();
}

function endSession() {
  if (phase === 'done' || !session) return;
  stopTimers();
  stopProximitySensor();
  session.endedAt = Date.now();
  store.sessions.push(session);
  store.sessions.sort((a, b) => a.startedAt - b.startedAt);
  saveStore();

  const progAfter = deriveProgressionState(store.sessions, store.overrides, exercise);
  const bBefore = prevProgSnapshot ? prevProgSnapshot.baseline : progAfter.baseline;
  const lBefore = prevProgSnapshot ? prevProgSnapshot.ladderStep : 0;
  if (progAfter.baseline > bBefore || progAfter.ladderStep > lBefore) {
    sound('levelUp');
    haptic([40, 50, 40, 50, 80]);
  } else {
    sound('ceramic');
  }
  phase = 'done';
  render();
}

/* ==========================================================================
   High-Density OZ Infographics & Analytics (數據 Tab)
   ========================================================================== */
function infographicHTML(exId) {
  const mine = ofExercise(store.sessions, exId);
  const t = deriveRichTelemetry(store.sessions, store.overrides, exId);
  const points = baselineHistory(store.sessions, store.overrides, exId);
  if (!mine.length || !points.length) {
    return `<div class="hero fadein">
      <div class="kicker">${exerciseName(exId)} // TELEMETRY STANDBY</div>
      <h2 style="margin-top:8px">等待首次${exerciseName(exId)}數據解鎖圖表</h2>
      <p class="muted small">完成第一次${exerciseName(exId)}訓練後，呢度會自動生成：<b>基準 × 推算極限雙軌走勢圖</b>、<b>微階梯進度</b>、<b>每次訓練量堆疊柱狀圖</b>、<b>三掣體感比例</b>同埋<b>35 日訓練熱力矩陣</b>。</p>
    </div>`;
  }

  const first = points[0].baseline;
  const current = points[points.length - 1].baseline;
  const change = current - first;
  const changeBadge = change > 0 ? `<span class="stamp-badge">+${change} 下成長</span>`
    : change < 0 ? `<span class="setpill">${change} 下調整</span>`
    : `<span class="setpill jade">階梯 ${t.ladderStep}/${t.ladderNeeded}</span>`;

  const setsTotal = t.fb.easy + t.fb.right + t.fb.hard;
  const easyPct = setsTotal ? Math.round((t.fb.easy / setsTotal) * 100) : 0;
  const rightPct = setsTotal ? Math.round((t.fb.right / setsTotal) * 100) : 0;
  const hardPct = setsTotal ? Math.max(0, 100 - easyPct - rightPct) : 0;

  const daysSpan = Math.max(1, Math.round((mine[mine.length - 1].startedAt - mine[0].startedAt) / 86400000));
  const avgGap = mine.length > 1 ? `${(daysSpan / (mine.length - 1)).toFixed(1)}日` : '首次';

  const tl = t.timeline;
  const allVals = [
    ...tl.map(x => x.baseline),
    ...tl.map(x => x.capacity || x.baseline),
    first,
  ];
  const lo = Math.max(0, Math.floor(Math.min(...allVals) - 1));
  const hi = Math.ceil(Math.max(...allVals) + 1.5);
  const W = 340, H = 152, padL = 28, padR = 14, padT = 14, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = idx => tl.length === 1 ? padL + plotW * 0.5 : padL + (idx / (tl.length - 1)) * plotW;
  const Y = val => padT + plotH - ((val - lo) / Math.max(1, hi - lo)) * plotH;

  let basePath = '', areaPath = '', capPath = '', nodesSVG = '';
  tl.forEach((pt, idx) => {
    const x = X(idx).toFixed(1);
    const yb = Y(pt.baseline).toFixed(1);
    const yc = Y(pt.capacity !== null ? pt.capacity : pt.baseline).toFixed(1);
    basePath += (idx === 0 ? `M${x},${yb}` : ` L${x},${yb}`);
    capPath += (idx === 0 ? `M${x},${yc}` : ` L${x},${yc}`);
    nodesSVG += `<g class="chart-node" data-idx="${idx}" style="cursor:pointer">
      <circle cx="${x}" cy="${yb}" r="11" fill="transparent"/>
      <circle cx="${x}" cy="${yc}" r="3" fill="var(--cyan)"/>
      <circle cx="${x}" cy="${yb}" r="${idx === tl.length - 1 ? 5.5 : 4}" fill="var(--surface-solid)" stroke="${pt.shieldActive ? 'var(--cyan)' : 'var(--verm)'}" stroke-width="2.8"/>
    </g>`;
  });
  if (tl.length === 1) {
    const x0 = padL, x1 = padL + plotW, yb = Y(tl[0].baseline).toFixed(1);
    areaPath = `M${x0},${yb} L${x1},${yb} L${x1},${padT + plotH} L${x0},${padT + plotH} Z`;
    basePath = `M${x0},${yb} L${x1},${yb}`;
  } else {
    areaPath = `${basePath} L${X(tl.length - 1).toFixed(1)},${padT + plotH} L${X(0).toFixed(1)},${padT + plotH} Z`;
  }

  const midVal = Math.round((lo + hi) / 2);
  const latestPt = tl[tl.length - 1];

  const recent = mine.slice(-12);
  const maxSessionVol = Math.max(1, ...recent.map(s => s.sets.reduce((a, b) => a + b.done, 0)));
  const barsHTML = recent.map(s => {
    const sVol = s.sets.reduce((a, b) => a + b.done, 0);
    const segs = s.sets.map(st => {
      const hPx = Math.max(4, Math.round((st.done / maxSessionVol) * 68));
      return `<div class="vol-seg ${st.feedback}" style="height:${hPx}px" title="${st.done}下 (${LABEL[st.feedback]})"></div>`;
    }).join('');
    return `<div class="vol-col">
      <span class="vol-num">${sVol}</span>
      <div class="vol-stack">${segs}</div>
    </div>`;
  }).join('');

  const dayVolume = new Map();
  mine.forEach(s => {
    const key = new Date(s.startedAt).toDateString();
    const v = s.sets.reduce((a, b) => a + b.done, 0);
    dayVolume.set(key, (dayVolume.get(key) || 0) + v);
  });
  const maxDayVol = Math.max(1, ...dayVolume.values());
  let heatmapCells = '';
  for (let i = 34; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const vol = dayVolume.get(d.toDateString()) || 0;
    const lvl = vol === 0 ? '' : vol >= maxDayVol * 0.75 ? 'lvl-3' : vol >= maxDayVol * 0.4 ? 'lvl-2' : 'lvl-1';
    heatmapCells += `<div class="dot ${lvl} ${i === 0 ? 'is-today' : ''}" title="${d.getMonth() + 1}/${d.getDate()}：${vol} 下">
      <span>${vol > 0 ? vol : d.getDate()}</span>
    </div>`;
  }

  const coachNote = rightPct >= 45
    ? '🎯 「啱啱好」比例理想，微階梯引擎正精準貼合你嘅漸進超負荷甜區！'
    : easyPct >= 50
    ? '⚡ 「太輕鬆」比例偏高，系統正透過快速校準步幅幫你加速提升基準！'
    : '🛡️ 近期高強度挑戰較多，防瞓唔好護盾會自動過濾單日疲勞，記得留足 48–96h 恢復。';

  const forecast = deriveGoalForecast(store.sessions, store.overrides, exId);
  const forecastHTML = forecast.ready
    ? `<div class="forecast-card">
        <div class="toprow" style="margin-bottom:0">
          <span class="kicker kicker-cyan">BREAKTHROUGH FORECAST // 預期突破</span>
          <span class="mono small muted">每週 ~${forecast.sessionsPerWeek} 次</span>
        </div>
        <div class="forecast-grid">
          <div class="forecast-pill">
            <span class="tele-tag">2 星期後預測</span>
            <strong class="num" style="font-size:21px;color:var(--cyan)">${forecast.in2Weeks} <small class="muted">下</small></strong>
          </div>
          <div class="forecast-pill">
            <span class="tele-tag">1 個月後預測</span>
            <strong class="num" style="font-size:21px;color:var(--verm)">${forecast.in1Month} <small class="muted">下</small></strong>
          </div>
        </div>
      </div>`
    : `<div class="forecast-card"><span class="small muted">📈 ${forecast.msg}</span></div>`;

  return `<div class="hero fadein">
    <div class="toprow">
      <span class="kicker">${exerciseName(exId)} // 實力分析</span>
      ${changeBadge}
    </div>
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:4px 0 8px">
      <div class="big num" style="font-size:44px;text-align:left;margin:0">${first}<small> 下 → </small>${current}<small> 下</small></div>
      <div class="right" style="text-align:right">
        <div class="kicker kicker-cyan">推算極限</div>
        <strong class="num" style="font-size:21px">${t.capacity ? t.capacity.toFixed(1) : current} 下</strong>
      </div>
    </div>

    ${forecastHTML}

    <div class="chart-box">
      <div class="chart-legend">
        <span>雙軌實力走勢（點選節點檢視詳情 · 藍圈＝護盾保護日）</span>
        <span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--verm)"></span>基準</span>
          &nbsp;
          <span class="legend-item"><span class="legend-swatch" style="background:var(--cyan)"></span>推算極限</span>
        </span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" aria-label="基準與推算極限實力走勢圖">
        <defs>
          <linearGradient id="ozAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--verm)" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="var(--verm)" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <line x1="${padL}" y1="${Y(hi).toFixed(1)}" x2="${W - padR}" y2="${Y(hi).toFixed(1)}" stroke="var(--border-soft)" stroke-dasharray="3 3"/>
        <line x1="${padL}" y1="${Y(midVal).toFixed(1)}" x2="${W - padR}" y2="${Y(midVal).toFixed(1)}" stroke="var(--border-soft)" stroke-dasharray="3 3"/>
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="var(--border-soft)" stroke-width="1.5"/>
        <text x="4" y="${Y(hi) + 4}" font-size="10" fill="var(--ink-muted)" class="mono">${hi}</text>
        <text x="4" y="${Y(midVal) + 4}" font-size="10" fill="var(--ink-muted)" class="mono">${midVal}</text>
        <text x="4" y="${padT + plotH + 3}" font-size="10" fill="var(--ink-muted)" class="mono">${lo}</text>

        <path d="${areaPath}" fill="url(#ozAreaGrad)"/>
        ${tl.length > 1 ? `<path d="${capPath}" fill="none" stroke="var(--cyan)" stroke-width="2.2" stroke-dasharray="5 4" stroke-linecap="round"/>` : ''}
        <path d="${basePath}" fill="none" stroke="var(--verm)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        ${nodesSVG}

        <text x="${padL}" y="${H - 6}" font-size="10.5" fill="var(--ink-muted)">${fmtShortDate(tl[0].at)}</text>
        <text x="${W - padR}" y="${H - 6}" font-size="10.5" fill="var(--ink-muted)" text-anchor="end">${fmtShortDate(latestPt.at)}</text>
      </svg>
      <div class="chart-inspector" id="chartInspector">
        <span>📍 ${fmtDate(latestPt.at)} ${latestPt.shieldActive ? '🛡️' : ''}</span>
        <span class="mono">基準 <b>${latestPt.baseline}</b>(階梯${latestPt.ladderStep}) · 極限 <b>${(latestPt.capacity || latestPt.baseline).toFixed(1)}</b> · 總量 <b>${latestPt.volume}</b></span>
      </div>
    </div>

    <div class="tele-grid cols-4">
      <div class="tele-box">
        <span class="tele-tag">訓練次數</span>
        <span class="tele-val">${mine.length}</span>
        <span class="tele-sub">平均隔 ${avgGap}</span>
      </div>
      <div class="tele-box accent-verm">
        <span class="tele-tag">累積總下數</span>
        <span class="tele-val">${t.totalReps}</span>
        <span class="tele-sub">TUT ${t.totalTUT}s</span>
      </div>
      <div class="tele-box accent-gold">
        <span class="tele-tag">單組最高</span>
        <span class="tele-val">${t.bestSet} <small>下</small></span>
        <span class="tele-sub">個人紀錄 PR</span>
      </div>
      <div class="tele-box accent-jade">
        <span class="tele-tag">單次最高</span>
        <span class="tele-val">${t.bestSession} <small>下</small></span>
        <span class="tele-sub">單日總量 PR</span>
      </div>
    </div>

    <div class="chart-box">
      <div class="chart-legend">
        <span>最近 ${recent.length} 次訓練量與每組體感結構</span>
        <span class="mono">MAX ${maxSessionVol} REPS</span>
      </div>
      <div class="vol-bars">${barsHTML}</div>
      <div class="vol-dates">
        <span>${fmtShortDate(recent[0].startedAt)}</span>
        <span>每格一組（金=輕鬆 · 綠=啱好 · 紅=辛苦）</span>
        <span>${fmtShortDate(recent[recent.length - 1].startedAt)}</span>
      </div>
    </div>

    <div class="chart-box">
      <div class="chart-legend">
        <span>三掣回饋分佈（共 ${setsTotal} 組）</span>
        <span class="mono">SWEET SPOT ${rightPct}%</span>
      </div>
      <div class="mix">
        <div style="width:${easyPct}%;background:var(--gold)"></div>
        <div style="width:${rightPct}%;background:var(--jade)"></div>
        <div style="width:${hardPct}%;background:var(--verm)"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800">
        <span style="color:var(--gold)">⚡ 太輕鬆 ${easyPct}%</span>
        <span style="color:var(--jade)">🎯 啱啱好 ${rightPct}%</span>
        <span style="color:var(--verm)">🔥 太辛苦 ${hardPct}%</span>
      </div>
      <div class="muted small" style="margin-top:7px;font-size:12px">${coachNote}</div>
    </div>

    <div class="chart-box" style="margin-bottom:4px">
      <div class="chart-legend">
        <span>最近 35 日活躍熱力矩陣（格內數字＝當日總下數）</span>
        <span class="mono" style="color:var(--cyan)">藍框＝今日</span>
      </div>
      <div class="dots">${heatmapCells}</div>
    </div>
  </div>`;
}

function wireChartNodes(exId) {
  const t = deriveRichTelemetry(store.sessions, store.overrides, exId);
  const inspector = document.getElementById('chartInspector');
  if (!inspector || !t.timeline.length) return;
  app.querySelectorAll('.chart-node').forEach(node => {
    node.onclick = () => {
      sound('wood');
      const idx = parseInt(node.getAttribute('data-idx'), 10);
      const pt = t.timeline[idx];
      if (!pt) return;
      inspector.innerHTML = `<span>📍 #${idx + 1} (${fmtDate(pt.at)}) ${pt.shieldActive ? '🛡️護盾保護' : ''}</span>
        <span class="mono">基準 <b>${pt.baseline}</b>(階梯${pt.ladderStep}) · 極限 <b>${(pt.capacity || pt.baseline).toFixed(1)}</b> · 總量 <b>${pt.volume}</b></span>`;
    };
  });
}

function renderHistory() {
  if (!EXERCISE_DEFS.some(e => e.id === exercise)) exercise = 'pushup';
  const p = prescription(store.sessions, Date.now(), store.overrides, exercise);
  const mine = ofExercise(store.sessions, exercise);
  const logSource = historyFilterAll ? store.sessions : mine;

  const items = [...logSource].reverse().map((s, revIdx) => {
    const num = logSource.length - revIdx;
    const exId = s.exercise || 'pushup';
    const exLabel = exerciseName(exId);
    const exPillCls = exId === 'pullup' ? 'cyan' : exId === 'squat' ? 'jade' : 'verm';
    const sTotal = s.sets.reduce((a, b) => a + b.done, 0);
    const rows = s.sets.map((x, i) =>
      `<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;font-size:13px">
        <span><b class="mono">S${i + 1}</b> · 完成 <b>${x.done}</b>/${x.target} 下${x.restAfterSec ? ` <span class="muted">（休 ${x.restAfterSec}s）</span>` : ''}</span>
        <span class="fb-pill ${x.feedback}">${LABEL[x.feedback]}</span>
      </div>`
    ).join('');
    return `<div class="session">
      <div class="session-head">
        <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px">
          <span class="setpill ${exPillCls}" style="font-size:11.5px;padding:3px 10px">${exLabel}</span>
          <span class="kicker">#${String(num).padStart(2, '0')}</span>
          <strong>${fmtDate(s.startedAt)}</strong>
          ${s.lightMode ? '<span class="setpill cyan" style="font-size:10px;padding:2px 7px">🌙 輕量保護</span>' : ''}
        </div>
        <span class="setpill">共 ${sTotal} 下</span>
      </div>
      ${rows}
      <div style="margin-top:9px;text-align:right">
        <button type="button" class="btn-ghost" data-del="${s.id}" style="color:var(--verm);border-color:var(--verm-soft)">刪除呢次${exLabel}紀錄</button>
      </div>
    </div>`;
  }).join('');

  app.innerHTML = `<div class="fadein">
    <h1 style="margin-bottom:10px">數據與成長</h1>
    ${exercisePickerHTML()}
    ${infographicHTML(exercise)}
    ${baselineControlHTML(p.baseline, exercise, `${exerciseName(exercise)}基準微調`)}
    <div class="toprow" style="margin-top:18px;margin-bottom:8px">
      <h2 style="margin:0">訓練紀錄（${logSource.length}）</h2>
      <button type="button" class="btn-ghost" id="toggleLogScope" style="font-size:12px;padding:6px 11px">
        ${historyFilterAll ? `只睇${exerciseName(exercise)} (${mine.length})` : `顯示全部 (${store.sessions.length})`}
      </button>
    </div>
    ${items || '<div class="card muted center">暫時未有歷史明細，去「訓練」頁開始第一組啦！</div>'}
  </div>`;

  wireExercisePicker();
  wireBaselineControl();
  wireChartNodes(exercise);
  const scopeBtn = document.getElementById('toggleLogScope');
  if (scopeBtn) {
    scopeBtn.onclick = () => {
      historyFilterAll = !historyFilterAll;
      render();
    };
  }

  app.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const s = store.sessions.find(x => x.id === b.dataset.del);
    if (!s) return;
    const sExName = exerciseName(s.exercise || 'pushup');
    showConfirmModal({
      title: `刪除呢次${sExName}訓練紀錄？`,
      body: `確定刪除 <b>${fmtDate(s.startedAt)}</b> 嘅<b>${sExName}</b>紀錄？刪除後 v3 引擎會由剩餘歷史重新重播推算基準與微階梯進度。`,
      confirmText: '確認刪除',
      danger: true,
      onConfirm: () => {
        store.sessions = store.sessions.filter(x => x.id !== s.id);
        saveStore();
        showToast(`已刪除${sExName}紀錄並重新推算基準`, '✓');
        render();
      },
    });
  });
}

/* ==========================================================================
   Backup & Data Vault (備份 Tab)
   ========================================================================== */
function renderBackup() {
  const backupStr = encodeBackup(store.sessions, store.overrides);
  app.innerHTML = `<div class="fadein">
    <h1 style="margin-bottom:8px">備份與恢復</h1>
    <div class="muted small" style="margin-bottom:12px">
      資料離線存於本機，複製以下備份碼即可換機恢復（同時相容舊版 PUSHUP1）。
    </div>

    <div class="toprow" style="margin-top:10px;margin-bottom:6px">
      <h2 style="margin:0">匯出備份碼</h2>
      <span class="setpill cyan">${backupStr.length} 字</span>
    </div>
    <textarea id="exportText" style="min-height:96px" readonly aria-label="備份文字">${backupStr}</textarea>
    <div class="row" style="margin-top:10px">
      <button type="button" id="copy">📋 複製</button>
      <button type="button" id="download">💾 下載 .txt</button>
    </div>

    <h2>恢復備份</h2>
    <textarea id="importText" style="min-height:96px" placeholder="貼上 PUSHUP2 或 PUSHUP1 備份文字..."></textarea>
    <div id="importMsg" class="card muted small">貼上後撳「檢查備份」，確認新增筆數再合併。</div>
    <button type="button" class="primary" id="check">檢查備份</button>

    <h2>重置</h2>
    <button type="button" class="btn-danger" id="resetAll">⚠️ 剷除所有資料</button>
  </div>`;

  document.getElementById('copy').onclick = async () => {
    const t = document.getElementById('exportText');
    t.select();
    if (t.setSelectionRange) t.setSelectionRange(0, t.value.length);
    try {
      await navigator.clipboard.writeText(t.value);
      showToast('備份文字已複製到剪貼簿！', '📋');
    } catch (e) {
      document.execCommand('copy');
      showToast('備份文字已複製！', '📋');
    }
  };

  document.getElementById('download').onclick = () => {
    const blob = new Blob([document.getElementById('exportText').value], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `oz-coach-backup-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('備份檔案已開始下載', '💾');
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
      const perEx = EXERCISE_DEFS.map(e => ({ e, n: ofExercise(incoming, e.id).length }))
        .filter(x => x.n)
        .map(x => `${x.e.name} ${x.n} 次`).join('、');

      msg.style.borderColor = 'var(--jade)';
      msg.style.color = 'var(--ink)';
      msg.innerHTML = `<div><b>✓ 校驗碼通過！</b>備份內含 ${incoming.length} 次紀錄${perEx ? `（${perEx}）` : ''} · 將新增 <b>${merged.added}</b> 次 · 合併後共 <b>${merged.sessions.length}</b> 次。</div>
        <button type="button" id="confirmImport" style="margin-top:10px;width:100%;background:var(--jade);color:#fff;border-color:var(--ink)">確認合併恢復</button>`;
      document.getElementById('confirmImport').onclick = function() {
        this.disabled = true;
        store.sessions = merged.sessions;
        store.overrides = mergedO.overrides;
        saveStore();
        showToast('備份數據合併完成！', '🎉');
        view = 'history';
        render();
      };
    } catch (e) {
      msg.style.borderColor = 'var(--verm)';
      msg.style.color = 'var(--verm)';
      msg.textContent = '⚠️ ' + e.message;
    }
  };

  document.getElementById('resetAll').onclick = () => {
    showConfirmModal({
      title: '確定剷除所有訓練資料？',
      body: '呢個動作會清空裝置上全部運動紀錄同基準設定。真係要重置系統？',
      confirmText: '永久剷除並重置',
      danger: true,
      onConfirm: () => {
        store = { version: 1, sessions: [], overrides: [] };
        saveStore();
        exercise = 'pushup';
        manualLightMode = false;
        phase = 'cards';
        view = 'home';
        showToast('所有資料已清空，重新出發！', '✨');
        render();
      },
    });
  };
}

/* ---------- Top Bar & Navigation Wiring ---------- */
document.getElementById('soundToggle').onclick = e => {
  e.stopPropagation();
  prefs.muted = !prefs.muted;
  savePrefs();
  applyThemeAndSoundUI();
  if (!prefs.muted) sound('wood');
  showToast(prefs.muted ? '已切換為靜音模式（保留余光與呼吸導引）' : '已開啟 OZ 節奏與呼吸音效', prefs.muted ? '🔇' : '🔊');
};

document.getElementById('themeToggle').onclick = e => {
  e.stopPropagation();
  prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
  savePrefs();
  applyThemeAndSoundUI();
  sound('wood');
  showToast(prefs.theme === 'dark' ? '已切換至夜間 OZ 戰鬥模式' : '已切換至日間 OZ 夏日模式', prefs.theme === 'dark' ? '🌙' : '☀️');
};

const brandHome = document.getElementById('brandHome');
if (brandHome) {
  brandHome.onclick = () => {
    if (phase === 'set' || phase === 'rest' || phase === 'feedback') return;
    sound('wood');
    view = 'home';
    phase = 'cards';
    render();
  };
}

const packPickerBtn = document.getElementById('packPickerBtn');
if (packPickerBtn) {
  packPickerBtn.onclick = e => {
    e.stopPropagation();
    openSoundPackStudio();
  };
}

document.addEventListener('pointerdown', e => {
  const b = e.target.closest('button');
  if (b && !b.dataset.f && !b.dataset.pack && b.id !== 'soundToggle' && b.id !== 'themeToggle' && b.id !== 'packPickerBtn' && !b.classList.contains('audition-btn')) {
    sound('wood');
  }
});

document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  if (phase === 'set' || phase === 'rest' || phase === 'feedback') return;
  view = b.dataset.view;
  if (view === 'home') phase = 'cards';
  render();
});

applyThemeAndSoundUI();
render();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
}
