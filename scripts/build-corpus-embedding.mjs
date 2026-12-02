// Build the embedding map of the CS-Dialogue corpus: features per conversation -> standardise -> t-SNE in 3D.
// Usage: node scripts/build-corpus-embedding.mjs      (reads/writes public/corpus/)
import fs from 'node:fs';
import { tokensFromUtterances } from '../public/js/transcript.js';
import { analyze } from '../public/js/analyze.js';
import { FEATURES, GROUPS, computeFeatures } from '../public/js/embed-features.js';
import { standardise, umap, dbscan, forceLayout, knn, neighbourOverlap, pca, dist2 } from './embed-math.mjs';

const src = JSON.parse(fs.readFileSync('public/corpus/cs-dialogue-utterances.json', 'utf8'));
const rows = [];
for (const c of src.convs) {
  const tokens = tokensFromUtterances(c.u);
  const an = analyze({ meta: { id: c.id, speakers: ['A', 'B'] }, tokens }, { seriesHalfWindow: 45, seriesStep: 10 });
  const raw = computeFeatures(an, c.u);
  rows.push({ c, an, raw });
  if (rows.length % 20 === 0) console.log('features', rows.length);
}
// skewed measures are put on a log scale, then every feature is standardised and extreme values clipped at ±3 SD
// so that one odd conversation cannot stretch the whole map
const LOG = new Set(['turnLen', 'filler', 'silence', 'repeat', 'repeatX', 'tpm', 'minLen']);
const X = rows.map((r) => FEATURES.map((f) => (LOG.has(f.key) ? Math.log1p(r.raw[f.key]) : r.raw[f.key])));
const Z = standardise(X).Z.map((v) => v.map((x) => Math.max(-3, Math.min(3, x))));

// 3D map (UMAP): similar conversations end up close together
const Y = umap(Z, { nNeighbors: 15, epochs: 600, seed: 11 });
const rad = Math.max(...Y.map((y) => Math.hypot(...y)));
const umapPos = Y.map((y) => y.map((x) => x / rad));   // used only to find clusters

// how well does the map keep neighbourhoods? (k = 5)
// positions on screen: force layout of the similarity network (links = each conversation's 5 most similar conversations)
const pos = forceLayout(Z, 5).map((p) => p.map((x) => +x.toFixed(4)));
const overlap = neighbourOverlap(Z, pos, 5), overlapUmap = neighbourOverlap(Z, umapPos, 5);
const ax = pca(Z, 3), pcaPos = Z.map((v) => ax.map((a) => v.reduce((s, x, i) => s + x * a[i], 0)));
const baseline = neighbourOverlap(Z, pcaPos, 5);
console.log('neighbour overlap  layout', overlap.toFixed(3), ' UMAP', overlapUmap.toFixed(3), ' PCA-3D', baseline.toFixed(3), ' chance', (5 / 99).toFixed(3));

// clusters = dense regions of the map. eps is the smallest radius that leaves few points unclustered while still giving several clusters
const P = umapPos, MIN_PTS = 4, MIN_SIZE = 6;
let best = null;
for (let eps = 0.04; eps <= 0.6; eps += 0.01) {
  const lab = dbscan(P, eps, MIN_PTS);
  const sizes = {}; lab.forEach((l) => { if (l >= 0) sizes[l] = (sizes[l] || 0) + 1; });
  const keep = Object.keys(sizes).filter((l) => sizes[l] >= MIN_SIZE);
  const noise = 1 - keep.reduce((a, l) => a + sizes[l], 0) / P.length;
  if (keep.length >= 3 && keep.length <= 8 && noise <= 0.1) { best = { eps, lab, keep: keep.map(Number) }; break; }
  if (keep.length >= 3 && keep.length <= 8 && (!best || noise < best.noise)) best = { eps, lab, keep: keep.map(Number), noise };
}
if (!best) throw new Error('no clustering found');
console.log('cluster radius', best.eps.toFixed(2));
const order = best.keep.map((l) => ({ l, n: best.lab.filter((x) => x === l).length })).sort((a, b) => b.n - a.n);
const remap = new Map(order.map((o, i) => [o.l, i]));
const cl = best.lab.map((l) => (remap.has(l) ? remap.get(l) : -1));
const clusters = order.map((o, m) => {
  const idx = cl.map((l, i) => (l === m ? i : -1)).filter((i) => i >= 0);
  const mz = FEATURES.map((_, d) => idx.reduce((a, i) => a + Z[i][d], 0) / idx.length);
  const top = mz.map((z, d) => ({ key: FEATURES[d].key, z: +z.toFixed(2) })).sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 4);
  return { id: m, size: idx.length, top };
});
const unclustered = cl.filter((l) => l < 0).length;

const nn = knn(Z, 6);
const sdv = FEATURES.map((_, d) => Math.sqrt(X.reduce((a, r) => a + (r[d] - X.reduce((s, q) => s + q[d], 0) / X.length) ** 2, 0) / X.length));
const out = {
  source: src.source,
  features: FEATURES.map(({ key, group, label }) => ({ key, group, label })), groups: GROUPS,
  method: 'force layout of the similarity network; clusters from UMAP',
  quality: { neighbourOverlap: +overlap.toFixed(3), pcaBaseline: +baseline.toFixed(3), chance: +(5 / 99).toFixed(3), k: 5 },
  clusters, unclustered,
  convs: rows.map((r, i) => ({
    id: r.c.id, title: 'CS-Dialogue ' + r.c.id.slice(4).replace('-', ' × '), topic: r.c.topic,
    speakers: r.c.speakers.map((s) => ({ g: s.g, age: s.age, region: s.region })),
    duration: Math.round(r.an.meta.duration), words: r.an.tokens.filter((t) => !t.filler).length,
    raw: Object.fromEntries(FEATURES.map((f) => [f.key, +r.raw[f.key].toFixed(4)])),
    z: Z[i].map((v) => +v.toFixed(2)), pos: pos[i], cluster: cl[i],
    nn: nn[i].map(([j, d]) => [j, +Math.sqrt(d).toFixed(2)]),
  })),
};
fs.writeFileSync('public/corpus/cs-dialogue-embedding.json', JSON.stringify(out));
console.log('wrote', out.convs.length, 'conversations;', FEATURES.length, 'features; clusters', clusters.map((c) => c.size).join('/'), 'unclustered', unclustered);
