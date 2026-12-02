// Space: a 3D map of every conversation. Each point is one conversation; the axes mean nothing.
// Points sit close when the conversations are alike across ~30 measured features (language use, code-switching
// types, interaction, rhythm), the way an embedding places similar words close together.
import { $, esc } from './ui.js';
import { PALETTES, ramp, rgba, hexToRgb } from './colors.js';
import { setCurrent, currentId, go } from './app.js';
import { requestEdit } from './view-collect.js';
import { listConversations } from './store.js';
import { speakerLine } from './space-icon.js';
import { extendEmbedding } from './live-embedding.js';
import { LANGS } from './lang.js';
const pairOf = (it) => (LANGS[it.secondaryLanguage || it.lang2] || LANGS.zh).name + ' – English';

function speakerDetails(it, saved) {
  const list = it.speakers || [];

  return ['A', 'B'].map((letter, i) => {
    const person = list[i] || {};
    const info = saved?.speakerInfo?.[letter] || {};

    const gender = info.gender || person.g || '';
    const age = info.age || person.age || '';
    const region = info.region || person.region || '';

    const summary = [
      [gender, age].filter(Boolean).join(' '),
      region
    ].filter(Boolean).join(', ') || 'No information';

    const fields = [
      ['Name', info.name || person.name],
      ['Gender', gender === 'M' ? 'Male' : gender === 'F' ? 'Female' : gender],
      ['Age', age],
      ['Region', region]
    ];

    return `<details class="sp-person">
      <summary>${letter}: ${esc(summary)}</summary>
      <div class="sp-person-info">
        ${fields.filter(([, value]) => value).map(([label, value]) =>
          `<div><span>${esc(label)}</span><span>${esc(String(value))}</span></div>`
        ).join('') || '<p>No speaker metadata available.</p>'}
      </div>
    </details>`;
  }).join('');
}

const SPEAKER_COLOURS = {
  'Male / Male': '#5b88ab',
  'Female / Female': '#c88fa6',
  'Mixed gender': '#7b9b7a',
  'Under 25': '#5b88ab',
  '25–34': '#7b9b7a',
  '35–44': '#c8a548',
  '45 and above': '#b0524c',
  '0–4 years': '#7b9b7a',
  '5–9 years': '#c8a548',
  '10+ years': '#b0524c',
  'Unknown': '#a9a9a9'
};

function speakerCategory(it, mode) {
  const people = it.speakers || [];

  if (people.length < 2) return 'Unknown';

  const genders = people.slice(0, 2).map(p =>
    String(p?.g || p?.gender || '').toLowerCase()[0]
  );

  const ages = people.slice(0, 2).map(p => Number(p?.age));

  if (mode === 's:gender') {
    if (genders.some(g => !['m', 'f'].includes(g))) return 'Unknown';
    if (genders.every(g => g === 'm')) return 'Male / Male';
    if (genders.every(g => g === 'f')) return 'Female / Female';
    return 'Mixed gender';
  }

  if (ages.some(a => !Number.isFinite(a) || a <= 0)) return 'Unknown';

  if (mode === 's:age') {
    const mean = (ages[0] + ages[1]) / 2;
    return mean < 25 ? 'Under 25' :
           mean < 35 ? '25–34' :
           mean < 45 ? '35–44' : '45 and above';
  }

  const gap = Math.abs(ages[0] - ages[1]);
  return gap < 5 ? '0–4 years' :
         gap < 10 ? '5–9 years' : '10+ years';
}

const TOPICS = ['personal topics', 'entertainment', 'education', 'job', 'technology', 'sports'];
// soft, slightly dusty hues: one per cluster / topic
const NODE = { paper: ['#b0524c', '#5b88ab', '#c8a548', '#7b9b7a', '#8a6c9e', '#c88fa6'], ink: ['#d9776f', '#7fb0d4', '#e0c066', '#9dc09b', '#b394c8', '#e3adc2'] };
const EDGE = { paper: { same: [94, 135, 168], cross: [176, 82, 76] }, ink: { same: [127, 176, 212], cross: [217, 119, 111] } };
const GREY = { paper: '#a9a9a9', ink: '#7d7d7d' };
const cHex = (c, set) => (c < 0 ? GREY[set === NODE.ink ? 'ink' : 'paper'] : set[c % 6]);
let panelOpen = false;
let flyNext = false;
export const selectConversation = (id) => { selectedId = null; flyNext = id; };   // used by Library: open Space with this conversation selected
let colourBy = 'topic', linkMode = 'network', selectedId = null;
let cache = null;
const load = () => (cache ||= fetch('corpus/cs-dialogue-embedding.json').then((r) => { if (!r.ok) throw new Error('missing'); return r.json(); }).catch((e) => { cache = null; throw e; }));
const lower = (s) => (/^(Non-English|English|Lower|Higher)/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

export async function show(root) {
  if (show.cleanup) { show.cleanup(); show.cleanup = null; }
  let data;
  try { data = await extendEmbedding(await load()); } catch (e) {
    root.innerHTML = '<div class="wrap"><p class="eyebrow">Space</p><h2>Map of all conversations</h2><p class="lede">The CS-Dialogue map file was not found next to the page.</p></div>'; return;
  }
  const F = data.features;
  // the bundled conversations, plus every conversation saved in this browser (placed among its five most similar ones)
  const items = data.convs;
  const own = items.filter(it => it.live);
  const saved = await listConversations();
  const savedById = new Map(saved.map(c => [c.id, c]));

  for (const it of own) {
    const c = savedById.get(it.id);
    it.own = true;
    it.secondaryLanguage =
      c?.secondaryLanguage || c?.lang2 || 'zh';
  }

  const newest = [...own].sort(
    (a, b) => b.created - a.created
  )[0];

  // keep the layout's own proportions (no per-axis stretching); only a uniform fit to the unit cube
  items.forEach((it) => { it.pos0 ||= it.pos; });
  { const R = Math.max(...items.map((it) => Math.max(...it.pos0.map(Math.abs)))) || 1; items.forEach((it) => { it.pos = it.pos0.map((x) => x / R); }); }
  const fIdx = Object.fromEntries(F.map((f, i) => [f.key, i]));
  const q = data.quality;
  const clusterText = (c) => c.top.slice(0, 3).map((t) => `${t.z > 0 ? 'higher' : 'lower'} ${lower(F[fIdx[t.key]].label)}`).join(', ');
  // every visit starts from the plain overview: nothing selected, panels closed, default colours and links
  selectedId = null;
  panelOpen = false;
  colourBy = 'topic';
  linkMode = 'network';

  if (!flyNext && newest && currentId() === newest.id) {
    flyNext = newest.id;
  }

  root.innerHTML = `
    <div class="wrap wide">
      <p class="eyebrow sp-label">${items.length} conversations</p>
      <h2 class="sp-h2">Map of all conversations</h2>
      <p class="lede">One point is one conversation. Each is described by ${F.length} measures (how much English and non-English, how and where the language switches, how the two speakers answer each other, how fast they talk) and placed so that similar conversations sit close together. The axes mean nothing; only distance does.</p>
      <div class="space-grid">
        <div>
          <div class="space-stage" id="sp-stage"><canvas id="sp-canvas"></canvas><div id="sp-tip" class="sp-tip"></div>
            <button class="link" id="sp-panel" aria-label="Show or hide the explanation" aria-expanded="false" title="Explanation"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5l-4.5 4.5M2.5 13.5L7 9"/></svg><span>Details</span></button>
            <button class="link" id="sp-viewbtn" aria-label="Show or hide the colour and link settings" aria-expanded="false"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M2 4h8M12 4h2M2 8h2M6 8h8M2 12h8M12 12h2"/><circle cx="11" cy="4" r="1.3"/><circle cx="5" cy="8" r="1.3"/><circle cx="11" cy="12" r="1.3"/></svg><span>Display</span></button><div class="sp-zoom"><button class="link" id="sp-in" aria-label="Zoom in">+</button><button class="link" id="sp-out" aria-label="Zoom out">−</button></div></div>
        </div>
        <div class="space-side" id="sp-view">
          <h3>Colour</h3>
          <select id="sp-colour" class="sel">
            <option value="cluster">Cluster</option>
            <option value="topic">Topic</option>
            <optgroup label="Speakers">
              <option value="s:gender">Gender composition</option>
              <option value="s:age">Mean speaker age</option>
              <option value="s:gap">Age difference</option>
            </optgroup>
            ${['use', 'switch', 'talk', 'rhythm'].map((g) => `<optgroup label="${esc(data.groups[g])}">${F.filter((f) => f.group === g).map((f) => `<option value="f:${f.key}">${esc(f.label)}</option>`).join('')}</optgroup>`).join('')}
          </select>
          <div id="sp-legend" class="sp-legend"></div>
          <h3>Each point</h3>
          <ul class="sp-key">
            <li><b>Colour</b> topic (or the measure chosen above)</li>
            <li><b>Dot size</b> ${esc(F[fIdx.sentEN].label.toLowerCase())}</li>
            <li><b>Faint halo</b> ${esc(F[fIdx.intra].label.toLowerCase())}: wider = more</li>
            <li><b>Outline</b> ${esc(F[fIdx.gap].label.toLowerCase())}: thicker = further apart</li>
          </ul>
          <h3>Links</h3>
          <div class="seg" id="sp-links"><button class="link" data-l="network">Network</button><i>·</i><button class="link" data-l="selected">Selected only</button><i>·</i><button class="link" data-l="off">Off</button></div>
          <p class="hint">Lines join each conversation to its 5 most similar conversations (by all 28 measures): <span class="lg"><i style="background:rgb(94,135,168)"></i>same cluster</span><span class="lg"><i style="background:rgb(176,82,76)"></i>different cluster</span> </p>
        </div>
        <div class="space-side" id="sp-side">
          <div id="sp-detail"></div>
          <h3>About this map</h3>
          <p class="hint">Drag to turn, scroll to zoom, click a point. ${(q.neighbourOverlap * 100).toFixed(0)}% of each conversation’s 5 closest neighbours (by all ${F.length} measures) are also its 5 closest in this map; a plain linear 3D projection keeps ${(q.pcaBaseline * 100).toFixed(0)}%, chance would be ${(q.chance * 100).toFixed(0)}%. Distances are reliable between near points, less so across the whole cloud. Points are spread evenly by pulling similar conversations together and pushing all others apart.</p>
          <p class="hint src">Data: CS-Dialogue (BAAI), 100 two-person Mandarin–English conversations, CC BY-NC-SA 4.0, non-commercial use with credit. <a href="https://huggingface.co/datasets/BAAI/CS-Dialogue" target="_blank" rel="noopener">Source</a></p>
        </div>
      </div>
    </div>`;

  $('#sp-colour', root).value = colourBy;
  $('#sp-links', root).querySelectorAll('[data-l]').forEach((b) => b.classList.toggle('on', b.dataset.l === linkMode));

  const canvas = $('#sp-canvas', root), stage = $('#sp-stage', root), tip = $('#sp-tip', root);
  const ctx = canvas.getContext('2d');
  let W = 1, H = 1, yaw = 0.9, pitch = 0.45, zoom = 1.6, panX = 0, panY = 0, flight = null, focusLock = false, hover = null, drag = null, idleUntil = 0, raf = 0, alive = true, pts = [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const sel = () => (selectedId ? byId.get(selectedId) : null);

  // ---- colour ----
  const colour = (it, pal) => {
    const nc = NODE[pal === PALETTES.ink ? 'ink' : 'paper'];
    if (colourBy === 'cluster') return hexToRgb(cHex(it.cluster, nc));
    if (colourBy === 'topic') return it.own ? hexToRgb(pal === PALETTES.ink ? '#5fd1c4' : '#1f9e8e') : hexToRgb(nc[Math.max(0, TOPICS.indexOf(it.topic))]);
    if (colourBy.startsWith('s:')) {
      return hexToRgb(
        SPEAKER_COLOURS[speakerCategory(it, colourBy)]
        || SPEAKER_COLOURS.Unknown
      );
    }
    const k = fIdx[colourBy.slice(2)];
    if (it.valid && !it.valid[k]) {
      return hexToRgb(GREY[pal === PALETTES.ink ? 'ink' : 'paper']);
    }
    return ramp(pal, Math.max(-1, Math.min(1, it.z[k] / 2)));
  };
  function legend() {
    const el = $('#sp-legend', root), P = NODE.paper;
    if (colourBy === 'cluster') {
      el.innerHTML = data.clusters.map((c) => `<div class="lgrow"><i style="background:${P[c.id % 6]}"></i><span><b>Cluster ${c.id + 1}</b> · ${c.size} conversation${c.size === 1 ? '' : 's'}<br>${esc(clusterText(c))}</span></div>`).join('') + (data.unclustered ? `<div class="lgrow"><i style="background:${GREY.paper}"></i><span><b>Unclustered</b> · ${data.unclustered} conversations<br>not close enough to any dense region</span></div>` : '');
    } else if (colourBy === 'topic') {
      el.innerHTML = TOPICS.map((t, k) => `<span class="lg"><i style="background:${P[k]}"></i>${esc(t.replace(' topics', ''))}</span>`).join('') + (own.length ? '<span class="lg"><i style="background:#1f9e8e"></i>your recordings</span>' : '');
    } else if (colourBy.startsWith('s:')) {
      const counts = new Map();

      items.forEach(it => {
        const category = speakerCategory(it, colourBy);
        counts.set(category, (counts.get(category) || 0) + 1);
      });

      el.innerHTML = [...counts.entries()].map(([label, count]) =>
        `<div class="lgrow">
          <i style="background:${SPEAKER_COLOURS[label]}"></i>
          <span>${esc(label)} · ${count}</span>
        </div>`
      ).join('');
    } else {
      const grad = (pal) => `linear-gradient(90deg, ${[-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((v) => rgba(ramp(pal, v), 1)).join(',')})`;
      el.innerHTML = `<div class="cbar" style="--gp:${grad(PALETTES.paper)};--gi:${grad(PALETTES.ink)}"><span class="cb-t">${esc(F[fIdx[colourBy.slice(2)]].label)}</span><i class="cb-bar"></i><span class="cb-e"><span>lower</span><span>vs. other conversations</span><span>higher</span></span></div>`;
    }
  }

  // ---- drawing ----
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = Math.max(stage.clientWidth, 1); H = Math.max(stage.clientHeight, 1);
    canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  let V = null;
  function setView() {
    const side = 0;
    V = { cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch), s: Math.min(W, H) * 0.34 * zoom, cx: (W - side) / 2 + panX, cy0: H / 2 + panY };
  }
  function toScreen(p) {
    if (!V) setView();
    const x = p[0], y = p[1], z = p[2];
    const x1 = x * V.cy + z * V.sy, z1 = -x * V.sy + z * V.cy, y2 = y * V.cp - z1 * V.sp, z2 = y * V.sp + z1 * V.cp;
    const k = 5 / (5 + z2);
    return { x: V.cx + x1 * k * V.s, y: V.cy0 - y2 * k * V.s, z: z2, k };
  }
  // ---- curved links between close conversations (computed once; drawn rotated with the cloud) ----
  const deg = new Array(items.length).fill(0);
  const edges = [], seen = new Set();
  // links: each conversation to its 5 most similar conversations (by all 28 measures)
  items.forEach((it, a) => it.nn.slice(0, 5).forEach(([b]) => {
    deg[b]++;
    const key = a < b ? a + '_' + b : b + '_' + a;
    if (seen.has(key)) return; seen.add(key);
    const r = ((a * 73856093) ^ (b * 19349663)) >>> 0, u = (n) => ((Math.imul(r ^ (r >>> n), 2654435761) >>> 0) / 4294967296);
    const p = items[a].pos, q = items[b].pos, d = q.map((x, k) => x - p[k]), L = Math.hypot(...d) || 1, dn = d.map((x) => x / L);
    let n1 = [dn[1] * 0 - dn[2] * 1, dn[2] * 0 - dn[0] * 0, dn[0] * 1 - dn[1] * 0]; // d × up(0,1,0)
    n1 = n1.map((x) => x / (Math.hypot(...n1) || 1));
    const n2 = [dn[1] * n1[2] - dn[2] * n1[1], dn[2] * n1[0] - dn[0] * n1[2], dn[0] * n1[1] - dn[1] * n1[0]];
    const th = u(5) * 6.283, bend = (0.22 + u(9) * 0.4) * L * (u(3) < 0.5 ? -1 : 1);
    const perp = n1.map((x, k) => x * Math.cos(th) + n2[k] * Math.sin(th));
    const c = p.map((x, k) => (x + q[k]) / 2 + perp[k] * bend), N = 10, pts3 = [];
    for (let t = 0; t <= N; t++) { const w = t / N, v = 1 - w; pts3.push(p.map((x, k) => v * v * x + 2 * v * w * c[k] + w * w * q[k])); }
    edges.push({ a, b, pts3, same: items[a].cluster >= 0 && items[a].cluster === items[b].cluster });
  }));
  const maxDeg = Math.max(...deg, 1);
  // each point's layers: colour = cluster (or the chosen colour), dot size / faint halo / outline each follow one measure (rank 0..1 across the 100 conversations)
  const LAYERS = { size: 'sentEN', halo: 'intra', ring: 'gap' };
  const rankOf = (key) => { const k = fIdx[key], order = items.map((it, i) => [it.z[k], i]).sort((a, b) => a[0] - b[0]), r = new Array(items.length); order.forEach(([, i], n) => { r[i] = n / (items.length - 1); }); return r; };
  const rk = { size: rankOf(LAYERS.size), halo: rankOf(LAYERS.halo), ring: rankOf(LAYERS.ring) };
  const ICON = 0.65;   // overall icon scale: dot, halo and outline shrink together
  const radius = rk.size.map((v) => ICON * (1.9 + 4.2 * v ** 2.2));
  const hubCut = [...deg].sort((x, y) => y - x)[Math.floor(items.length * 0.08)] ?? maxDeg;

  function draw() {
    const dark = document.body.classList.contains('ink'), pal = dark ? PALETTES.ink : PALETTES.paper, ink = hexToRgb(pal.ink), ec = EDGE[dark ? 'ink' : 'paper'];
    ctx.clearRect(0, 0, W, H); setView();
    const S = items.map((it, i) => ({ it, i, s: toScreen(it.pos) })), s0 = sel(), si = s0 ? items.indexOf(s0) : -1;
    const near = s0 ? new Set(s0.nn.slice(0, 5).map(([j]) => j)) : new Set();
    // faint frame (it only holds the cloud; the axes mean nothing)
    const c = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((v) => toScreen(v.map((x) => x * 0.78)));
    ctx.strokeStyle = rgba(ink, 0.07); ctx.lineWidth = 0.8; ctx.beginPath();
    [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].forEach(([a, b]) => { ctx.moveTo(c[a].x, c[a].y); ctx.lineTo(c[b].x, c[b].y); });
    ctx.stroke();
    // curved links
    ctx.lineWidth = 0.85; ctx.lineCap = 'round';
    const path = (e) => {
      const P = e.pts3, n = P.length;
      for (let t = 0; t < n; t++) {
        const x = P[t][0], y = P[t][1], z = P[t][2];
        const x1 = x * V.cy + z * V.sy, z1 = -x * V.sy + z * V.cy, y2 = y * V.cp - z1 * V.sp, z2 = y * V.sp + z1 * V.cp, k = 5 / (5 + z2);
        const px = V.cx + x1 * k * V.s, py = V.cy0 - y2 * k * V.s;
        t ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
    };
    const curve = (e, alpha, w) => {
      const col = e.same ? ec.same : ec.cross; ctx.lineWidth = w * 0.8; ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha * (e.same ? 1.05 : 0.8)})`; ctx.beginPath(); path(e); ctx.stroke();
    };
    if (linkMode === 'network') {
      // one stroke per (colour, depth band, dimmed?) instead of one per link
      const groups = new Map();
      for (const e of edges) {
        const z = (S[e.a].s.z + S[e.b].s.z) / 2, dim = si >= 0 && e.a !== si && e.b !== si ? 0.3 : 1;
        const al = Math.round(Math.max(0.2, Math.min(0.62, 0.46 - z * 0.12)) * dim * 12) / 12, key = (e.same ? 's' : 'c') + al;
        (groups.get(key) || groups.set(key, { same: e.same, al, list: [] }).get(key)).list.push(e);
      }
      ctx.lineWidth = 0.64;
      for (const g of groups.values()) {
        const col = g.same ? ec.same : ec.cross; ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${g.al * (g.same ? 1.05 : 0.8)})`;
        ctx.beginPath(); for (const e of g.list) path(e); ctx.stroke();
      }
    }
    if (linkMode !== 'off' && si >= 0) for (const e of edges) if (e.a === si || e.b === si) curve(e, 0.9, 1.4);
    // points, far to near
    pts = [];
    S.sort((a, b) => b.s.z - a.s.z);
    ctx.font = '500 10px "Hanken Grotesk", -apple-system, Arial, sans-serif'; ctx.textAlign = 'left';
    for (const { it, i, s } of S) {
      const dim = si >= 0 && linkMode === 'selected' && i !== si && !near.has(i) ? 0.3 : 1;
      const r = radius[i] * s.k * Math.sqrt(zoom), depth = Math.max(0.6, Math.min(1, 0.8 + (s.k - 1) * 0.9)), col = colour(it, pal);
      const haloR = r + ICON * (3 + 7 * rk.halo[i] * s.k), ringR = r + ICON * 1.8;
      ctx.fillStyle = rgba(col, (0.05 + 0.1 * rk.size[i]) * dim); ctx.beginPath(); ctx.arc(s.x, s.y, haloR, 0, 7); ctx.fill();
      ctx.strokeStyle = rgba(col, (0.18 + 0.6 * rk.size[i]) * depth * dim); ctx.lineWidth = ICON * (0.4 + 1.1 * rk.ring[i]) + 0.1; ctx.beginPath(); ctx.arc(s.x, s.y, ringR, 0, 7); ctx.stroke();
      ctx.fillStyle = rgba(col, 0.93 * depth * dim);
      ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, 7); ctx.fill();
      if (i === si || it === hover || near.has(i)) {
        ctx.strokeStyle = rgba(ink, i === si || it === hover ? 0.95 : 0.55); ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(s.x, s.y, haloR + (i === si ? 4 : 2), 0, 7); ctx.stroke();
        ctx.fillStyle = rgba(ink, i === si || it === hover ? 0.95 : 0.65); ctx.fillText(it.title.replace('CS-Dialogue ', ''), s.x + r + 9, s.y + 3);
      }
      if (it.live && it === newest) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 500);
        ctx.strokeStyle = rgba(col, 0.25 + pulse * 0.45);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(s.x, s.y, haloR + 4 + pulse * 3, 0, 7);
        ctx.stroke();
      }
      pts.push({ it, x: s.x, y: s.y });
    }
  }
  // ---- fly to a conversation: turn it to the front, zoom in and centre it ----
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  function flyTo(id) {
    const it = id ? byId.get(id) : null;
    const from = { yaw, pitch, zoom, panX, panY };
    let to;
    if (!it) to = { yaw, pitch, zoom: 1.6, panX: 0, panY: 0 };
    else {
      const keep = { yaw, pitch, zoom, panX, panY };
      let best = null;
      for (let yw = 0; yw < 6.283; yw += 0.05) for (let pt = -0.5; pt <= 0.5; pt += 0.1) {
        const z1 = -it.pos[0] * Math.sin(yw) + it.pos[2] * Math.cos(yw), z2 = it.pos[1] * Math.sin(pt) + z1 * Math.cos(pt);
        const cost = z2 + 0.25 * Math.abs(pt);
        if (!best || cost < best.cost) best = { yw, pt, cost };
      }
      yaw = best.yw; pitch = best.pt; zoom = 2.8; panX = 0; panY = 0; V = null;
      const sc = toScreen(it.pos); to = { yaw, pitch, zoom, panX: V.cx - sc.x, panY: V.cy0 - sc.y };
      ({ yaw, pitch, zoom, panX, panY } = keep); V = null;
    }
    to.yaw = from.yaw + ((((to.yaw - from.yaw) % 6.283185) + 9.424778) % 6.283185 - 3.141593);
    flight = { from, to, t0: performance.now(), dur: 950 };
    focusLock = !!it; wakeAt = performance.now();
  }
  function stepFlight(now) {
    if (!flight) return;
    const k = ease(Math.min(1, (now - flight.t0) / flight.dur)), f = flight.from, t = flight.to;
    yaw = f.yaw + (t.yaw - f.yaw) * k; pitch = f.pitch + (t.pitch - f.pitch) * k; zoom = f.zoom + (t.zoom - f.zoom) * k;
    panX = f.panX + (t.panX - f.panX) * k; panY = f.panY + (t.panY - f.panY) * k;
    if (k >= 1) flight = null;
  }
  let last = 0, wakeAt = performance.now();
  ['pointermove', 'pointerdown', 'wheel', 'keydown', 'change', 'click'].forEach((ev) => root.addEventListener(ev, () => { wakeAt = performance.now(); }, { passive: true }));
  const frame = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden || now - last < 24 || now - wakeAt > 30000) return;   // nothing is drawn while the tab is hidden or after 30 s without any input          // paused in a hidden tab, about 40 frames a second at most
    const dt = Math.min(now - last, 64) / 16.7; last = now;
    stepFlight(now);
    if (!drag && !flight && !focusLock && performance.now() > idleUntil) yaw += 0.0022 * dt;
    draw(); if (ptr && !drag) updateHover();
  };

  // ---- interaction ----
  const nearest = (mx, my) => { let b = null, bd = 16 * 16; for (const p of pts) { const d = (p.x - mx) ** 2 + (p.y - my) ** 2; if (d < bd) { bd = d; b = p; } } return b; };
  // the cloud keeps turning under a resting pointer, so the hovered point is re-found after every frame
  let ptr = null;
  function updateHover() {
    const h = ptr ? nearest(ptr.x, ptr.y) : null;
    hover = h ? h.it : null;
    if (h) { tip.innerHTML = `<b>${esc(h.it.title)}</b><span>${esc(pairOf(h.it))} · ${esc(h.it.topic)} · ${Math.round(h.it.duration / 60)} min</span>`; tip.style.left = Math.min(h.x + 14, W - 170) + 'px'; tip.style.top = Math.max(h.y - 10, 4) + 'px'; tip.style.opacity = 1; }
    else tip.style.opacity = 0;
  }
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
      yaw += dx * 0.007; pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * 0.007)); idleUntil = performance.now() + 4000;
    }
    ptr = { x: e.clientX - r.left, y: e.clientY - r.top }; updateHover();
    canvas.style.cursor = hover ? 'pointer' : drag ? 'grabbing' : 'grab';
  });
  canvas.addEventListener('pointerup', (e) => {
    const was = drag; drag = null;
    if (was && was.moved < 5) { const r = canvas.getBoundingClientRect(), h = nearest(e.clientX - r.left, e.clientY - r.top); choose(h ? h.it.id : null); }
  });
  canvas.addEventListener('pointerleave', () => { ptr = null; hover = null; tip.style.opacity = 0; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(0.5, Math.min(4, zoom * (e.deltaY < 0 ? 1.1 : 0.91))); }, { passive: false });
  $('#sp-in', root).addEventListener('click', () => { zoom = Math.min(3.2, zoom * 1.25); });
  $('#sp-out', root).addEventListener('click', () => { zoom = Math.max(0.6, zoom / 1.25); });

  function detail() {
    const it = sel(), el = $('#sp-detail', root);
    if (!it) { el.innerHTML = '<h3>Selected</h3><p class="hint">Click a point to see what it is close to and what sets it apart.</p>'; return; }
    const dev = it.z.map((z, k) => ({ k, z }))
      .filter(v => !it.valid || it.valid[v.k]).sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 5);
    const sp = speakerDetails(it, savedById.get(it.id));
    el.innerHTML = `
      <h3>Selected</h3>
      <h4 class="sp-name">${esc(it.title)}</h4>
      <p class="hint">${esc(pairOf(it))}<br>${esc(it.topic)} · ${Math.round(it.duration / 60)} min · ${it.words.toLocaleString()} words<br>${it.live ? 'Projected recording' : it.cluster < 0 ? 'Unclustered' : 'Cluster ' + (it.cluster + 1)}</p>
      <div class="sp-people">${sp}</div>

      ${it.live ? `<p class="hint">
        Approximate placement using corpus neighbours.
        ${it.singleSpeaker ? 'Speaker-dependent measures excluded.' : ''}
      </p>` : ''}
      <h3>Closest conversations</h3>
      <ul class="sp-list">${it.nn.slice(0, 5).map(([j, d]) => `<li><button class="sp-row" data-id="${items[j].id}"><i style="background:${cHex(items[j].cluster, NODE.paper)}"></i><span>${esc(items[j].title.replace('CS-Dialogue ', ''))}${speakerLine(items[j].speakers, false) ? `<small>${esc(speakerLine(items[j].speakers, false))}</small>` : ''}</span><em>${d.toFixed(1)}</em></button></li>`).join('')}</ul>
      <p class="hint">Number = standardized feature distance (smaller is more alike).</p>
      <h3>What sets it apart</h3>
      <table class="sp-feat">${dev.map(({ k, z }) => `<tr><td>${esc(F[k].label)}</td><td class="dz"><span class="zbar"><b class="${z < 0 ? 'neg' : ''}" style="width:${Math.min(100, Math.abs(z) / 3 * 100)}%"></b></span></td><td>${z > 0 ? 'higher' : 'lower'}</td></tr>`).join('')}</table>
      <div class="actions"><button class="link" id="sp-open">Open trajectory</button><button class="link" id="sp-edit">View transcript</button></div>`;
    $('#sp-open', root).addEventListener('click', () => { setCurrent(it.id); go('trajectory'); });
    $('#sp-edit', root).addEventListener('click', () => { setCurrent(it.id); requestEdit(); go('collect'); });
    el.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => choose(b.dataset.id)));
  }
  const side = $('#sp-side', root), view = $('#sp-view', root), btn = $('#sp-panel', root), vbtn = $('#sp-viewbtn', root);
  let viewOpen = false;
  const sync = () => { side.classList.toggle('open', panelOpen); view.classList.toggle('open', viewOpen); btn.setAttribute('aria-expanded', String(panelOpen)); btn.classList.toggle('on', panelOpen); vbtn.setAttribute('aria-expanded', String(viewOpen)); vbtn.classList.toggle('on', viewOpen); };
  const setPanel = (on) => { panelOpen = on; if (on) viewOpen = false; sync(); };       // the two panels share one spot, so only one is open
  const setDisplay = (on) => { viewOpen = on; if (on) panelOpen = false; sync(); };
  btn.addEventListener('click', () => setPanel(!panelOpen)); vbtn.addEventListener('click', () => setDisplay(!viewOpen)); sync();
  const onKey = (e) => { if (e.key === 'Escape' && (panelOpen || viewOpen)) { panelOpen = viewOpen = false; sync(); } }; window.addEventListener('keydown', onKey);
  function choose(id) { const had = !!selectedId; selectedId = id; detail(); if (id) setPanel(true); else if (focusLock || had) { if (focusLock) flyTo(null); } }
  $('#sp-colour', root).addEventListener('change', (e) => { colourBy = e.target.value; legend(); });
  $('#sp-links', root).addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if (!b) return; linkMode = b.dataset.l; $('#sp-links', root).querySelectorAll('[data-l]').forEach((x) => x.classList.toggle('on', x === b)); });

  legend(); detail();
  if (flyNext && byId.has(flyNext)) { const id = flyNext; flyNext = false; setTimeout(() => { if (!alive) return; flyTo(id); setTimeout(() => { if (alive && focusLock) choose(id); }, 1000); }, 600); } else flyNext = false;
  const ro = new ResizeObserver(resize); ro.observe(stage); resize();
  raf = requestAnimationFrame(frame);
  show.cleanup = () => { alive = false; window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf); ro.disconnect(); };
}
