import { extendEmbedding } from './live-embedding.js';
// The small point icon used in the Library: the same point as in Space (dot, faint halo, outline),
// placed against the 100 corpus conversations so that its size, halo and outline mean the same thing.
import { tokensFromUtterances } from './transcript.js';
import { analyze } from './analyze.js';
import { computeFeatures } from './embed-features.js';
import { PALETTES, rgba, hexToRgb } from './colors.js';

const NODE = ['#b0524c', '#5b88ab', '#c8a548', '#7b9b7a', '#8a6c9e', '#c88fa6'], GREY = '#a9a9a9';
const TOPICS = ['personal topics', 'entertainment', 'education', 'job', 'technology', 'sports'], TOPIC_HEX = NODE;
const LOG = new Set(['turnLen', 'filler', 'silence', 'repeat', 'repeatX', 'tpm', 'minLen']);
const LAYERS = { size: 'sentEN', halo: 'intra', ring: 'gap' };   // keep in step with view-space.js

let corpus = null;
const loadCorpus = () => (corpus ||= fetch('corpus/cs-dialogue-embedding.json').then((r) => { if (!r.ok) throw new Error('missing'); return r.json(); }).then((d) => {
  const keys = d.features.map((f) => f.key), t = (key, v) => (LOG.has(key) ? Math.log1p(v) : v);
  const cols = keys.map((k) => d.convs.map((c) => t(k, c.raw[k])));
  const mean = cols.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
  const sd = cols.map((c, i) => Math.sqrt(c.reduce((a, b) => a + (b - mean[i]) ** 2, 0) / c.length) || 1);
  return { d, keys, t, mean, sd };
}).catch((e) => { corpus = null; throw e; }));

const pct = (arr, v) => arr.filter((x) => x <= v).length / arr.length;

// conversation record ({turns}) -> where it sits among the corpus
export async function placeConversation(conv) {
  const { d } = await loadCorpus();
  const extended = await extendEmbedding(d);

  const entry = extended.convs.find(
    c => c.id === conv.id
  );

  if (!entry) {
    throw new Error('Not enough speech for spatial analysis');
  }

  const rank = (name) => {
    const key = LAYERS[name];
    const index = d.features.findIndex(f => f.key === key);

    if (entry.valid && entry.valid[index] === false) {
      return 0;
    }

    const value = entry.raw[key];

    if (!Number.isFinite(value)) return 0;

    return pct(
      d.convs.map(c => c.raw[key]),
      value
    );
  };

  return {
    size: rank('size'),
    halo: rank('halo'),
    ring: rank('ring'),
    cluster: entry.cluster,
    near: entry.nn.map(([j]) => d.convs[j]),
    hex: '#5c7e7e',
    singleSpeaker: entry.singleSpeaker,
    position: entry.pos
  };
}

export function drawIcon(canvas, p) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), w = canvas.clientWidth || 260, h = p.tile ? w : 54;
  canvas.width = w * dpr; canvas.height = h * dpr; canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const ink = hexToRgb(PALETTES.paper.ink), hex = (c) => (c < 0 ? GREY : NODE[c % 6]);
  const solo = !!p.solo, cx = solo ? w / 2 : 34, cy = h / 2, k = p.tile ? w / 44 : solo ? 1.5 : 1, r = k * (2.6 + 6 * p.size ** 2.2), halo = r + k * (4 + 9 * p.halo), ring = r + k * 2.6;
  // five most similar corpus conversations, as small points joined by curved links
  (solo ? [] : p.near).forEach((c, i) => {
    const x = 92 + i * ((w - 112) / 4), y = cy + Math.sin(i * 2.1 + 0.6) * 15, col = hexToRgb(hex(c.cluster));
    ctx.strokeStyle = rgba(hexToRgb('#7a98b0'), 0.55); ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo((cx + x) / 2, cy + (i % 2 ? -1 : 1) * (10 + i * 2), x, y); ctx.stroke();
    ctx.fillStyle = rgba(col, 0.85); ctx.beginPath(); ctx.arc(x, y, 2.1, 0, 7); ctx.fill();
  });
  const col = hexToRgb(p.hex || hex(p.cluster));
  ctx.fillStyle = rgba(col, 0.1 + 0.1 * p.size); ctx.beginPath(); ctx.arc(cx, cy, halo, 0, 7); ctx.fill();
  ctx.strokeStyle = rgba(col, 0.25 + 0.6 * p.size); ctx.lineWidth = 0.5 + 1.4 * p.ring; ctx.beginPath(); ctx.arc(cx, cy, ring, 0, 7); ctx.stroke();
  ctx.fillStyle = rgba(col, 0.9); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  void ink;
}

// every corpus conversation with its icon values (ranks among the 100), ready to draw
export async function corpusItems() {
  const { d } = await loadCorpus();
  const col = (k) => d.convs.map((c) => c.raw[k]);
  const S = col(LAYERS.size), H = col(LAYERS.halo), R = col(LAYERS.ring);
  return d.convs.map((c) => ({
    conv: c,
    p: { solo: true, tile: true, hex: TOPIC_HEX[Math.max(0, TOPICS.indexOf(c.topic))], size: pct(S, c.raw[LAYERS.size]), halo: pct(H, c.raw[LAYERS.halo]), ring: pct(R, c.raw[LAYERS.ring]), cluster: c.cluster, near: c.nn.slice(0, 5).map(([j]) => d.convs[j]) },
  }));
}

export const ownSpeakers = (conv) => ['A', 'B'].map((k) => { const i = (conv.speakerInfo || {})[k] || {}; return { name: i.name, g: i.gender && i.gender[0], age: i.age, region: i.region }; });
export function speakerLine(list, letters = true) {
  if (!list || !list.some((p) => p && (p.name || p.g || p.age || p.region))) return '';
  return list.map((p, k) => {
    p = p || {};
    const d = [[p.g, p.age].filter(Boolean).join(' '), p.region].filter(Boolean).join(', ') || '?';
    return (letters ? 'AB'[k] + (p.name ? ' (' + p.name + ')' : '') + ': ' : '') + d;
  }).join(' · ');
}

export const iconHex = (p) => p.hex || (p.cluster < 0 ? GREY : NODE[p.cluster % 6]);

