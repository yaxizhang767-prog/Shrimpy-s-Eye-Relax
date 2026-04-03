/* =============================
   EYE RESET v4 — Speech-Driven
   ============================= */
'use strict';

// ── DOM ──────────────────────────────────────────────────────────────────────
const screens = {
  home:     document.getElementById('screen-home'),
  training: document.getElementById('screen-training'),
  end:      document.getElementById('screen-end'),
  reminder: document.getElementById('screen-reminder'),
};
const els = {
  instructionText: document.getElementById('instruction-text'),
  instructionSub:  document.getElementById('instruction-sub'),
  phaseLabel:      document.getElementById('phase-label'),
  timerDisplay:    document.getElementById('timer-display'),
  ringProgress:    document.getElementById('ring-progress'),
  progressFill:    document.getElementById('progress-fill'),
  progressLabel:   document.getElementById('progress-label'),
  reminderBadge:   document.getElementById('reminder-badge'),
  overlay:         document.getElementById('overlay-reminder'),
  visualHint:      document.getElementById('visual-hint'),
  btnPause:        document.getElementById('btn-pause'),
  btnMusicToggle:  document.getElementById('btn-music-toggle'),
  dots: [
    document.getElementById('dot-1'),
    document.getElementById('dot-2'),
    document.getElementById('dot-3'),
    document.getElementById('dot-4'),
  ],
};

// ── SESSION STATE ─────────────────────────────────────────────────────────────
let sessionActive  = false;
let isPaused       = false;
let abortRequested = false;
let reminderTimer  = null;

// ── AUDIO CONTEXT ─────────────────────────────────────────────────────────────
let audioCtx = null;

function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}
function resumeAudioCtx() {
  try { const c = getAudioCtx(); if (c.state === 'suspended') c.resume(); } catch(e){}
}

function playBeep(type = 'soft') {
  try {
    const ctx = getAudioCtx();
    if (type === 'soft') {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.connect(g); g.connect(ctx.destination);
      osc.type = 'sine'; osc.frequency.value = 528;
      g.gain.setValueAtTime(0, ctx.currentTime);
      g.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.0);
      osc.start(); osc.stop(ctx.currentTime + 1.1);
    } else if (type === 'done') {
      [0, 0.35, 0.7].forEach((delay, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.connect(g); g.connect(ctx.destination);
        o.type = 'sine'; o.frequency.value = [440, 528, 660][i];
        g.gain.setValueAtTime(0, ctx.currentTime + delay);
        g.gain.linearRampToValueAtTime(0.08, ctx.currentTime + delay + 0.06);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 1.5);
        o.start(ctx.currentTime + delay); o.stop(ctx.currentTime + delay + 1.6);
      });
    }
  } catch(e) {}
}

// ── BACKGROUND MUSIC ──────────────────────────────────────────────────────────
let musicNodes = null;
let musicGain  = null;
let musicMuted = false;

function startMusic() {
  if (musicNodes) return;
  try {
    const ctx = getAudioCtx();
    musicGain = ctx.createGain();
    musicGain.gain.setValueAtTime(0, ctx.currentTime);
    musicGain.gain.linearRampToValueAtTime(musicMuted ? 0 : 0.14, ctx.currentTime + 4);
    musicGain.connect(ctx.destination);
    const freqs = [110, 164.81, 220, 261.63, 329.63];
    const vols  = [0.22, 0.16, 0.14, 0.10, 0.08];
    musicNodes = freqs.map((f, i) => {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      g.gain.value = vols[i]; osc.type = 'sine'; osc.frequency.value = f;
      const lfo = ctx.createOscillator(), lfoG = ctx.createGain();
      lfo.type = 'sine'; lfo.frequency.value = 0.07 + i * 0.02;
      lfoG.gain.value = f * 0.003;
      lfo.connect(lfoG); lfoG.connect(osc.frequency); lfo.start();
      osc.connect(g); g.connect(musicGain); osc.start();
      return { osc, lfo };
    });
  } catch(e) {}
}

function stopMusic(immediate = false) {
  if (!musicGain || !musicNodes) return;
  try {
    const ctx = getAudioCtx();
    if (immediate) {
      musicGain.gain.setValueAtTime(0, ctx.currentTime);
      musicNodes.forEach(n => { try { n.osc.stop(); n.lfo.stop(); } catch(e){} });
      musicNodes = null; musicGain = null;
    } else {
      musicGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 3);
      const nodes = musicNodes, mg = musicGain;
      musicNodes = null; musicGain = null;
      setTimeout(() => {
        nodes.forEach(n => { try { n.osc.stop(); n.lfo.stop(); } catch(e){} });
        try { mg.disconnect(); } catch(e){}
      }, 3200);
    }
  } catch(e) {}
}

function pauseMusic() {
  if (!musicGain) return;
  try { const c = getAudioCtx(); musicGain.gain.linearRampToValueAtTime(0, c.currentTime + 0.6); } catch(e){}
}
function resumeMusic() {
  if (!musicGain || musicMuted) return;
  try { const c = getAudioCtx(); musicGain.gain.linearRampToValueAtTime(0.14, c.currentTime + 0.6); } catch(e){}
}
function toggleMusic() {
  musicMuted = !musicMuted;
  els.btnMusicToggle.classList.toggle('muted', musicMuted);
  if (musicGain) {
    try { const c = getAudioCtx(); musicGain.gain.linearRampToValueAtTime(musicMuted ? 0 : 0.14, c.currentTime + 0.4); } catch(e){}
  }
}

// ── VOICE ENGINE ──────────────────────────────────────────────────────────────
let chineseVoice = null;
let isSpeaking   = false;  // global lock: only one utterance active at a time

function initVoice() {
  const load = () => {
    const v = speechSynthesis.getVoices();
    chineseVoice = v.find(x => x.lang === 'zh-CN') || v.find(x => x.lang.startsWith('zh')) || null;
  };
  load();
  if (speechSynthesis.onvoiceschanged !== undefined) speechSynthesis.onvoiceschanged = load;
}

/**
 * Speak one utterance and await its completion.
 *
 * Guarantees:
 *  • speechSynthesis.cancel() before every new utterance → no queue build-up
 *  • hasEnded flag → onend/onerror can only resolve the Promise once
 *  • isSpeaking lock → no second utterance starts before the first finishes
 *  • waitForResume → defers speech start when session is paused
 *  • iOS safeguard timeout → resolves if onend never fires
 */
function speakOne(text, rate = 0.78, pitch = 0.90) {
  return new Promise(resolve => {
    if (!window.speechSynthesis || abortRequested) { resolve(); return; }

    // Poll until not paused, then proceed
    function waitForResume() {
      if (abortRequested) { resolve(); return; }
      if (isPaused) { setTimeout(waitForResume, 80); return; }
      proceed();
    }

    // Poll until isSpeaking lock is free, then wait for resume
    function waitForLock() {
      if (abortRequested) { resolve(); return; }
      if (!isSpeaking) { waitForResume(); return; }
      setTimeout(waitForLock, 80);
    }

    function proceed() {
      if (abortRequested) { resolve(); return; }

      // Cancel any queued or playing speech, release lock
      speechSynthesis.cancel();
      isSpeaking = false;

      // 80 ms gap — lets the browser fully clear its internal queue
      setTimeout(() => {
        if (abortRequested) { resolve(); return; }

        let hasEnded = false;

        function done() {
          if (hasEnded) return;
          hasEnded   = true;
          isSpeaking = false;
          clearTimeout(safeguard);
          resolve();
        }

        const utt   = new SpeechSynthesisUtterance(text);
        utt.lang    = 'zh-CN';
        if (chineseVoice) utt.voice = chineseVoice;
        utt.rate    = rate;
        utt.pitch   = pitch;
        utt.volume  = 1;
        utt.onend   = done;
        utt.onerror = done;

        // iOS Safari safety net: if onend never fires, resolve after generous timeout
        const safeguard = setTimeout(done, Math.max(5000, text.length * 280 + 3000));

        isSpeaking = true;
        speechSynthesis.speak(utt);
      }, 80);
    }

    if (isSpeaking) waitForLock();
    else waitForResume();
  });
}

/**
 * Pause-aware delay. Does not count down while isPaused.
 */
function wait(ms) {
  return new Promise(resolve => {
    let remaining = ms;
    let last = Date.now();
    function tick() {
      if (abortRequested) { resolve(); return; }
      const now = Date.now();
      if (!isPaused) remaining -= (now - last);
      last = now;
      if (remaining <= 0) resolve();
      else setTimeout(tick, Math.min(60, remaining));
    }
    tick();
  });
}

/**
 * Speak each word as a separate utterance with a silent gap between.
 * Never concatenated — each number is its own speechSynthesis call.
 */
async function speakCount(words, gap = 750) {
  for (const w of words) {
    if (abortRequested) return;
    while (isPaused && !abortRequested) await wait(60);
    await speakOne(w);
    await wait(gap);
  }
}

// ── VISUAL HELPERS ────────────────────────────────────────────────────────────
function showScreen(name) {
  Object.entries(screens).forEach(([k, el]) => el.classList.toggle('active', k === name));
}

function renderHint(type) {
  const el = els.visualHint;
  el.innerHTML = '';
  if (type === 'press') {
    el.innerHTML = '<div class="hint-press">👆</div>';
  } else if (type === 'blink') {
    el.innerHTML = '<div class="hint-blink"><div class="hint-blink-eye"></div></div>';
  } else if (type === 'rotate-cw') {
    el.innerHTML = '<div class="hint-rotate cw"></div>';
  } else if (type === 'rotate-ccw') {
    el.innerHTML = '<div class="hint-rotate ccw"></div>';
  } else if (type === 'nearfar-near' || type === 'nearfar-far') {
    const na = type === 'nearfar-near' ? 'active' : '';
    const fa = type === 'nearfar-far'  ? 'active' : '';
    el.innerHTML = `<div class="hint-nearfar">
      <div class="dot-near ${na}"></div>
      <span style="font-size:11px;color:var(--text-muted)">近</span>
      <div class="line"></div>
      <span style="font-size:11px;color:var(--text-muted)">远</span>
      <div class="dot-far ${fa}"></div>
    </div>`;
  }
}

function updateDots(phase) {
  els.dots.forEach((dot, i) => {
    dot.classList.remove('active', 'done');
    if (i + 1 < phase)        dot.classList.add('done');
    else if (i + 1 === phase) dot.classList.add('active');
  });
}

function setInstruction(text, sub) {
  els.instructionText.style.opacity   = '0';
  els.instructionText.style.transform = 'scale(0.94)';
  els.instructionSub.style.opacity    = '0';
  setTimeout(() => {
    els.instructionText.textContent = text;
    els.instructionSub.textContent  = sub || '';
    els.instructionText.style.transition = 'opacity .4s ease,transform .4s ease';
    els.instructionText.style.opacity    = '1';
    els.instructionText.style.transform  = 'scale(1)';
    els.instructionSub.style.transition  = 'opacity .4s ease';
    els.instructionSub.style.opacity     = '1';
  }, 150);
}

function pulseRing() {
  els.ringProgress.style.transition      = 'none';
  els.ringProgress.style.strokeDashoffset = '326.73';
  setTimeout(() => {
    els.ringProgress.style.transition      = 'stroke-dashoffset 6s linear';
    els.ringProgress.style.strokeDashoffset = '0';
  }, 60);
}

function setProgress(fraction) {
  const p = Math.round(Math.min(fraction, 1) * 100);
  els.progressFill.style.width    = p + '%';
  els.progressLabel.textContent   = p + '%';
}

const PHASE_NAMES = ['', '揉压眉眼', '眨眼润眼', '眼球转动', '看近看远'];

function setupPhase(phase, hint, text, sub, label) {
  updateDots(phase);
  els.phaseLabel.textContent = `第 ${phase} 步 / 4 · ${label || PHASE_NAMES[phase]}`;
  renderHint(hint || 'none');
  setInstruction(text, sub);
  pulseRing();
  playBeep('soft');
}

// ── SESSION RUNNER ────────────────────────────────────────────────────────────
const CN = ['一','二','三','四','五','六','七','八','九','十'];
const TOTAL_STEPS = 57;

async function runSession() {
  let step = 0;
  const progress = () => { setProgress(step / TOTAL_STEPS); step++; };
  const rc = async () => { while (isPaused && !abortRequested) await wait(60); };

  // ── OPENING ──────────────────────────────────────────────────────────────
  updateDots(0);
  els.phaseLabel.textContent = '开始';
  setInstruction('开始放松', '跟着引导放松眼睛');
  renderHint('none');
  pulseRing();
  progress();

  await rc(); if (abortRequested) return;
  await speakOne('宝宝，工作辛苦了。');
  await rc(); if (abortRequested) return;
  await speakOne('现在请放下手机，离开屏幕。');
  await rc(); if (abortRequested) return;
  await speakOne('我们用三分钟的时间，放松一下疲惫的双眼。');
  await rc(); if (abortRequested) return;
  await speakOne('Come on，我们先从放松紧张的眉眼肌肉开始。');
  await wait(1500);

  // ── PHASE 1A : 攒竹穴 ×5 ──────────────────────────────────────────────
  setupPhase(1, 'press', '按压攒竹穴', '眉头内侧', PHASE_NAMES[1]);
  progress();
  await rc(); if (abortRequested) return;
  await speakOne('第一步：揉压放松眉眼肌肉。');
  await rc(); if (abortRequested) return;
  await speakOne('用手指轻轻揉压眉头内侧，保持五秒，然后放松。');
  await rc(); if (abortRequested) return;
  await speakOne('我们一共做五次。');
  await wait(1200);

  for (let n = 0; n < 5; n++) {
    if (abortRequested) return;
    setupPhase(1, 'press', `第${n+1}次\n按压`, '保持 5 秒…', PHASE_NAMES[1]);
    progress();
    await rc(); if (abortRequested) return;
    await speakOne(`第${CN[n]}次，按压。`);
    await speakCount(['一','二','三','四','五'], 800);
    await rc(); if (abortRequested) return;
    await speakOne('放松。');
    await wait(900);
  }

  // ── PHASE 1B : 太阳穴 ×5 ──────────────────────────────────────────────
  setupPhase(1, 'press', '按揉太阳穴', '两侧轻轻按揉', PHASE_NAMES[1]);
  progress();
  await rc(); if (abortRequested) return;
  await speakOne('接下来，轻轻按揉两侧太阳穴，保持五秒，然后放松。');
  await rc(); if (abortRequested) return;
  await speakOne('我们一共做五次。');
  await wait(1200);

  for (let n = 0; n < 5; n++) {
    if (abortRequested) return;
    setupPhase(1, 'press', `第${n+1}次\n按揉`, '太阳穴 5 秒…', PHASE_NAMES[1]);
    progress();
    await rc(); if (abortRequested) return;
    await speakOne(`第${CN[n]}次，按压。`);
    await speakCount(['一','二','三','四','五'], 800);
    await rc(); if (abortRequested) return;
    await speakOne('放松。');
    await wait(900);
  }

  // ── PHASE 2 : 眨眼 ×10 ────────────────────────────────────────────────
  setupPhase(2, 'blink', '眨眼恢复湿润', '慢慢闭眼，再轻轻睁开', PHASE_NAMES[2]);
  progress();
  await rc(); if (abortRequested) return;
  await speakOne('久盯屏幕不眨眼，是眼睛干涩的关键原因。');
  await rc(); if (abortRequested) return;
  await speakOne('刻意眨眼能够促进泪腺分泌，恢复眼部湿润度。');
  await rc(); if (abortRequested) return;
  await speakOne('现在开始，慢慢闭上眼睛，紧闭一秒，再轻轻睁开。');
  await rc(); if (abortRequested) return;
  await speakOne('我们一共做十次。');
  await wait(1200);

  for (let n = 0; n < 10; n++) {
    if (abortRequested) return;
    setupPhase(2, 'blink', `第${n+1}次`, '闭眼……睁眼', PHASE_NAMES[2]);
    progress();
    await rc(); if (abortRequested) return;
    await speakOne(`第${CN[n]}次。`);
    await wait(300);
    await rc(); if (abortRequested) return;
    await speakOne('闭眼。');
    await wait(1000);
    await rc(); if (abortRequested) return;
    await speakOne('睁眼。');
    await wait(800);
  }

  // ── PHASE 3A : 顺时针 ×10 ─────────────────────────────────────────────
  setupPhase(3, 'rotate-cw', '顺时针转动眼球', '缓慢画圆', PHASE_NAMES[3]);
  progress();
  await rc(); if (abortRequested) return;
  await speakOne('屏幕看久了，眼睛周围的肌肉也会变得僵硬。');
  await rc(); if (abortRequested) return;
  await speakOne('我们通过转动眼球，让眼睛慢慢放松下来。');
  await rc(); if (abortRequested) return;
  await speakOne('首先，顺时针缓慢转动眼球。');
  await wait(1200);

  for (let n = 0; n < 10; n++) {
    if (abortRequested) return;
    setupPhase(3, 'rotate-cw', `第${CN[n]}圈`, '顺时针', PHASE_NAMES[3]);
    progress();
    await rc(); if (abortRequested) return;
    await speakOne(`第${CN[n]}圈。`);
    await wait(2000);
  }

  // ── PHASE 3B : 逆时针 ×10 ─────────────────────────────────────────────
  setupPhase(3, 'rotate-ccw', '逆时针转动眼球', '反方向缓慢画圆', PHASE_NAMES[3]);
  progress();
  await rc(); if (abortRequested) return;
  await speakOne('现在换一个方向，逆时针继续。');
  await wait(1200);

  for (let n = 0; n < 10; n++) {
    if (abortRequested) return;
    setupPhase(3, 'rotate-ccw', `第${CN[n]}圈`, '逆时针', PHASE_NAMES[3]);
    progress();
    await rc(); if (abortRequested) return;
    await speakOne(`第${CN[n]}圈。`);
    await wait(2000);
  }

  // ── PHASE 4 : 看近看远 ×10 ────────────────────────────────────────────
  setupPhase(4, 'nearfar-near', '看近看远\n放松睫状肌', '调节对焦', PHASE_NAMES[4]);
  progress();
  await rc(); if (abortRequested) return;
  await speakOne('长时间看近处，负责对焦的睫状肌会一直处在紧张状态，导致眼睛聚焦能力下降。');
  await rc(); if (abortRequested) return;
  await speakOne('现在，我们通过看远看近来放松睫状肌。');
  await rc(); if (abortRequested) return;
  await speakOne('把手指放在眼前大约三十厘米的位置。');
  await rc(); if (abortRequested) return;
  await speakOne('先看指尖，然后看远处，找一个至少六米以外的固定物体。');
  await rc(); if (abortRequested) return;
  await speakOne('我们重复十次。');
  await wait(1500);

  for (let n = 0; n < 10; n++) {
    if (abortRequested) return;
    setupPhase(4, 'nearfar-near', '看近', `第${n+1}次 · 看指尖`, PHASE_NAMES[4]);
    progress();
    await rc(); if (abortRequested) return;
    await speakOne(`第${CN[n]}次，看近。`);
    await speakCount(['一','二','三'], 900);

    if (abortRequested) return;
    setupPhase(4, 'nearfar-far', '看远', '看 6 米外的物体', PHASE_NAMES[4]);
    await rc(); if (abortRequested) return;
    await speakOne('看远。');
    await speakCount(['一','二','三'], 900);
  }

  // ── ENDING ────────────────────────────────────────────────────────────────
  if (abortRequested) return;
  updateDots(5);
  els.phaseLabel.textContent           = '完成训练 🌿';
  els.ringProgress.style.transition    = 'none';
  els.ringProgress.style.strokeDashoffset = '0';
  setInstruction('完成！', '眼部放松训练结束');
  renderHint('none');
  setProgress(1);
  els.timerDisplay.textContent = '✓';
  playBeep('done');

  await wait(700);
  await rc(); if (abortRequested) return;
  await speakOne('好棒，你完成了一次眼部放松练习。');
  await wait(500);
  await rc(); if (abortRequested) return;
  await speakOne('请记得，公司是老板的，眼睛是自己的，');
  await rc(); if (abortRequested) return;
  await speakOne('别为了遥远的大饼，模糊了自己的双眼。');
  await wait(500);
  await rc(); if (abortRequested) return;
  await speakOne('再忙也记得要休息一下噢。');
  await wait(2000);

  stopMusic(false);
  await wait(600);
  sessionActive = false;
  showScreen('end');
}

// ── START / STOP ──────────────────────────────────────────────────────────────
function startTraining() {
  resumeAudioCtx();
  // Reset all state cleanly before new session
  abortRequested = false;
  isPaused       = false;
  sessionActive  = true;
  isSpeaking     = false;
  if (window.speechSynthesis) speechSynthesis.cancel();

  els.progressFill.style.width  = '0%';
  els.progressLabel.textContent = '0%';
  els.timerDisplay.textContent  = '';
  els.btnPause.textContent      = '⏸ 暂停';
  els.btnPause.classList.remove('paused');

  showScreen('training');
  startMusic();
  runSession().catch(() => {});
}

function stopTraining() {
  abortRequested = true;
  sessionActive  = false;
  isPaused       = false;
  isSpeaking     = false;
  if (window.speechSynthesis) speechSynthesis.cancel();
  stopMusic(true);
  els.btnPause.textContent = '⏸ 暂停';
  els.btnPause.classList.remove('paused');
}

// ── PAUSE / RESUME ────────────────────────────────────────────────────────────
function togglePause() {
  if (!sessionActive) return;
  isPaused = !isPaused;

  if (isPaused) {
    // speechSynthesis.pause() works on Chrome; on iOS the utterance finishes
    // naturally but waitForResume / rc() guards stop the chain advancing.
    if (window.speechSynthesis) speechSynthesis.pause();
    pauseMusic();
    // Freeze ring at current visual position
    const offset = window.getComputedStyle(els.ringProgress).strokeDashoffset;
    els.ringProgress.style.transition      = 'none';
    els.ringProgress.style.strokeDashoffset = offset;
    els.btnPause.textContent = '▶ 继续';
    els.btnPause.classList.add('paused');
  } else {
    if (window.speechSynthesis) speechSynthesis.resume();
    resumeMusic();
    els.btnPause.textContent = '⏸ 暂停';
    els.btnPause.classList.remove('paused');
  }
}

function abortTraining() { stopTraining(); showScreen('home'); }

// ── REMINDER ─────────────────────────────────────────────────────────────────
function loadReminderSettings() {
  const val = localStorage.getItem('reminderInterval') || '40';
  document.querySelectorAll('input[name="interval"]').forEach(r => r.checked = r.value === val);
  els.reminderBadge.textContent = val + '分钟';
  return parseInt(val, 10);
}
function saveReminderSettings() {
  const sel = document.querySelector('input[name="interval"]:checked');
  if (sel) {
    localStorage.setItem('reminderInterval', sel.value);
    els.reminderBadge.textContent = sel.value + '分钟';
    scheduleReminder(parseInt(sel.value, 10));
  }
}
function scheduleReminder(minutes) {
  clearTimeout(reminderTimer);
  if ('Notification' in window) {
    Notification.requestPermission().then(perm => {
      if (perm === 'granted') {
        reminderTimer = setTimeout(() => {
          new Notification('眼部放松提醒 👁️', { body:'已经工作一段时间了，做 3 分钟眼部放松吧！', icon:'icons/icon-192.png' });
          scheduleReminder(minutes);
        }, minutes * 60 * 1000);
      } else { scheduleInAppReminder(minutes); }
    });
  } else { scheduleInAppReminder(minutes); }
}
function scheduleInAppReminder(minutes) {
  clearTimeout(reminderTimer);
  reminderTimer = setTimeout(() => {
    els.overlay.classList.remove('hidden');
    scheduleInAppReminder(minutes);
  }, minutes * 60 * 1000);
}

// ── EVENTS ────────────────────────────────────────────────────────────────────
document.getElementById('btn-start').addEventListener('click', startTraining);
els.btnPause.addEventListener('click', togglePause);
document.getElementById('btn-abort').addEventListener('click', abortTraining);
document.getElementById('btn-again').addEventListener('click', startTraining);
document.getElementById('btn-home').addEventListener('click', () => showScreen('home'));
els.btnMusicToggle.addEventListener('click', toggleMusic);
document.getElementById('btn-reminder-settings').addEventListener('click', () => { loadReminderSettings(); showScreen('reminder'); });
document.getElementById('btn-save-reminder').addEventListener('click', () => { saveReminderSettings(); showScreen('home'); });
document.getElementById('btn-cancel-reminder').addEventListener('click', () => showScreen('home'));
document.getElementById('btn-overlay-start').addEventListener('click', () => { els.overlay.classList.add('hidden'); startTraining(); });
document.getElementById('btn-overlay-dismiss').addEventListener('click', () => { els.overlay.classList.add('hidden'); scheduleInAppReminder(10); });

// ── INIT ──────────────────────────────────────────────────────────────────────
function init() {
  initVoice();
  const interval = loadReminderSettings();
  scheduleReminder(interval);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});
  showScreen('home');
}

init();
