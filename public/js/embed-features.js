// Describe one conversation as a long vector of measured features (language use, code-switching types,
// interaction, rhythm). Used to place every conversation in the embedding map.
//
// Definitions (words come from the transcript; fillers like "um" / "嗯" are ignored for language measures):
//   sentence            a stretch of one speaker's words between . ? ! 。？！ ; or the end of an utterance
//   tag switch          a run of at most 2 words in the other language at the edge of a sentence (e.g. "…, you know")
//   intra-sentential    any other language change inside a sentence
//   inter-sentential    the language changes between one sentence and the same speaker's next sentence
//   insertion           an embedded run of at most 2 words; longer runs are alternation
export const GROUPS = { use: 'Language use', switch: 'Code-switching', talk: 'Interaction', rhythm: 'Rhythm' };
const pc = (v) => Math.round(v * 100) + '%';
const f1 = (v) => v.toFixed(1);
export const FEATURES = [
  { key: 'zhMean',  group: 'use',    label: 'Chinese share',                         fmt: pc },
  { key: 'zhLow',   group: 'use',    label: 'Chinese share of the lower speaker',          fmt: pc },
  { key: 'zhHigh',  group: 'use',    label: 'Chinese share of the higher speaker',         fmt: pc },
  { key: 'sentCN',  group: 'use',    label: 'Sentences fully Chinese',               fmt: pc },
  { key: 'sentEN',  group: 'use',    label: 'Sentences fully English',               fmt: pc },
  { key: 'intra',   group: 'switch', label: 'Intra-sentential switches / 100 words', fmt: f1 },
  { key: 'tag',     group: 'switch', label: 'Tag switches / 100 sentences',          fmt: f1 },
  { key: 'inter',   group: 'switch', label: 'Inter-sentential switches / 100 sentences', fmt: f1 },
  { key: 'insert',  group: 'switch', label: 'Short insertions (≤ 2 words)',          fmt: pc },
  { key: 'minLen',  group: 'switch', label: 'Embedded run length (words)',           fmt: f1 },
  { key: 'matrixZh', group: 'switch', label: 'Mixed sentences with Chinese frame',   fmt: pc },
  { key: 'dirZhEn', group: 'switch', label: 'Switches from Chinese to English',      fmt: pc },
  { key: 'runZh',   group: 'switch', label: 'Mean Chinese run (words)',              fmt: f1 },
  { key: 'runEn',   group: 'switch', label: 'Mean English run (words)',              fmt: f1 },
  { key: 'swAsym',  group: 'switch', label: 'Switching difference between speakers', fmt: pc },
  { key: 'burst',   group: 'switch', label: 'Burstiness of switching',               fmt: (v) => v.toFixed(2) },
  { key: 'follow',  group: 'talk',   label: 'Follow rate',                           fmt: pc },
  { key: 'repeat',  group: 'talk',   label: 'Repetitions / 100 words',               fmt: f1 },
  { key: 'repeatX', group: 'talk',   label: 'Cross-language repetitions / 100 words', fmt: (v) => v.toFixed(2) },
  { key: 'accom',   group: 'talk',   label: 'Accommodation (speakers move together)', fmt: (v) => v.toFixed(2) },
  { key: 'gap',     group: 'talk',   label: 'Language distance between speakers',    fmt: pc },
  { key: 'drift',   group: 'talk',   label: 'Drift between first and second half',   fmt: pc },
  { key: 'rate',    group: 'rhythm', label: 'Speaking rate (words / s)',             fmt: (v) => v.toFixed(2) },
  { key: 'overlap', group: 'rhythm', label: 'Overlapping speech',                    fmt: pc },
  { key: 'tpm',     group: 'rhythm', label: 'Turns / minute',                        fmt: f1 },
  { key: 'turnLen', group: 'rhythm', label: 'Words per turn',                        fmt: f1 },
  { key: 'silence', group: 'rhythm', label: 'Silence share',                         fmt: pc },
  { key: 'filler',  group: 'rhythm', label: 'Fillers / 100 words',                   fmt: f1 },
];

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
function pearson(x, y) {
  if (x.length < 3) return 0;
  const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx > 1e-12 && syy > 1e-12 ? sxy / Math.sqrt(sxx * syy) : 0;
}

// analysis: result of analyze() on tokens that carry .utt and .sent;  utts: [[speaker, t0, t1, text], ...]
export function computeFeatures(an, utts) {
  const [A, B] = an.meta.speakers;
  const all = an.tokens, words = all.filter((t) => !t.filler);
  const nW = Math.max(words.length, 1);

  // sentences
  const bySent = new Map();
  for (const t of words) {
    const k = t.utt + '.' + t.sent;
    if (!bySent.has(k)) bySent.set(k, { spk: t.spk, t0: t.t0, w: [] });
    bySent.get(k).w.push(t);
  }
  const sents = [...bySent.values()].sort((a, b) => a.t0 - b.t0);
  let nMono = { zh: 0, en: 0 }, tag = 0, intra = 0, mixed = 0, matrixZh = 0, zhEn = 0, enZh = 0;
  const minRuns = [], runsZh = [], runsEn = [], swTimes = [], swBy = { [A]: 0, [B]: 0 };
  for (const s of sents) {
    const runs = [];
    for (const t of s.w) { const r = runs[runs.length - 1]; if (r && r.lang === t.lang) { r.n++; } else runs.push({ lang: t.lang, n: 1, t: t.t0 }); }
    runs.forEach((r) => (r.lang === 'zh' ? runsZh : runsEn).push(r.n));
    if (runs.length === 1) { nMono[runs[0].lang]++; continue; }
    mixed++;
    const nz = s.w.filter((t) => t.lang === 'zh').length;
    matrixZh += nz * 2 > s.w.length ? 1 : nz * 2 === s.w.length ? 0.5 : 0;
    let tagB = 0;
    const first = runs[0], lastR = runs[runs.length - 1];
    if (first.n <= 2 && s.w.length - first.n >= 3) { tag++; tagB++; }
    if (lastR.n <= 2 && s.w.length - lastR.n >= 3) { tag++; tagB++; }
    for (let i = 1; i < runs.length; i++) {
      swTimes.push(runs[i].t); swBy[s.spk]++;
      if (runs[i - 1].lang === 'zh') zhEn++; else enZh++;
    }
    intra += Math.max(0, runs.length - 1 - tagB);
    const ne = s.w.length - nz, minLang = nz < ne ? 'zh' : ne < nz ? 'en' : runs[1].lang;
    minRuns.push(...runs.filter((r) => r.lang === minLang).map((r) => r.n));
  }
  const nS = Math.max(sents.length, 1);

  // inter-sentential: same speaker's consecutive sentences
  let inter = 0, pairs = 0;
  for (const spk of [A, B]) {
    const mine = sents.filter((s) => s.spk === spk);
    for (let i = 1; i < mine.length; i++) { pairs++; if (mine[i - 1].w[mine[i - 1].w.length - 1].lang !== mine[i].w[0].lang) inter++; }
  }

  // speakers
  const share = (spk) => { const w = words.filter((t) => t.spk === spk); return w.length ? w.filter((t) => t.lang === 'zh').length / w.length : 0; };
  const zA = share(A), zB = share(B);
  const nA = Math.max(words.filter((t) => t.spk === A).length, 1), nB = Math.max(words.filter((t) => t.spk === B).length, 1);
  const rA = (swBy[A] / nA) * 100, rB = (swBy[B] / nB) * 100;

  // switching rhythm
  swTimes.sort((a, b) => a - b);
  const gaps = swTimes.slice(1).map((t, i) => t - swTimes[i]);
  const burst = gaps.length > 3 && mean(gaps) > 0 ? Math.min(5, sd(gaps) / mean(gaps)) : 1;

  // interaction
  const rows = an.series.filter((r) => r.zhA != null && r.zhB != null);
  const accom = pearson(rows.map((r) => r.zhA), rows.map((r) => r.zhB));
  const gap = mean(rows.map((r) => r.gap));
  const mid = (Math.min(...words.map((t) => t.t0)) + Math.max(...words.map((t) => t.t1))) / 2;
  const half = (f) => { const w = words.filter(f); return w.length ? w.filter((t) => t.lang === 'zh').length / w.length : 0; };
  const drift = Math.abs(half((t) => t.t0 < mid) - half((t) => t.t0 >= mid));
  const reps = an.events.filter((e) => e.type === 'repeat');

  // rhythm
  const speech = utts.reduce((a, u) => a + (u[2] - u[1]), 0);
  const t0 = Math.min(...utts.map((u) => u[1])), t1 = Math.max(...utts.map((u) => u[2])), span = Math.max(t1 - t0, 1);
  const ev = [];
  utts.forEach((u) => { ev.push([u[1], 1], [u[2], -1]); });
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0, last = t0, covered = 0;
  for (const [t, d] of ev) { if (active > 0) covered += t - last; active += d; last = t; }
  const ordered = [...utts].sort((a, b) => a[1] - b[1]);
  let over = 0;
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length && ordered[j][1] < ordered[i][2] - 0.3; j++) { if (ordered[j][0] !== ordered[i][0]) { over++; break; } }
  }
  const cap = (v) => (Number.isFinite(v) ? v : 0);
  return {
    zhMean: (zA + zB) / 2, zhLow: Math.min(zA, zB), zhHigh: Math.max(zA, zB),
    sentCN: nMono.zh / nS, sentEN: nMono.en / nS,
    intra: (intra / nW) * 100, tag: (tag / nS) * 100, inter: pairs ? (inter / pairs) * 100 : 0,
    insert: minRuns.length ? minRuns.filter((n) => n <= 2).length / minRuns.length : 0,
    minLen: minRuns.length ? mean(minRuns) : 0,
    matrixZh: mixed ? matrixZh / mixed : 0.5,
    dirZhEn: zhEn + enZh ? zhEn / (zhEn + enZh) : 0.5,
    runZh: mean(runsZh), runEn: mean(runsEn),
    swAsym: rA + rB > 0 ? Math.abs(rA - rB) / (rA + rB) : 0, burst,
    follow: an.stats.followRate ?? 0.5,
    repeat: (reps.length / nW) * 100, repeatX: (reps.filter((e) => e.crossLang).length / nW) * 100,
    accom: cap(accom), gap: cap(gap), drift,
    rate: all.length / Math.max(speech, 1), overlap: over / Math.max(utts.length, 1),
    tpm: an.turns.length / (span / 60), turnLen: all.length / Math.max(an.turns.length, 1),
    silence: Math.max(0, 1 - covered / span), filler: ((all.length - words.length) / Math.max(all.length, 1)) * 100,
  };
}
