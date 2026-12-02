import { createTranscript } from './xscript.js';
import { loadGloss, glossFor } from './gloss.js';

loadGloss();

let xs = null;

// App shell: hash router + the Trajectory view (data -> analysis -> geometry -> renderers + UI).
import { createRenderer2D } from './renderer2d.js';
import { downloadPNG } from './export.js';
import { createChart } from './chart.js';
import { initStore, saveConversation, saveAudio, getAudio } from './store.js';
import { startLiveRecording, recognitionToTurns } from './live-recording.js';
import { runPipeline, loadMapping } from './pipeline.js';
import { currentConversation, currentId, go, newId, setCurrent, takeIntent } from './app.js';
import { fmtTime } from './transcript.js';
import { esc } from './ui.js';

const $ = (s) => document.querySelector(s);
const stateEl = $('#state');
const visibleSpeakers = new Set(['A', 'B']);
const setState = (s, msg) => {
  stateEl.dataset.state = s;
  stateEl.textContent = { processing: 'Building trajectory…', done: 'Ready', error: msg || 'Something went wrong' }[s];
};
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let model, r2d = null, r3d = null, chart = null, builtKey = '', loadSeq = 0;
let view = '3d', theme = 'paper', T = 0, duration = 1, playing = false, lastTs = 0;
let audioPlayer = null;
let audioURL = null;
let playbackFrame = 0;
let playbackVersion = 0;

let focused = null;           // a moment (event) or word the picture is pointing at
let momentFilter = 'all';
const q = new URLSearchParams(location.search);

// ---------- build the picture for the current conversation ----------
async function loadTrajectory() {
  const seq = ++loadSeq;
  const conv = await currentConversation();
  $('#liveLanguage').value = conv.secondaryLanguage || 'zh';
  const mapping = loadMapping();
  const key = currentId() + '|' + (conv.updated || 0) + '|' + JSON.stringify(mapping);
  if (key === builtKey && model) { applyView(); return; }
  setState('processing');
  releaseAudio(); clearFocus();
  let res;
  try { res = runPipeline(conv, mapping); }
  catch (e) { console.error(e); setState('error', e.message); $('#convTitle').textContent = conv.title || 'Untitled'; return; }
  if (seq !== loadSeq) return;
  model = res.model; duration = model.duration; builtKey = key;
  refreshTranscript();

  $('#play').disabled = false;
  $('#slider').disabled = false;
  $('#moments').disabled = false;
  $('#prevEv').disabled = false;
  $('#nextEv').disabled = false;

  const st = model.stats;
  $('#convTitle').textContent = conv.title || model.meta.id;
  $('#stats').innerHTML =
    `${model.meta.speakers.join(' × ')} · ${fmt(duration)} · ${st.turns} turns<br>` +
    `${st.switchesIntra + st.switchesInter} switches · ${st.repeats} repetitions · ` +
    `follow ${st.followRate == null ? '–' : Math.round(st.followRate * 100) + '%'} · median reply ${st.medianLatency}s`;

  chart && chart.dispose(); chart = createChart($('#chart'), model);
  r2d && r2d.dispose(); r2d = createRenderer2D($('#canvas2d'), model); r2d.onHover(onHover);
  if (r3d) { r3d.dispose(); r3d = null; }
  try {
    const { createRenderer3D } = await import('./renderer3d.js');
    if (seq !== loadSeq) return;
    r3d = createRenderer3D($('#view3d'), model);
    r3d.onHover(onHover);
  } catch (e) {
    console.error(e); r3d = null; view = '2d';
    setState('error', '3D is unavailable (three.js not found). Run "npm install", then restart. Showing 2D.');
  }
  if (q.get('view') === '2d' || q.get('view') === '3d') view = q.get('view');
  if (q.get('theme') === 'ink') theme = 'ink';
  if (q.get('chart') === '0') { $('#chartWrap').hidden = true; $('#toggleChart').classList.remove('on'); }
  applyView(); applyTheme(); updateDock();
  if (q.get('mode') === 'radial') document.querySelector('[data-mode="radial"]').click();
  buildMoments();
  const hasAudio = await attachAudio(conv.id, seq);

  if (seq !== loadSeq) return;

  if (q.has('static')) {
    seekTo(duration);
    pause();
  } else {
    seekTo(0);

    if (hasAudio) {
      pause();
      $('#play').textContent = 'Replay';
    } else {
      play();
    }
  }
  if (stateEl.dataset.state !== 'error') setTimeout(() => stateEl.dataset.state !== 'error' && setState('done'), 900);
}

// ---------- synchronized audio ----------

function releaseAudio() {
  pause();

  if (audioPlayer) {
    audioPlayer.pause();
    audioPlayer.removeAttribute('src');
    audioPlayer.load();
    audioPlayer = null;
  }

  if (audioURL) {
    URL.revokeObjectURL(audioURL);
    audioURL = null;
  }
}

async function attachAudio(id, seq) {
  let blob;

  try {
    blob = await getAudio(id);
  } catch (error) {
    console.warn('Audio unavailable:', error);
    return false;
  }

  if (seq !== loadSeq) return false;
  if (!blob || !blob.size) return false;

  releaseAudio();

  audioURL = URL.createObjectURL(blob);
  const player = new Audio(audioURL);

  audioPlayer = player;
  player.preload = 'auto';

  function updateDuration() {
    if (audioPlayer !== player) return;

    if (Number.isFinite(player.duration) &&
        player.duration > 0) {
      duration = Math.max(
        model?.duration || 0,
        player.duration
      );
      setT(T);
    }
  }

  player.addEventListener(
    'loadedmetadata', updateDuration
  );

  player.addEventListener(
    'durationchange', updateDuration
  );

  player.addEventListener('ended', () => {
    if (audioPlayer !== player) return;
    setT(duration);
    pause();
  });

  player.addEventListener('error', () => {
    if (audioPlayer !== player) return;
    releaseAudio();
    duration = model?.duration || 1;
    setT(T);
    stateEl.textContent =
      'Audio unavailable · visual playback only';
  });

  updateDuration();

  return true;
}

function seekTo(t) {
  setT(t);

  if (audioPlayer) {
    try {
      audioPlayer.currentTime =
        Number.isFinite(audioPlayer.duration)
          ? Math.min(T, audioPlayer.duration)
          : T;
    } catch (error) {
      console.warn('Audio seek unavailable:', error);
    }
  }
}

// ---------- time / playback ----------
function setT(t) {
  T = Math.max(0, Math.min(duration, t));
  r2d && r2d.setTime(T);
  r3d && r3d.setTime(T);
  chart && chart.setTime(T);
  xs && xs.setTime(T);
  $('#slider').value = Math.round((T / duration) * 1000);
  $('#clock').textContent = fmt(T);
}
function tick(ts) {
  if (!playing) return;

  if (audioPlayer) {
    setT(audioPlayer.currentTime);
  } else {
    const dt = lastTs ? (ts - lastTs) / 1000 : 0;
    setT(T + dt * (duration / 22));
  }

  lastTs = ts;

  if (T >= duration ||
      (audioPlayer && audioPlayer.ended)) {
    pause();
    return;
  }

  playbackFrame = requestAnimationFrame(tick);
}

async function play() {
  if (!model || liveSession || liveBusy || playing) return;

  if (T >= duration ||
      (audioPlayer && audioPlayer.ended)) {
    seekTo(0);
  }

  const version = ++playbackVersion;

  playing = true;
  lastTs = 0;
  $('#play').textContent = 'Pause';

  if (audioPlayer) {
    const player = audioPlayer;

    try {
      player.currentTime = T;
      await player.play();

      if (version !== playbackVersion ||
          player !== audioPlayer ||
          !playing) {
        if (player !== audioPlayer || !playing) {
          player.pause();
        }
        return;
      }
    } catch (error) {
      if (version !== playbackVersion) return;
      pause();
      console.warn('Audio playback:', error);
      stateEl.textContent = 'Click Play to retry audio';
      return;
    }
  }

  cancelAnimationFrame(playbackFrame);
  playbackFrame = requestAnimationFrame(tick);
}

function pause() {
  ++playbackVersion;
  playing = false;

  cancelAnimationFrame(playbackFrame);

  if (audioPlayer) audioPlayer.pause();

  $('#play').textContent =
    T >= duration ? 'Replay' : 'Play';
}

$('#play').addEventListener('click', () => {
  clearFocus();
  playing ? pause() : play();
});

$('#slider').addEventListener('input', e => {
  pause();
  clearFocus();
  seekTo((e.target.value / 1000) * duration);
});

// ---------- view / theme ----------
function applySpeakerVisibility() {
  const speakers = [...visibleSpeakers];

  r3d?.setSpeakers?.(speakers);
  r2d?.setSpeakers?.(speakers);
  chart?.setSpeakers?.(speakers);

  document.querySelectorAll('[data-speaker]').forEach(b => {
    const on = visibleSpeakers.has(b.dataset.speaker);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

document.querySelectorAll('[data-speaker]').forEach(b => {
  b.addEventListener('click', () => {
    const spk = b.dataset.speaker;

    if (visibleSpeakers.has(spk)) visibleSpeakers.delete(spk);
    else visibleSpeakers.add(spk);

    if (focused && !visibleSpeakers.has(focused.tk?.spk)) {
      clearFocus();
    }

    lastHit = null;
    hideTip();
    applySpeakerVisibility();
    buildMoments();
  });
});

function applyView() {
  applySpeakerVisibility();
  if (!r2d) return;
  if (view === '3d' && !r3d) view = '2d';

  const example = document.body.classList.contains('tdemo');

  r3d?.setSpin?.(
    matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0
      : example ? 0.9 : 0.35
  );

  r3d?.setFrame?.(!example);

  r3d && r3d.setVisible(view === '3d');

  r2d.setVisible(view === '2d');
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  $('#modes').hidden = view !== '2d';
  $('#reset').hidden = view !== '3d';
  hideTip();
}
function applyTheme() {
  document.body.className = [
    theme,
    ...['tdemo', 'tblank'].filter(
      c => document.body.classList.contains(c)
    )
  ].join(' ');
  r2d && r2d.setTheme(theme);
  r3d && r3d.setTheme(theme);
  chart && chart.setTheme(theme);
  document.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === theme));
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; applyView(); }));
document.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => { theme = b.dataset.theme; applyTheme(); }));
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  r2d && r2d.setMode(b.dataset.mode);
  document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
}));
// ---------- info tab (key + statistics), collapsed by default ----------
const legend = $('#legend'), keyTab = $('#keyTab');
function setKey(open, save = true) {
  legend.classList.toggle('open', open);
  keyTab.setAttribute('aria-expanded', String(open));
  if (save) { try { localStorage.setItem('lt-info-open', open ? '1' : '0'); } catch (e) { /* storage unavailable */ } }
}
keyTab.addEventListener('click', () => setKey(!legend.classList.contains('open')));
try { setKey(localStorage.getItem('lt-info-open') === '1', false); } catch (e) { /* ignore */ }
if (new URLSearchParams(location.search).get('info') === '1') setKey(true, false);

// ---------- chart strip ----------
// the picture stops above the chart so the two never overlap
function updateDock() {
  const wrap = $('#chartWrap');
  document.documentElement.style.setProperty('--dock', wrap.hidden ? '0px' : wrap.offsetHeight + 8 + 'px');
  const tl = document.querySelector('.controls .timeline');
  const bandTop = !wrap.hidden && wrap.offsetHeight ? wrap : tl;   // with the chart shown the band starts above the chart, otherwise at the play row
  if (bandTop && bandTop.offsetHeight) document.documentElement.style.setProperty('--bandh', (window.innerHeight - bandTop.getBoundingClientRect().top + 22) + 'px');   // translucent band behind the controls
  if (tl && tl.offsetHeight) document.documentElement.style.setProperty('--tlh', (window.innerHeight - tl.getBoundingClientRect().top + 12) + 'px');   // translucent band behind slider + buttons
  const c = document.querySelector('.controls'); if (c && c.offsetHeight) document.documentElement.style.setProperty('--ctlh', (window.innerHeight - c.getBoundingClientRect().top) + 'px');   // whole bottom block: chart, slider, buttons
}
$('#toggleChart').addEventListener('click', (e) => {
  const wrap = $('#chartWrap');
  wrap.hidden = !wrap.hidden;
  e.currentTarget.classList.toggle('on', !wrap.hidden);
  updateDock();
  chart && chart.resize();
});

$('#reset').addEventListener('click', () => { clearFocus(); r3d && r3d.resetView(); });

// ---------- hover tooltip ----------
const tip = $('#tip'), ring = $('#ring');

function positionWordTip(px, py) {
  const box = document.querySelector('#tip');
  const panel = document.querySelector('#xscript');
  const controls = document.querySelector('.controls');

  const gap = 18;
  const width = box.offsetWidth;
  const height = box.offsetHeight;

  let right = window.innerWidth - gap;
  let bottom = window.innerHeight - gap;

  if (panel && !panel.hidden && window.innerWidth > 720) {
    right = panel.getBoundingClientRect().left - gap;
  }

  if (controls && controls.getClientRects().length) {
    bottom = controls.getBoundingClientRect().top - gap;
  }

  let x = px + gap;
  let y = py + gap;

  if (x + width > right) {
    x = px - width - gap;
  }

  if (y + height > bottom) {
    y = py - height - gap;
  }

  x = Math.max(gap, Math.min(x, right - width));
  y = Math.max(60, Math.min(y, bottom - height));

  box.style.left = x + 'px';
  box.style.top = y + 'px';
}

function hideTip() { tip.style.opacity = 0; ring.style.opacity = 0; }
let lastHit = null;
function onHover(hit) {
  lastHit = hit;
  if (focused) return;
  if (!hit) return hideTip();
  const t = hit.token;
  tip.innerHTML = `<b>${t.text.replace(/</g, '&lt;')}</b><span>${t.spk} · ${({
  zh: 'Mandarin',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  es: 'Spanish',
  ar: 'Arabic',
  mixed: 'Mixed',
  unknown: 'Uncertain'
}[t.lang] || 'Uncertain')} · ${fmt(t.t0)}.${Math.floor((t.t0 % 1) * 10)}</span>${glossHTML(t)}`;
  positionWordTip(hit.x, hit.y);
  tip.style.opacity = 1;
  ring.style.left = hit.x + 'px'; ring.style.top = hit.y + 'px'; ring.style.opacity = 1;
}

// ---------- export ----------
$('#export').addEventListener('click', () => {
  if (!r2d) return;
  const src = view === '3d' && r3d ? r3d.exportCanvas() : r2d.exportCanvas();
  downloadPNG(src, model.meta, theme, true);
});


// ---------- moments: jump to a switch, repetition, follow or long pause ----------
const EV_LABEL = { switch: 'Switch', repeat: 'Repeat', follow: 'Follow', pause: 'Pause' };
const evName = (e) => (e.type === 'repeat' && e.cross ? 'Repeat across languages' : EV_LABEL[e.type]);
const visibleEvents = () => (model ? model.events.filter((e) => visibleSpeakers.has(e.spk) && (momentFilter === 'all' || e.type === momentFilter)) : []);
const LIST_MAX = 400;

function buildMoments() {
  const all = visibleEvents(), list = all.length > LIST_MAX ? all.slice(0, LIST_MAX) : all;
  $('#jumpCount').textContent = all.length > LIST_MAX ? `${LIST_MAX} of ${all.length}` : all.length;
  $('#jumpList').innerHTML = list.map((e) =>
    `<li><button data-k="${e.k}" class="mv ${focused && focused.k === e.k ? 'on' : ''}"><span class="mt">${fmtTime(e.t)}</span><span class="mn">${evName(e)}</span><span class="mw">${esc(e.spk)} · ${esc(e.text)}</span></button></li>`).join('') || '<li class="empty">None of this kind.</li>';
  if (all.length > LIST_MAX) $('#jumpList').insertAdjacentHTML('beforeend', '<li class="empty">Use ‹ › or the filters to reach the rest.</li>');
}
$('#jumpList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-k]'); if (b) focusMoment(model.events[+b.dataset.k]);
});
$('#jumpFilters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ev]'); if (!b) return;
  momentFilter = b.dataset.ev;
  document.querySelectorAll('#jumpFilters .link').forEach((x) => x.classList.toggle('on', x === b));
  buildMoments();
});
$('#moments').addEventListener('click', (e) => {
  const j = $('#jump'); j.hidden = !j.hidden; e.currentTarget.classList.toggle('on', !j.hidden);
});

function focusMoment(ev) {
  if (!model || !ev) return;
  const tk = model.tokens[ev.tokenIdx];
  pause();
  seekTo(audioPlayer ? ev.t : Math.max(T, ev.t + 1.2));
  focused = { k: ev.k, tk, label: evName(ev), spk: ev.spk, t: ev.t };
  const r = view === '3d' && r3d ? r3d : r2d;
  r3d?.mark?.(tk.pos);
  buildMoments();
  const el = document.querySelector(`#jumpList [data-k="${ev.k}"]`);
  el && el.scrollIntoView({ block: 'nearest' });
  trackFocus();
}
function focusWord(hit) {
  if (!hit) return;
  const t = hit.token;
  pause(); seekTo(audioPlayer ? t.t0 : Math.max(T, t.t0 + 0.8));
  focused = { k: -1, tk: t, label: 'Word', spk: t.spk, t: t.t0 };
  r3d?.mark?.(t.pos);
  trackFocus();
}
function clearFocus() {
  r3d?.clearWindow?.(T);

  r3d?.mark?.(null);
  xs && xs.setFocus(null);
  if (!focused) return;
  focused = null; hideTip(); buildMoments();
}
function step(dir) {
  if (!model || !model.events.length) return;
  const list = visibleEvents(); if (!list.length) return;
  const ref = focused ? focused.t : T;
  const next = dir > 0 ? list.find((e) => e.t > ref + 1e-6) || list[0] : [...list].reverse().find((e) => e.t < ref - 1e-6) || list[list.length - 1];
  focusMoment(next);
}
$('#nextEv').addEventListener('click', () => step(1));
$('#prevEv').addEventListener('click', () => step(-1));
document.addEventListener('keydown', (e) => {
  if (document.body.dataset.route !== 'trajectory' || /input|textarea|select/i.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
  else if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
  else if (e.key === 'Escape') clearFocus();
});
let down = null;
$('#stage').addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
$('#stage').addEventListener('click', (e) => {
  if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;   // it was a drag
  if (focused) { clearFocus(); return; }
  if (lastHit) focusWord(lastHit);
});

let tracking = false;
function trackFocus() {
  if (tracking) return;
  tracking = true;
  const loop = () => {
    if (!focused || document.body.dataset.route !== 'trajectory') { tracking = false; return; }
    const r = view === '3d' && r3d ? r3d : r2d, p = r.project(focused.tk.pos);
    if (p.behind) { ring.style.opacity = 0; tip.style.opacity = 0; }
    else {
      const t = focused.tk;
      tip.innerHTML = `<b>${t.text.replace(/</g, '&lt;')}</b><span>${focused.label} · ${t.spk} · ${({
  zh: 'Mandarin',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  es: 'Spanish',
  ar: 'Arabic',
  mixed: 'Mixed',
  unknown: 'Uncertain'
}[t.lang] || 'Uncertain')} · ${fmtTime(t.t0)}</span>${glossHTML(t)}`;
      positionWordTip(p.x, p.y);
      tip.style.opacity = 1; ring.style.left = p.x + 'px'; ring.style.top = p.y + 'px'; ring.style.opacity = 1;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ---------- live recording ----------

let liveSession = null;
let liveConv = null;
let liveWords = [];
let liveTimer = null;
let liveBusy = false;
let liveSpeaker = 'A';
let liveRendered = false;
let liveUpdates = Promise.resolve();

const liveStart = $('#liveStart');
const liveLanguage = $('#liveLanguage');

liveLanguage.addEventListener('change', () => {
  if (liveSession || liveBusy) return;

  ++loadSeq;
  builtKey = '';

  releaseAudio();
  clearFocus();

  if (r3d) r3d.dispose();
  if (r2d) r2d.dispose();
  if (chart) chart.dispose();

  r3d = null;
  r2d = null;
  chart = null;
  model = null;

  $('#view3d').replaceChildren();

  const canvas = $('#canvas2d');
  canvas.getContext('2d').clearRect(
    0, 0, canvas.width, canvas.height
  );

  duration = 1;

  const emptyModel = {
    meta: {
      secondaryLanguage: liveLanguage.value,
      speakers: ['A', 'B']
    },
    duration: 1,
    series: [],
    switches: [],
    tokens: [],
    stats: { zhShare: {} }
  };

  chart = createChart($('#chart'), emptyModel);

  $('#convTitle').textContent = 'New Conversation';
  $('#kicker').textContent = 'Conversation';
  $('#stats').textContent = '';
  $('#jump').hidden = true;
  $('#jumpList').replaceChildren();
  $('#jumpCount').textContent = '';

  $('#liveClock').textContent = '0:00';

  setT(0);
  applyTheme();
  updateDock();

  $('#play').disabled = true;
  $('#slider').disabled = true;
  $('#moments').disabled = true;
  $('#prevEv').disabled = true;
  $('#nextEv').disabled = true;

  stateEl.dataset.state = 'done';
  stateEl.textContent = 'Ready to record';

  liveMessage('Ready for a new conversation');
});
const liveStop = $('#liveStop');
const liveStatus = $('#liveStatus');

function liveMessage(text) {
  liveStatus.textContent = text;
  $('#rp-msg').textContent = text;
}

const liveInput = $('#liveInput');
const liveDevice = $('#liveDevice');
const liveDeviceB = $('#liveDeviceB');

async function refreshMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();

  const inputs = devices.filter(device =>
    device.kind === 'audioinput' &&
    device.deviceId &&
    device.deviceId !== 'default' &&
    device.deviceId !== 'communications'
  );

  for (const select of [liveDevice, liveDeviceB]) {
    const previous = select.value;
    select.replaceChildren();

    inputs.forEach((device, index) => {
      const option = document.createElement('option');
      option.value = device.deviceId;
      option.textContent = device.label || `Microphone ${index + 1}`;
      select.append(option);
    });

    if (inputs.some(device => device.deviceId === previous)) {
      select.value = previous;
    }
  }

  if (liveDeviceB.value === liveDevice.value && inputs.length > 1) {
    liveDeviceB.value = inputs.find(
      device => device.deviceId !== liveDevice.value
    ).deviceId;
  }
}

liveInput.addEventListener('change', async () => {
  const external = liveInput.value !== 'default';
  const dual = liveInput.value === 'dual';

  liveDevice.hidden = !external;
  liveDeviceB.hidden = !dual;
  $('#liveDeviceALabel').hidden = !dual;
  $('#liveDeviceBLabel').hidden = !dual;
  $('#liveSpeakers').hidden = true;

  if (!external) return;

  try {
    const permission = await navigator.mediaDevices.getUserMedia({
      audio: true
    });

    permission.getTracks().forEach(track => track.stop());

    await refreshMicrophones();

    if (!liveDevice.options.length) {
      liveMessage('No microphone detected.');
    } else if (dual && liveDevice.options.length < 2) {
      liveMessage('Connect two separate microphones.');
    } else {
      liveMessage('');
    }
  } catch (error) {
    liveMessage(error.message);
  }
});

navigator.mediaDevices?.addEventListener('devicechange', () => {
  if (!liveSession && !liveBusy && liveInput.value !== 'default') {
    refreshMicrophones().catch(console.error);
  }
});

function liveControls(active) {
  $('#liveControls').hidden = !active;
  const button = $('#recBtn');
  button.classList.toggle('live', active);
  button.querySelector('span').textContent =
    active ? 'Stop & save' : 'Record';

  if (active) {
    $('#recPop').hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }

  $('#liveStop').hidden = !active;

  liveLanguage.disabled = active;
  liveStart.disabled = active;
  liveStop.disabled = !active;
  liveInput.disabled = active;
  liveDevice.disabled = active;
  liveDeviceB.disabled = active;

  $('#liveSpeakers').hidden =
    (!active || liveInput.value === 'default');

  if (!active) {
    $('#channelA').value = 0;
    $('#channelB').value = 0;
  }
  $('#play').disabled = active;
  $('#slider').disabled = active;
  $('#moments').disabled = active;
  $('#prevEv').disabled = active;
  $('#nextEv').disabled = active;

  document.querySelectorAll('#nav a').forEach(a => {
    a.style.pointerEvents = active ? 'none' : '';
  });
}

async function renderLive() {
  if (!liveConv || !liveWords.length) return;

  liveConv.turns = recognitionToTurns(liveWords);
  liveConv.updated = Date.now();

  let next;

  try {
    next = runPipeline(liveConv, loadMapping()).model;
  } catch (error) {
    console.warn('Waiting for more speech:', error);
    liveMessage('Collecting speech…');
    return;
  }

  pause();
  clearFocus();

  model = next;
  refreshTranscript();
  duration = Math.max(0.01, model.duration);

  if (chart) chart.dispose();
  chart = createChart($('#chart'), model);

  if (r2d) r2d.dispose();
  r2d = createRenderer2D($('#canvas2d'), model);
  r2d.onHover(onHover);

  if (r3d && typeof r3d.setModel === 'function') {
    r3d.setModel(model);
  } else {
    if (r3d) r3d.dispose();

    const { createRenderer3D } = await import('./renderer3d.js');

    r3d = createRenderer3D($('#view3d'), model);
    r3d.onHover(onHover);
  }

  const mode = document.querySelector('[data-mode].on');
  if (mode) r2d.setMode(mode.dataset.mode);

  const st = model.stats;

  $('#stats').innerHTML =
    `${fmt(duration)} · ${st.turns} turns<br>` +
    `${st.switchesIntra + st.switchesInter} switches · ` +
    `${st.repeats} repetitions`;

  applyView();
  applyTheme();
  updateDock();
  buildMoments();

  setT(duration);

  liveRendered = true;
  stateEl.dataset.state = 'done';
  stateEl.textContent = 'Live recording';

  liveMessage(`${liveWords.length} recognized words`);
}

function queueLiveRender() {
  liveUpdates = liveUpdates.then(renderLive).catch(error => {
    console.error(error);
    liveMessage('Rendering error: ' + error.message);
  });
}

liveStart.addEventListener('click', async () => {
  if (liveBusy || liveSession) return;

  if (!$('#rp-consent').checked) {
    liveMessage('Please confirm consent first.');
    return;
  }

  liveBusy = true;
  setLanding(false);
  releaseAudio();
  liveStart.disabled = true;
  liveMessage('Connecting microphone…');

  liveWords = [];
  liveRendered = false;
  liveUpdates = Promise.resolve();

  const now = Date.now();

  liveConv = {
    secondaryLanguage: liveLanguage.value,
    languages: ['en', liveLanguage.value],
    id: newId(),
    title: $('#rp-title').value.trim() ||
      'Live Conversation ' + new Date().toLocaleTimeString(),
    topic: $('#rp-topic').value.trim(),
    lang2: liveLanguage.value,
    inputMode: liveInput.value,
    speakerSeparated: liveInput.value !== 'default',
    note: liveInput.value === 'external'
      ? 'Recorded live with channel-based speaker assignment.'
      : 'Recorded live without speaker separation.',
    created: now,
    updated: now,
    consent: true,
    speakers: ['A', 'B'],
    turns: [],
    live: true,
    hasAudio: false
  };

  $('#channelALabel').textContent = 'L';
  $('#channelBLabel').textContent = 'R';

  try {
    liveSession = await startLiveRecording({
      secondary: liveConv.secondaryLanguage,
      initialSpeaker: 'A',
      inputMode: liveInput.value,
      deviceId: liveInput.value !== 'default'
        ? liveDevice.value : '',
      deviceIdB: liveInput.value === 'dual'
        ? liveDeviceB.value : '',

      onChannelLevels(levels, firstChannel) {
        $('#channelA').value = Math.min(1, levels[0] * 8);
        $('#channelB').value = Math.min(1, levels[1] * 8);

        $('#channelALabel').textContent =
          firstChannel === null ? 'L' :
          firstChannel === 0 ? 'A' : 'B';

        $('#channelBLabel').textContent =
          firstChannel === null ? 'R' :
          firstChannel === 1 ? 'A' : 'B';
      },

      onWords(words) {
        liveWords.push(...words);
        queueLiveRender();
      },

      onStatus(message) {
        liveMessage(message);
      },

      onError(error) {
        console.error(error);
        liveMessage(error.message);
      }
    });

    ++loadSeq;
    builtKey = '';

    pause();
    clearFocus();
    lastHit = null;

    if (r3d) r3d.dispose();
    if (r2d) r2d.dispose();
    if (chart) chart.dispose();

    r3d = null;
    r2d = null;
    chart = null;
    model = null;

    $('#canvas2d').getContext('2d')?.clearRect(
      0, 0, $('#canvas2d').width, $('#canvas2d').height
    );

    $('#chart').getContext('2d')?.clearRect(
      0, 0, $('#chart').width, $('#chart').height
    );

    $('#convTitle').textContent = liveConv.title;
    $('#kicker').textContent = 'Live conversation';
    $('#stats').textContent = '';
    $('#jump').hidden = true;

    stateEl.dataset.state = 'processing';
    stateEl.textContent = 'Waiting for speech…';

    duration = 1;
    setT(0);
    buildMoments();

    liveControls(true);

    liveTimer = setInterval(() => {
      if (liveSession) {
        $('#liveClock').textContent = fmt(liveSession.getDuration());
      }
    }, 250);

    liveMessage('Listening…');

  } catch (error) {
    console.error(error);
    liveMessage(error.message);
    liveConv = null;
    liveControls(false);
  } finally {
    liveBusy = false;
  }
});

liveStop.addEventListener('click', async () => {
  if (!liveSession || liveBusy) return;

  liveBusy = true;
  liveStop.disabled = true;
  liveMessage('Finishing recording…');

  clearInterval(liveTimer);

  try {
    const result = await liveSession.stop();
    await liveUpdates;

    liveWords = result.words;
    liveConv.turns = recognitionToTurns(liveWords);
    liveConv.hasAudio = !!result.audioBlob;
    liveConv.updated = Date.now();

    if (!liveWords.length) {
      liveMessage('No speech recognized. Nothing saved.');
      liveConv = null;
      builtKey = '';
      await loadTrajectory();
      return;
    }

    await renderLive();

    await saveConversation(liveConv);

    if (result.audioBlob) {
      await saveAudio(liveConv.id, result.audioBlob);
    }

    setCurrent(liveConv.id);

    if (result.audioBlob) {
      await attachAudio(liveConv.id, loadSeq);
      seekTo(duration);
      pause();
    }
    $('#rp-title').value = '';
    $('#rp-topic').value = '';
    $('#rp-consent').checked = false;

    stateEl.dataset.state = 'done';
    stateEl.textContent = 'Recording saved';

    liveMessage(`Saved · ${liveWords.length} words`);
    $('#liveClock').textContent = fmt(result.duration);

    if (!liveRendered) {
      liveMessage('Saved transcript. More speech may be needed for visualization.');
    }

  } catch (error) {
    console.error(error);
    liveMessage('Could not finish: ' + error.message);
  } finally {
    liveSession = null;
    liveConv = null;
    liveBusy = false;
    liveControls(false);
    $('#kicker').textContent = 'Conversation';
  }
});

window.addEventListener('beforeunload', event => {
  if (!liveSession) return;
  event.preventDefault();
  event.returnValue = '';
});

// ---------- pages and routing ----------
const ROUTES = ['library', 'collect', 'trajectory', 'space', 'mapping'];
const views = {};
let active = null;

let firstLoad = q.has('static') ||
  q.has('view') ||
  q.has('chart') ||
  q.has('mode');

function setLanding(on) {
  document.body.classList.toggle('tdemo', on);
  clearFocus();
}

function resetTrajectoryUI() {
  visibleSpeakers.clear();
  visibleSpeakers.add('A');
  visibleSpeakers.add('B');
  applySpeakerVisibility();
  clearFocus();
  momentFilter = 'all';
  view = '3d';

  $('#jump').hidden = true;
  $('#moments').classList.remove('on');

  setXs(false);
  setKey(false, false);

  $('#ctlBody').hidden = true;
  $('#ctlTab').setAttribute('aria-expanded', 'false');

  const sign = $('#ctlTab i');
  if (sign) sign.textContent = '+';

  $('#chartWrap').hidden = false;
  $('#toggleChart').classList.add('on');

  r2d?.setMode('side');

  document.querySelectorAll('[data-mode]').forEach(
    b => b.classList.toggle('on', b.dataset.mode === 'side')
  );

  updateDock();
}

async function route() {
  let name = location.hash.slice(1);
  if (name === 'review') name = 'collect';   // the old Review page now lives inside Collect
  if (!ROUTES.includes(name)) name = 'library';
  if (active && views[active] && views[active].show.cleanup) { views[active].show.cleanup(); views[active].show.cleanup = null; }
  if (name !== 'trajectory') {
    ++loadSeq;
    r3d?.setVisible(false);
    r2d?.setVisible(false);
    pause();
    clearFocus();
  }
  const prev = active;
  active = name;
  document.body.dataset.route = name;
  document.querySelectorAll('#nav [data-route]').forEach((a) => a.classList.toggle('on', a.dataset.route === name));
  document.querySelectorAll('.page:not(.sheet)').forEach((p) => { p.hidden = p.id !== 'page-' + name; });

  if (name === 'trajectory') {
    const entering = prev !== 'trajectory';
    const chosen = takeIntent();

    if (entering) {
      resetTrajectoryUI();

      const example = !chosen && !firstLoad;
      setLanding(example);

      if (example) {
        setCurrent('demo');
        builtKey = '';
      }

      if (chosen) {
        $('#ctlBody').hidden = false;
        $('#ctlTab').setAttribute('aria-expanded', 'true');
        const sign = $('#ctlTab i');
        if (sign) sign.textContent = '−';
      }
    }

    firstLoad = false;

    await loadTrajectory();

    r3d?.resize();

    if (entering) {
      r3d?.resetView();

      if (
        document.body.classList.contains('tdemo') &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        pause();
        setT(duration);
      }
    }

    if (sheetTrajectoryPending) {
      sheetTrajectoryPending = false;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (active === 'trajectory') {
            hideTranscriptSheet();
          }
        });
      });
    }

    return;
  }

  const mod = views[name] || (views[name] = await import(`./view-${name}.js`));
  const page = $('#page-' + name);
  page.scrollTop = 0;
  await mod.show(page);
}
window.addEventListener('hashchange', route);

// Library always returns to the main conversation grid.
document.querySelector('#nav [data-route="library"]')
  .addEventListener('click', (event) => {
    event.preventDefault();

    // Protect an active recording.
    if (liveSession || liveBusy) return;

    sheetTrajectoryPending = false;
    hideTranscriptSheet();

    for (const id of ['recPop', 'addPop']) {
      const popup = document.getElementById(id);
      if (popup) popup.hidden = true;
    }

    if (location.hash === '#library') {
      route().catch(console.error);
    } else {
      location.hash = 'library';
    }
  });
(async () => {
  await initStore();
  if (!location.hash) history.replaceState(null, '', '#trajectory');
  route();
})();


function glossHTML(t) {
  if (t.lang !== 'zh') return '';
  const g = glossFor(t.text);
  if (!g) return '';
  return `<i class="gl">${esc(g.py)} · ${esc(g.en)}
    ${g.approx ? '<small>approx.</small>' : ''}</i>`;
}

function refreshTranscript() {
  if (xs) xs.dispose();
  xs = null;
  if (!model || !model.tokens?.length) return;

  const names = {
    zh: 'Mandarin',
    ja: 'Japanese',
    ko: 'Korean',
    es: 'Spanish',
    ar: 'Arabic'
  };

  xs = createTranscript($('#xscript'), model, {
    l2name: names[model.meta.secondaryLanguage] || 'Mandarin',

    onPick(t) {
      if (!t || !t.pos || !visibleSpeakers.has(t.spk)) return;
      pause();

      const time = Math.min(duration, t.t0 + 0.6);

      if (typeof seekTo === 'function') {
        seekTo(time);
      } else {
        setT(time);
      }

      focused = {
        k: -1,
        tk: t,
        label: 'Word',
        spk: t.spk,
        t: t.t0
      };

      const renderer = view === '3d' && r3d ? r3d : r2d;
      renderer?.focus(t.pos);
      r3d?.mark(t.pos);
      xs?.setFocus(t);
      trackFocus();
    },

    onClose() {
      setXs(false);
    }
  });

  if (!$('#xscript').hidden) xs.open();
}

function setXs(on) {
  $('#xscript').hidden = !on;
  $('#xsBtn').classList.toggle('on', on);
  if (on) {
    xs?.open();
    xs?.setTime(T);
  }
  updateDock();
}

$('#xsBtn').addEventListener('click', () => {
  setXs($('#xscript').hidden);
});

$('#ctlTab').addEventListener('click', () => {
  const open = $('#ctlBody').hidden;
  $('#ctlBody').hidden = !open;
  const sign = $('#ctlTab i');
  if (sign) sign.textContent = open ? '−' : '+';
  else $('#ctlTab').textContent = open ? 'Options −' : 'Options +';
  $('#ctlTab').setAttribute('aria-expanded', String(open));
  updateDock();
});

window.addEventListener('resize', updateDock);


$('#liveStop').hidden = true;

$('#recBtn').addEventListener('click', () => {
  if (liveBusy) return;

  if (liveSession) {
    liveStop.click();
    return;
  }

  const popup = $('#recPop');
  popup.hidden = !popup.hidden;

  $('#recBtn').setAttribute(
    'aria-expanded',
    String(!popup.hidden)
  );

  $('#rp-msg').textContent = '';
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !liveSession) {
    $('#recPop').hidden = true;
    $('#recBtn').setAttribute('aria-expanded', 'false');
  }
});


/* Final presentation controls */

const audioToggle = $('#audioToggle');
let presentationMuted = false;

function updateAudioToggle() {
  const available = Boolean(audioPlayer);

  audioToggle.disabled = !available;

  if (available) {
    audioPlayer.muted = presentationMuted;
  }

  audioToggle.textContent = !available
    ? 'No audio'
    : presentationMuted
      ? 'Audio off'
      : 'Audio on';

  audioToggle.setAttribute(
    'aria-label',
    audioToggle.textContent
  );

  audioToggle.title = available
    ? 'Toggle recorded audio'
    : 'Visual playback only';
}

audioToggle.addEventListener('click', () => {
  if (!audioPlayer) return;
  presentationMuted = !presentationMuted;
  updateAudioToggle();
});

setInterval(updateAudioToggle, 500);
updateAudioToggle();

const fullscreenToggle = $('#fullscreenToggle');

fullscreenToggle.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  } catch (error) {
    console.warn('Fullscreen unavailable:', error);
  }
});

document.addEventListener('fullscreenchange', () => {
  fullscreenToggle.textContent =
    document.fullscreenElement
      ? 'Exit full screen'
      : 'Full screen';
});

// Upload menu integration
{
  const addBtn = document.getElementById('addBtn');
  const addPop = document.getElementById('addPop');
  const recPop = document.getElementById('recPop');
  const recBtn = document.getElementById('recBtn');

  const lang = document.getElementById('ap-lang');
  const topic = document.getElementById('ap-topic');

  lang.innerHTML = `
    <option value="zh">Mandarin</option>
    <option value="ja">Japanese</option>
    <option value="ko">Korean</option>
    <option value="es">Spanish</option>
    <option value="ar">Arabic</option>
  `;

  if (!topic.options.length) {
    topic.innerHTML = `
      <option value="">Not set</option>
      <option>Everyday conversation</option>
      <option>Education</option>
      <option>Work</option>
      <option>Culture</option>
      <option>Other</option>
    `;
  }

  function closeAdd() {
    addPop.hidden = true;
    addBtn.setAttribute('aria-expanded', 'false');
  }

  addBtn.addEventListener('click', () => {
    if (liveSession || liveBusy) return;

    const open = addPop.hidden;

    recPop.hidden = true;
    recBtn.setAttribute('aria-expanded', 'false');

    addPop.style.cssText = '';
    addPop.hidden = !open;
    addBtn.setAttribute('aria-expanded', String(open));
  });

  recBtn.addEventListener('click', closeAdd);

  document.addEventListener('mousedown', e => {
    if (!e.target.closest('#addPop, #addBtn')) {
      closeAdd();
    }
  });

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeAdd();
  });

  window.addEventListener('hashchange', closeAdd);
}

// ---------- Audio and transcript upload integration ----------
{
  const el = id => document.getElementById(id);

  const addPop = el('addPop');
  const sheet = el('sheet');
  const sheetX = el('sheetX');
  const msg = el('ap-msg');

  let uploading = false;
  let editorOpen = false;

  function closeUploadMenu() {
    addPop.hidden = true;
    el('addBtn').setAttribute('aria-expanded', 'false');
  }

  function closeEditor() {
    editorOpen = false;
    sheet.hidden = true;
    sheetX.hidden = true;
    sheet.innerHTML = '';
  }

  sheetX.addEventListener('click', closeEditor);

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && editorOpen) {
      closeEditor();
    }
  });

  function permitted() {
    if (uploading || liveSession || liveBusy) {
      msg.textContent = 'Please finish the current operation.';
      return false;
    }

    if (!el('ap-consent').checked) {
      msg.textContent = 'Please confirm consent first.';
      return false;
    }

    return true;
  }

  function setUploading(on) {
    uploading = on;

    ['ap-audio', 'ap-text', 'ap-paste', 'liveStart']
      .forEach(id => {
        if (el(id)) el(id).disabled = on;
      });
  }

  async function createImportedConversation(
    turns,
    audioBlob = null,
    notes = [],
    filename = ''
  ) {
    if (!turns.length) {
      throw new Error('No speech or transcript found.');
    }

    const now = Date.now();
    const secondary = el('ap-lang').value;

    const conv = {
      id: newId(),
      title: el('ap-title').value.trim()
        || filename.replace(/\.[^.]+$/, '')
        || 'Imported conversation',

      topic: el('ap-topic').value,
      note: 'Imported conversation.',
      created: now,
      updated: now,
      consent: true,
      speakers: ['A', 'B'],
      secondaryLanguage: secondary,
      lang2: secondary,
      turns,
      hasAudio: !!audioBlob,
      live: !!audioBlob
    };

    await saveConversation(conv);

    if (audioBlob) {
      await saveAudio(conv.id, audioBlob);
    }

    pause();
    setCurrent(conv.id);

    closeUploadMenu();

    const { mountEditor } =
      await import('./view-review.js');

    sheet.hidden = false;
    sheetX.hidden = false;
    sheet.scrollTop = 0;
    editorOpen = true;

    await mountEditor(sheet, notes);

    const openButton = sheet.querySelector('#r-open');

    if (openButton) {
      openButton.addEventListener('click', () => {
        setTimeout(async () => {
          closeEditor();
          setLanding(false);
          builtKey = '';

          if (location.hash !== '#trajectory') {
            location.hash = 'trajectory';
          } else {
            await loadTrajectory();
          }
        }, 150);
      });
    }

    msg.textContent = '';
  }

  // Upload audio and automatically recognize speech.
  el('ap-audio').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';

    if (!file || !permitted()) return;

    setUploading(true);

    try {
      msg.textContent = 'Preparing audio…';

      const {
        transcribeAudio,
        recognitionToTurns
      } = await import('./live-recording.js');

      const result = await transcribeAudio(
        file,
        progress => {
          msg.textContent =
            'Recognizing speech… ' +
            Math.round(progress * 100) + '%';
        },
        el('ap-lang').value
      );

      const turns = recognitionToTurns(result.words);

      await createImportedConversation(
        turns,
        file,
        ['Review speaker labels before generating the trajectory.'],
        file.name
      );

    } catch (error) {
      console.error(error);
      msg.textContent = error.message;
    } finally {
      setUploading(false);
    }
  });

  // Upload an existing transcript.
  el('ap-text').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';

    if (!file || !permitted()) return;

    setUploading(true);

    try {
      const { parseTranscript } =
        await import('./transcript.js');

      const parsed = parseTranscript(await file.text());

      await createImportedConversation(
        parsed.turns,
        null,
        parsed.notes || [],
        file.name
      );

    } catch (error) {
      console.error(error);
      msg.textContent = error.message;
    } finally {
      setUploading(false);
    }
  });

  // Paste a transcript.
  el('ap-paste').addEventListener('click', () => {
    if (!permitted()) return;

    if (el('ap-paste-area')) {
      el('ap-paste-area').focus();
      return;
    }

    const wrap = document.createElement('div');
    wrap.style.marginTop = '14px';

    wrap.innerHTML = `
      <textarea id="ap-paste-area"
        rows="7"
        placeholder="A: Hello, how are you?&#10;B: 我今天很好。"
        style="width:100%;font:inherit;padding:8px;
        box-sizing:border-box;"></textarea>
      <button id="ap-import-paste"
        class="link" type="button">
        Import transcript
      </button>
    `;

    msg.before(wrap);

    el('ap-import-paste').addEventListener(
      'click', async () => {
        if (!permitted()) return;

        setUploading(true);

        try {
          const { parseTranscript } =
            await import('./transcript.js');

          const parsed = parseTranscript(
            el('ap-paste-area').value
          );

          await createImportedConversation(
            parsed.turns,
            null,
            parsed.notes || []
          );

          wrap.remove();

        } catch (error) {
          console.error(error);
          msg.textContent = error.message;
        } finally {
          setUploading(false);
        }
      }
    );
  });
}

// Open the transcript editor from Library.
window.addEventListener('lt-open-editor', async () => {
  if (liveSession || liveBusy) return;

  pause();

  const sheet = document.getElementById('sheet');
  const close = document.getElementById('sheetX');

  const { mountEditor } =
    await import('./view-review.js');

  sheet.hidden = false;
  close.hidden = false;

  await mountEditor(sheet);
  sheet.scrollTop = 0;
});

function hideTranscriptSheet() {
  document.getElementById('sheet').hidden = true;
  document.getElementById('sheetX').hidden = true;
  builtKey = '';
}

window.addEventListener(
  'lt-sheet-hide', hideTranscriptSheet
);

window.addEventListener(
  'lt-close-sheet', async () => {
    hideTranscriptSheet();
    if (location.hash === '#trajectory') {
      setLanding(false);
      await loadTrajectory();
    }
  }
);


// Keep the transcript visible until Trajectory is ready.
let sheetTrajectoryPending = false;

window.addEventListener('lt-sheet-trajectory', () => {
  sheetTrajectoryPending = true;

  if (location.hash === '#trajectory') {
    builtKey = '';
    route();
  } else {
    go('trajectory');
  }
});


// Recording controls are hidden until recording begins.
$('#liveControls').hidden = true;

if (window.ResizeObserver) new ResizeObserver(() => updateDock()).observe(document.querySelector('.controls'));

window.addEventListener('resize', () => updateDock());


// Keep fullscreen inside the controls.
{
  const fullscreen = document.querySelector('#fullscreenToggle');
  const buttons = document.querySelector('.controls .row.buttons');
  if (fullscreen && buttons) buttons.appendChild(fullscreen);
}
