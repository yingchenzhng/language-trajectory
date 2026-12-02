// Geometry: analysis -> 3D model shared by the 3D and 2D renderers.
//
// Space (units): X = time (12 wide), Y = language position (top = Chinese, bottom = English),
// Z = speaker lane (A at the back, B at the front) plus a small offset for speaking rate.
//
// Every polyline carries a reveal time `t` (scalar, or one value per vertex) so both renderers
// can "grow" the picture as the time slider moves.

export const DIM = { W: 12, H: 4.4, D: 4 };
export const LP_Y = (DIM.H / 2) * 0.78; // world height of language position = 1

// Visual weight of every line kind. alpha: 0..1, w2d: canvas line width in CSS px.
export const STYLE = {
  grid:    { alpha: 0.05, w2d: 0.6 },
  frame:   { alpha: 0.12, w2d: 0.7 },
  layer:   { alpha: 0.08, w2d: 0.6 },
  pillar:  { alpha: 0.05, w2d: 0.5 },
  plate:   { alpha: 0.1,  w2d: 0.6 },
  weave:   { alpha: 0.07, w2d: 0.5 },
  strand:  { alpha: 0.22, w2d: 0.5 },
  loop:    { alpha: 0.28, w2d: 0.7 },
  trajA:   { alpha: 0.85, w2d: 1.0 },
  trajB:   { alpha: 0.6,  w2d: 1.0 },
  pause:   { alpha: 0.4,  w2d: 0.8 },
  switch:  { alpha: 0.22, w2d: 0.6 },
  follow:  { alpha: 0.6,  w2d: 0.9 },
  repeat:  { alpha: 0.6,  w2d: 0.8 },
  repeatX: { alpha: 0.85, w2d: 1.1 },
};
export const KIND_ORDER = ['grid', 'frame', 'layer', 'pillar', 'plate', 'weave', 'loop', 'strand', 'trajB', 'trajA', 'pause', 'switch', 'follow', 'repeat', 'repeatX'];

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, u) => a + (b - a) * u;

// Centripetal-ish smoothing through points (uniform Catmull-Rom), returns points + per-vertex times.
function catmull(pts, ts, samples = 3) {
  const n = pts.length;
  if (n < 3) return { pts, ts };
  const op = [], ot = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, n - 1)];
    for (let s = 0; s < samples; s++) {
      const u = s / samples, u2 = u * u, u3 = u2 * u;
      const p = [0, 0, 0];
      for (let d = 0; d < 3; d++) {
        p[d] = 0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * u + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * u2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * u3);
      }
      op.push(p);
      ot.push(lerp(ts[i], ts[i + 1], u));
    }
  }
  op.push(pts[n - 1]); ot.push(ts[n - 1]);
  return { pts: op, ts: ot };
}

function quadBezier(a, c, b, n = 22) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, v = 1 - u;
    out.push([v * v * a[0] + 2 * v * u * c[0] + u * u * b[0], v * v * a[1] + 2 * v * u * c[1] + u * u * b[1], v * v * a[2] + 2 * v * u * c[2] + u * u * b[2]]);
  }
  return out;
}

export function build(analysis, opts = {}) {
  const { W, H, D } = DIM;
  const dur = analysis.meta.duration;
  const rnd = mulberry32(hashString(analysis.meta.id || 'x'));
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5; // roughly -1..1, bell-shaped
  const laneOf = (spk) => (spk === analysis.meta.speakers[0] ? -1 : 1);
  const X = (t) => (t / dur - 0.5) * W;
  const Y = (lp) => lp * LP_Y;
  // Depth (Z) = how far apart the two speakers are in language right now: threads converge when they converge.
  const step = analysis.series.length > 1 ? analysis.series[1].t - analysis.series[0].t : 2;
  const gapAt = (t) => {
    const r = analysis.series[clamp(Math.round(t / step), 0, analysis.series.length - 1)];
    return r.gap == null ? 0.5 : r.gap;
  };
  const Z = (spk, rate, t) => clamp(laneOf(spk) * (0.3 + dep * gapAt(t)) + clamp(rate - 1, -1, 1) * 0.3 * laneOf(spk), -1.9, 1.9);
  const dep = opts.depth ?? 1.5, weaveEvery = Math.max(0.3, opts.weaveEvery ?? 1.1, dur / 260), strandN = opts.strands ?? 3;
  const layers = opts.layers || {};
  const LAYER_OF = { plate: 'plate', pillar: 'plate', weave: 'weave', strand: 'strand', loop: 'loop', pause: 'pause', switch: 'switch', repeat: 'repeat', repeatX: 'repeat', follow: 'follow' };
  const lines = [];
  const add = (kind, pts, t, owners = []) => { if (layers[LAYER_OF[kind]] === false) return; lines.push({ kind, pts, t, owners }); };

  // --- positions of tokens (base = smooth path, dot = base + jitter) ---
  const base = analysis.tokens.map((t) => [X((t.t0 + t.t1) / 2), Y(t.lp), Z(t.spk, t.rate, (t.t0 + t.t1) / 2)]);

  const tokens = analysis.tokens.map((t, i) => ({
    i, spk: t.spk, text: t.text, lang: t.lang, filler: t.filler, t0: t.t0, t1: t.t1, turn: t.turn, lp: t.lp,
    pos: [base[i][0] + gauss() * 0.008, base[i][1] + gauss() * 0.035, base[i][2] + gauss() * 0.06],
    size: t.filler ? 0.05 : 0.1,           // world diameter
    ring: t.lang === 'en',                 // ring = English, filled = Chinese
  }));

  // --- micro dots: roughly one per syllable, scattered around each word (gives the dense "data cloud") ---
  const micro = [];
  tokens.forEach((tk) => {
    const n = clamp(tk.lang === 'zh' ? [...tk.text].length : Math.ceil(tk.text.length / 3), 1, 4);
    for (let k = 0; k < n * 2 + 2; k++) {
      micro.push({
        pos: [tk.pos[0] + gauss() * 0.09, tk.pos[1] + gauss() * 0.16, tk.pos[2] + gauss() * 0.2],
        t: tk.t0, size: 0.022, spk: tk.spk,
      });
    }
  });

  // --- frame: language-space box, three horizontal layers, floor grid, time ticks ---
  const hw = W / 2, hh = H / 2, hd = D / 2;
  const rect = (y) => [[-hw, y, -hd], [hw, y, -hd], [hw, y, hd], [-hw, y, hd], [-hw, y, -hd]];
  add('frame', rect(-hh), 0);
  add('frame', rect(hh), 0);
  for (const [x, z] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]) add('frame', [[x, -hh, z], [x, hh, z]], 0);
  for (const y of [-hh / 2, 0, hh / 2]) add('layer', rect(y), 0);
  const tickStep = dur > 2400 ? 600 : dur > 1200 ? 300 : dur > 400 ? 120 : 30;
  for (let s = tickStep; s < dur; s += tickStep) {
    const x = X(s);
    add('grid', [[x, -hh, -hd], [x, -hh, hd]], 0);
    add('frame', [[x, -hh, hd], [x, -hh + 0.14, hd]], 0);
  }

  // --- turn plates ("floor slabs") + pillars ---
  analysis.turns.forEach((tr) => {
    const ts = tr.idx.map((i) => base[i]);
    const y = ts.reduce((a, p) => a + p[1], 0) / ts.length;
    const zc = ts.reduce((a, p) => a + p[2], 0) / ts.length;
    const x0 = X(tr.t0), x1 = X(tr.t1), z0 = zc - 0.3, z1 = zc + 0.3;
    add('plate', [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [x0, y, z0]], [tr.t0, tr.t0, tr.t0, tr.t0, tr.t0], [tr.spk]);
    add('pillar', [[x0, y, zc], [x0, -hh, zc]], tr.t0, [tr.spk]);
  });

  // --- trajectories: one smooth curve per uninterrupted run of words, per speaker ---
  const pauseAfter = new Set(analysis.events.filter((e) => e.type === 'pause').map((e) => e.prevIdx));
  analysis.turns.forEach((tr) => {
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const c = catmull(run.map((i) => base[i]), run.map((i) => analysis.tokens[i].t0), 3);
        add(tr.spk === analysis.meta.speakers[0] ? 'trajA' : 'trajB', c.pts, c.ts, [tr.spk]);
        // fine filaments around the main thread (fibrous look)
        for (let k = 0; k < strandN; k++) {
          const ph = rnd() * 6.28, fr = 0.5 + rnd() * 0.9, am = 0.05 + rnd() * 0.09;
          add('strand', c.pts.map((p, i) => [p[0], p[1] + Math.sin(ph + i * fr) * am, p[2] + Math.cos(ph * 1.7 + i * fr * 0.8) * am * 1.6]), c.ts, [tr.spk]);
        }
      }
      run = [];
    };
    tr.idx.forEach((i) => {
      run.push(i);
      if (pauseAfter.has(i)) flush();
    });
    flush();
  });

  // --- loops: arcs from the end of one turn to the start of the next (height grows with the pause) ---
  analysis.turns.forEach((tr, k) => {
    if (k === 0) return;
    const prev = analysis.turns[k - 1];
    const a = base[prev.lastIdx], b = base[tr.firstIdx];
    const lane = laneOf(tr.spk);
    const lat = clamp(tr.latency, 0, 3);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - lane * (0.25 + lat * 0.3), (a[2] + b[2]) / 2 + lane * (0.55 + lat * 0.25)];
    const pts = quadBezier(a, mid, b);
    const tA = Math.min(prev.t1, tr.t0), tB = Math.max(prev.t1, tr.t0);
    add('loop', pts, pts.map((_, i) => lerp(tA, tB, i / (pts.length - 1))), [prev.spk, tr.spk]);
  });

  // --- weave: fine cross-hatching between the two threads at each moment (width = distance between speakers) ---
  const sp = analysis.meta.speakers;
  const lpAt = (spk, t) => {
    let v = null;
    for (const tk of analysis.tokens) { if (tk.t0 > t) break; if (tk.spk === spk && !tk.filler) v = tk.lp; }
    return v;
  };
  for (let t = 0; t < dur; t += weaveEvery) {
    const a = lpAt(sp[0], t), b = lpAt(sp[1], t);
    if (a == null || b == null) continue;
    const g = gapAt(t), x = X(t);
    add('weave', [[x, Y(a), laneOf(sp[0]) * (0.3 + dep * g)], [x, Y(b), laneOf(sp[1]) * (0.3 + dep * g)]], t, [...sp]);
  }

  // --- event links (straight lines) and pause ticks ---
  for (const e of analysis.events) {
    if (e.type === 'switch') {
      // straight line to the other speaker's most recent word: "what I was answering when I switched"
      let j = e.tokenIdx - 1;
      while (j >= 0 && analysis.tokens[j].spk === e.spk) j--;
      if (j >= 0) add('switch', [tokens[e.tokenIdx].pos, tokens[j].pos], e.t, [tokens[e.tokenIdx].spk, tokens[j].spk]);
    } else if (e.type === 'repeat') {
      add(e.crossLang ? 'repeatX' : 'repeat', [tokens[e.tokenIdx].pos, tokens[e.ofIdx].pos], e.t, [tokens[e.tokenIdx].spk, tokens[e.ofIdx].spk]);
    } else if (e.type === 'follow') {
      add('follow', [tokens[e.tokenIdx].pos, tokens[e.leaderIdx].pos], e.t, [tokens[e.tokenIdx].spk, tokens[e.leaderIdx].spk]);
    } else if (e.type === 'pause') {
      const p = base[e.prevIdx];
      const h = 0.07 + Math.min(e.dur, 2) * 0.09;
      add('pause', [[p[0], p[1] - h, p[2]], [p[0], p[1] + h, p[2]]], e.t + e.dur, [tokens[e.prevIdx].spk]);
    }
  }

  const turns = analysis.turns.map((tr) => {
    const first = tr.idx.map((i) => analysis.tokens[i]).find((t) => !t.filler) || analysis.tokens[tr.idx[0]];
    const reps = analysis.events.filter((e) => e.type === 'repeat' && analysis.tokens[e.tokenIdx].turn === tr.id);
    return {
      id: tr.id, spk: tr.spk, t0: tr.t0, t1: tr.t1, zhRatio: tr.zhRatio,
      firstLang: tr.firstLang || 'en', lastLang: tr.lastLang || 'en',
      switches: tr.intraSwitches, repeats: reps.length, repeatsCross: reps.filter((e) => e.crossLang).length,
      label: first.text, labelLang: first.lang,
    };
  });
  // jumpable moments: every switch, repetition, follow and long pause, with where they sit in the picture
  const events = [];
  for (const e of analysis.events) {
    if (e.type === 'switch') events.push({ type: 'switch', t: e.t, spk: e.spk, tokenIdx: e.tokenIdx });
    else if (e.type === 'repeat') events.push({ type: 'repeat', t: e.t, spk: analysis.tokens[e.tokenIdx].spk, tokenIdx: e.tokenIdx, cross: !!e.crossLang });
    else if (e.type === 'follow') events.push({ type: 'follow', t: e.t, spk: analysis.tokens[e.tokenIdx].spk, tokenIdx: e.tokenIdx });
    else if (e.type === 'pause' && e.dur >= 1) events.push({ type: 'pause', t: e.t, spk: analysis.tokens[e.prevIdx].spk, tokenIdx: e.prevIdx, dur: e.dur });
  }
  events.sort((a, b) => a.t - b.t);
  events.forEach((e, k) => { e.k = k; e.text = tokens[e.tokenIdx].text; e.turn = tokens[e.tokenIdx].turn; });
  return { events, meta: analysis.meta, stats: analysis.stats, series: analysis.series, switches: analysis.events.filter((e) => e.type === 'switch').map((e) => ({ t: e.t, spk: e.spk })), tokens, micro, lines, turns, duration: dur, dim: DIM };
}
