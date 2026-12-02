// Small numerical helpers for building the embedding map: standardising, PCA, t-SNE (3D), k-means, nearest neighbours.
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

export function standardise(X) {
  const n = X.length, d = X[0].length, mean = Array(d).fill(0), sd = Array(d).fill(0);
  X.forEach((v) => v.forEach((x, i) => (mean[i] += x / n)));
  X.forEach((v) => v.forEach((x, i) => (sd[i] += (x - mean[i]) ** 2 / n)));
  sd.forEach((_, i) => (sd[i] = Math.sqrt(sd[i]) || 1));
  return { Z: X.map((v) => v.map((x, i) => (x - mean[i]) / sd[i])), mean, sd };
}
export const dist2 = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return s; };

// top eigenvectors of the covariance by power iteration with deflation
export function pca(Z, k = 3, seed = 3) {
  const n = Z.length, d = Z[0].length, r = rng(seed), axes = [];
  const C = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => Z.reduce((a, v) => a + v[i] * v[j], 0) / n));
  for (let c = 0; c < k; c++) {
    let v = Array.from({ length: d }, () => r() - 0.5);
    for (let it = 0; it < 300; it++) {
      const w = C.map((row) => row.reduce((a, x, j) => a + x * v[j], 0));
      const nrm = Math.hypot(...w) || 1; v = w.map((x) => x / nrm);
    }
    const lam = C.map((row) => row.reduce((a, x, j) => a + x * v[j], 0)).reduce((a, x, i) => a + x * v[i], 0);
    axes.push(v);
    for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) C[i][j] -= lam * v[i] * v[j];
  }
  return axes;
}

export function tsne(Z, { perplexity = 15, dim = 3, iters = 1500, seed = 1, lr = 150 } = {}) {
  const n = Z.length, r = rng(seed);
  const D = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => dist2(Z[i], Z[j])));
  const P = Array.from({ length: n }, () => new Float64Array(n));
  const target = Math.log(perplexity);
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = Infinity, beta = 1;
    for (let t = 0; t < 60; t++) {
      let sum = 0, h = 0;
      const row = new Float64Array(n);
      for (let j = 0; j < n; j++) if (j !== i) { row[j] = Math.exp(-D[i][j] * beta); sum += row[j]; }
      sum = sum || 1e-12;
      for (let j = 0; j < n; j++) if (j !== i) { row[j] /= sum; if (row[j] > 1e-12) h -= row[j] * Math.log(row[j]); }
      if (Math.abs(h - target) < 1e-5) { P[i] = row; break; }
      if (h > target) { lo = beta; beta = hi === Infinity ? beta * 2 : (beta + hi) / 2; } else { hi = beta; beta = (beta + lo) / 2; }
      P[i] = row;
    }
  }
  const Ps = Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (_, j) => Math.max((P[i][j] + P[j][i]) / (2 * n), 1e-12)));
  // start from the PCA layout (small) so the global arrangement is stable between runs
  const ax = pca(Z, dim, seed + 1);
  let Y = Z.map((v) => ax.map((a) => v.reduce((s, x, i) => s + x * a[i], 0) * 1e-2 + gauss(r) * 1e-4));
  const vel = Y.map(() => Array(dim).fill(0)), gains = Y.map(() => Array(dim).fill(1));
  for (let it = 0; it < iters; it++) {
    const ex = it < 250 ? 12 : 1, mom = it < 250 ? 0.5 : 0.8;
    const num = Array.from({ length: n }, () => new Float64Array(n));
    let z = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const q = 1 / (1 + dist2(Y[i], Y[j])); num[i][j] = num[j][i] = q; z += 2 * q; }
    const grad = Y.map(() => Array(dim).fill(0));
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const m = (ex * Ps[i][j] - num[i][j] / z) * num[i][j] * 4;
      for (let c = 0; c < dim; c++) grad[i][c] += m * (Y[i][c] - Y[j][c]);
    }
    for (let i = 0; i < n; i++) for (let c = 0; c < dim; c++) {
      gains[i][c] = Math.sign(grad[i][c]) === Math.sign(vel[i][c]) ? gains[i][c] * 0.8 : gains[i][c] + 0.2;
      gains[i][c] = Math.max(gains[i][c], 0.01);
      vel[i][c] = mom * vel[i][c] - lr * gains[i][c] * grad[i][c];
      Y[i][c] += vel[i][c];
    }
    const mean = Array(dim).fill(0); Y.forEach((y) => y.forEach((x, c) => (mean[c] += x / n)));
    Y = Y.map((y) => y.map((x, c) => x - mean[c]));
  }
  return Y;
}

export function knn(X, k) {
  return X.map((a, i) => X.map((b, j) => [j, dist2(a, b)]).filter(([j]) => j !== i).sort((p, q) => p[1] - q[1]).slice(0, k));
}
// share of each point's k nearest neighbours in the original space that are also among its k nearest in the map
export function neighbourOverlap(Zhigh, Ylow, k = 5) {
  const a = knn(Zhigh, k), b = knn(Ylow, k);
  return a.reduce((s, row, i) => s + row.filter(([j]) => b[i].some(([m]) => m === j)).length / k, 0) / a.length;
}

export function kmeans(Z, k, { seed = 1, restarts = 30 } = {}) {
  const r = rng(seed); let best = null;
  for (let rs = 0; rs < restarts; rs++) {
    const cent = [Z[Math.floor(r() * Z.length)].slice()];
    while (cent.length < k) {
      const d = Z.map((v) => Math.min(...cent.map((c) => dist2(v, c)))), tot = d.reduce((a, b) => a + b, 0);
      let u = r() * tot, idx = 0; for (; idx < d.length - 1 && u > d[idx]; idx++) u -= d[idx];
      cent.push(Z[idx].slice());
    }
    let lab = Array(Z.length).fill(-1), inertia = 0;
    for (let it = 0; it < 100; it++) {
      let moved = false; inertia = 0;
      Z.forEach((v, i) => { let b = 0, bd = Infinity; cent.forEach((c, m) => { const d = dist2(v, c); if (d < bd) { bd = d; b = m; } }); inertia += bd; if (lab[i] !== b) { lab[i] = b; moved = true; } });
      if (!moved) break;
      cent.forEach((c, m) => { const mem = Z.filter((_, i) => lab[i] === m); if (mem.length) for (let d = 0; d < c.length; d++) c[d] = mem.reduce((a, v) => a + v[d], 0) / mem.length; });
    }
    if (!best || inertia < best.inertia) best = { lab: lab.slice(), cent: cent.map((c) => c.slice()), inertia };
  }
  return best;
}

// ---- UMAP (compact implementation of the algorithm of McInnes et al. 2018) ----
// Fuzzy neighbourhood graph in the feature space, then a force layout that keeps close points close.
// Differences from the reference library: the layout starts from a PCA projection instead of a spectral embedding.
const UMAP_A = 1.5769, UMAP_B = 0.8951;   // curve constants for min_dist = 0.1, spread = 1 (umap-learn defaults)
export function umap(Z, { nNeighbors = 15, dim = 3, epochs = 600, seed = 1, negSamples = 5 } = {}) {
  const n = Z.length, r = rng(seed), k = Math.min(nNeighbors, n - 1);
  const neigh = Z.map((a, i) => Z.map((b, j) => [j, Math.sqrt(dist2(a, b))]).filter(([j]) => j !== i).sort((p, q) => p[1] - q[1]).slice(0, k));
  const target = Math.log2(k);
  const W = Array.from({ length: n }, () => new Float64Array(n));
  neigh.forEach((row, i) => {
    const rho = row[0][1];
    let lo = 0, hi = Infinity, sigma = 1;
    for (let t = 0; t < 64; t++) {
      const s = row.reduce((a, [, d]) => a + Math.exp(-Math.max(0, d - rho) / sigma), 0);
      if (Math.abs(s - target) < 1e-5) break;
      if (s > target) { hi = sigma; sigma = (lo + hi) / 2; } else { lo = sigma; sigma = hi === Infinity ? sigma * 2 : (sigma + hi) / 2; }
    }
    row.forEach(([j, d]) => { W[i][j] = Math.exp(-Math.max(0, d - rho) / sigma); });
  });
  const edges = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const w = W[i][j] + W[j][i] - W[i][j] * W[j][i];
    if (w > 1e-4) edges.push([i, j, w]);
  }
  const wmax = Math.max(...edges.map((e) => e[2]));
  // initial layout: PCA, scaled to a box of width 10
  const ax = pca(Z, dim, seed + 1);
  let Y = Z.map((v) => ax.map((a) => v.reduce((s, x, i) => s + x * a[i], 0)));
  for (let c = 0; c < dim; c++) {
    const lo = Math.min(...Y.map((y) => y[c])), hi = Math.max(...Y.map((y) => y[c]));
    Y.forEach((y) => { y[c] = ((y[c] - lo) / (hi - lo || 1)) * 10 + (r() - 0.5) * 1e-3; });
  }
  const clip = (x) => Math.max(-4, Math.min(4, x));
  for (let e = 0; e < epochs; e++) {
    const alpha = 1 - e / epochs;
    for (const [i, j, w] of edges) {
      if (r() > w / wmax) continue;
      let d2 = 0; for (let c = 0; c < dim; c++) d2 += (Y[i][c] - Y[j][c]) ** 2;
      if (d2 > 0) {
        const g = (-2 * UMAP_A * UMAP_B * d2 ** (UMAP_B - 1)) / (1 + UMAP_A * d2 ** UMAP_B);
        for (let c = 0; c < dim; c++) { const d = clip(g * (Y[i][c] - Y[j][c])) * alpha; Y[i][c] += d; Y[j][c] -= d; }
      }
      for (let s = 0; s < negSamples; s++) {
        const m = Math.floor(r() * n); if (m === i) continue;
        let q = 0; for (let c = 0; c < dim; c++) q += (Y[i][c] - Y[m][c]) ** 2;
        if (q <= 0) continue;
        const g = (2 * UMAP_B) / ((0.001 + q) * (1 + UMAP_A * q ** UMAP_B));
        for (let c = 0; c < dim; c++) Y[i][c] += clip(g * (Y[i][c] - Y[m][c])) * alpha;
      }
    }
  }
  const mean = Array(dim).fill(0); Y.forEach((y) => y.forEach((x, c) => (mean[c] += x / n)));
  return Y.map((y) => y.map((x, c) => x - mean[c]));
}

// density clustering on the map: points that sit in a dense region together form a cluster; the rest stay unclustered (-1)
export function dbscan(P, eps, minPts) {
  const n = P.length, lab = Array(n).fill(undefined), near = (i) => P.map((p, j) => [j, dist2(P[i], p) <= eps * eps]).filter(([, ok]) => ok).map(([j]) => j);
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (lab[i] !== undefined) continue;
    const nb = near(i);
    if (nb.length < minPts) { lab[i] = -1; continue; }
    lab[i] = c;
    const queue = nb.filter((j) => j !== i);
    while (queue.length) {
      const j = queue.pop();
      if (lab[j] === -1) lab[j] = c;
      if (lab[j] !== undefined) continue;
      lab[j] = c;
      const nj = near(j);
      if (nj.length >= minPts) queue.push(...nj);
    }
    c++;
  }
  return lab;
}

// ---- force layout (Fruchterman-Reingold, 3D) on the nearest-neighbour graph ----
// Every point is pushed away from every other point (so the cloud spreads evenly) and pulled toward the points it is linked to
// (its k most similar conversations). Starting from a PCA projection keeps the overall arrangement stable.
export function forceLayout(Z, k = 5, { iters = 400, seed = 5 } = {}) {
  const n = Z.length, r = rng(seed), nn = knn(Z, k), key = new Set(), E = [];
  nn.forEach((row, a) => row.forEach(([b]) => { const kk = a < b ? a * n + b : b * n + a; if (!key.has(kk)) { key.add(kk); E.push([a, b]); } }));
  const ax = pca(Z, 3, seed + 1);
  let X = Z.map((v) => ax.map((a) => v.reduce((s, x, i) => s + x * a[i], 0)));
  const sc = Math.max(...X.map((p) => Math.hypot(...p))) || 1;
  X = X.map((p) => p.map((x) => x / sc + (r() - 0.5) * 0.05));
  const L = Math.cbrt(4 / n);                                    // ideal spacing for n points in a box of side 2
  for (let it = 0; it < iters; it++) {
    const t = 0.12 * (1 - it / iters) + 0.002, F = X.map(() => [0, 0, 0]);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = X[i].map((x, c) => x - X[j][c]), m = Math.hypot(...d) + 1e-6, f = (L * L) / m / m;
      for (let c = 0; c < 3; c++) { F[i][c] += d[c] * f; F[j][c] -= d[c] * f; }
    }
    for (const [a, b] of E) {
      const d = X[a].map((x, c) => x - X[b][c]), m = Math.hypot(...d) + 1e-6, f = m / (L * L) * 0.6;
      for (let c = 0; c < 3; c++) { F[a][c] -= d[c] * f; F[b][c] += d[c] * f; }
    }
    X.forEach((p, i) => { const m = Math.hypot(...F[i]) || 1, s = Math.min(m, t) / m; for (let c = 0; c < 3; c++) p[c] += F[i][c] * s; });
  }
  const mean = [0, 1, 2].map((c) => X.reduce((a, p) => a + p[c], 0) / n);
  X = X.map((p) => p.map((x, c) => x - mean[c]));
  const R = Math.max(...X.map((p) => Math.hypot(...p))) || 1;
  return X.map((p) => p.map((x) => x / R));
}
