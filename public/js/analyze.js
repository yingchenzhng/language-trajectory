// Analysis: transcript (tokens with timestamps) -> language-switching metrics.
// Deterministic: no AI involved, so the same conversation always yields the same numbers.
// Runs in the browser and in Node (see test/check.mjs).

import { LEXICON } from './data/lexicon.js';

export const DEFAULT_CONFIG = {
  // Words that are tagged but excluded from language ratios and switch counting.
  fillers: ['嗯', '呃', '啊', '额', 'um', 'uh', 'hmm', 'er'],
  // Words ignored for repetition detection.
  stopZh: ['的', '了', '是', '我', '你', '他', '她', '们', '我们', '你们', '对', '好', '也', '就', '这', '那', '这个', '那个', '有', '在', '都', '还', '不', '和', '一个', '什么', '可以', '没事'],
  stopEn: ['the', 'and', 'but', 'that', 'this', 'with', 'from', 'just', 'yeah', 'okay', 'right', 'have', 'does', 'will', 'than', 'what', 'when', 'your', 'about', 'because', 'something'],
  // Translation equivalents, for cross-language repetition (edit freely for your own data).
  pairs: [
    ['研究', 'research'], ['问题', 'question'], ['数据', 'data'], ['停顿', 'pause'],
    ['沉默', 'silence'], ['参与者', 'participants'], ['同意', 'consent'], ['轨迹', 'trajectory'],
    ['周五', 'friday'], ['下周五', 'friday'], ['例子', 'example'], ['自然', 'natural'],
    ['移动', 'moving'], ['移动', 'movement'], ['混合', 'mixing'], ['动机', 'motivation'],
    ['切换', 'switch'], ['累', 'tired'], ['校对', 'review'], ['跟随', 'follow'],
    ...LEXICON,
  ],
  pauseMin: 0.35,      // seconds: a gap inside a turn at least this long counts as a pause
  repeatWindowOther: 25, // seconds to look back for repeating the other speaker
  repeatWindowSelf: 12,  // seconds to look back for repeating yourself (different turn)
  smoothing: 0.16,     // EMA weight for the "language position" of each speaker
  seriesStep: 2,       // seconds between samples in series
  seriesHalfWindow: 6, // seconds on each side for the sliding language ratio
};

export function tagLanguage(text) {
  if (/[一-鿿]/.test(text)) return 'zh';
  if (/[A-Za-z]/.test(text)) return 'en';
  return 'other';
}

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function analyze(transcript, userCfg = {}) {
  const C = { ...DEFAULT_CONFIG, ...userCfg };
  const secondary = transcript.meta.secondaryLanguage || 'zh';

  if (secondary !== 'zh') {
    C.pairs = [];
  }
  const fillers = new Set(C.fillers);
  const stop = new Set([...C.stopZh, ...C.stopEn]);
  const pairKey = new Set();
  for (const [z, e] of C.pairs) pairKey.add(z + '|' + e);
  const isPair = (a, b) => pairKey.has(a + '|' + b) || pairKey.has(b + '|' + a);

  const speakers = transcript.meta.speakers;

  // 1) tag language per token, drop numbers/symbols, order by time
  const tokens = transcript.tokens
    .map((t) => ({ ...t, lang: ['en', secondary].includes(t.lang)
      ? t.lang
      : tagLanguage(t.text) }))
    .filter((t) => t.lang !== 'other')
    .sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
  tokens.forEach((t, i) => {
    t.i = i;
    t.key = t.text.toLowerCase();
    t.filler = fillers.has(t.key);
  });

  // 2) turns
  const byTurn = new Map();
  for (const t of tokens) {
    if (!byTurn.has(t.turn)) byTurn.set(t.turn, []);
    byTurn.get(t.turn).push(t.i);
  }
  const turns = [...byTurn.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, idx]) => {
      const toks = idx.map((i) => tokens[i]);
      const content = toks.filter((t) => !t.filler);
      const zh = content.filter((t) => t.lang === secondary).length;
      return {
        id,
        spk: toks[0].spk,
        idx,
        t0: Math.min(...toks.map((t) => t.t0)),
        t1: Math.max(...toks.map((t) => t.t1)),
        zhRatio: content.length ? zh / content.length : 0.5,
        firstLang: content.length ? content[0].lang : null,
        lastLang: content.length ? content[content.length - 1].lang : null,
        firstIdx: content.length ? content[0].i : toks[0].i,
        lastIdx: content.length ? content[content.length - 1].i : toks[toks.length - 1].i,
        intraSwitches: 0,
        latency: 0,
        overlap: false,
      };
    });
  turns.forEach((tr, k) => {
    if (k === 0) return;
    tr.latency = +(tr.t0 - turns[k - 1].t1).toFixed(3);
    tr.overlap = tr.latency < 0;
  });

  const events = [];

  // 3) switches (inside a turn, and across a speaker's own consecutive turns)
  const lastTurnOf = new Map();
  for (const tr of turns) {
    const content = tr.idx.map((i) => tokens[i]).filter((t) => !t.filler);
    for (let k = 1; k < content.length; k++) {
      if (content[k].lang !== content[k - 1].lang) {
        tr.intraSwitches++;
        events.push({ type: 'switch', kind: 'intra', spk: tr.spk, t: content[k].t0, tokenIdx: content[k].i, from: content[k - 1].lang, to: content[k].lang, turn: tr.id });
      }
    }
    const prevOwn = lastTurnOf.get(tr.spk);
    if (prevOwn && prevOwn.lastLang && tr.firstLang && prevOwn.lastLang !== tr.firstLang) {
      events.push({ type: 'switch', kind: 'inter', spk: tr.spk, t: tr.t0, tokenIdx: tr.firstIdx, from: prevOwn.lastLang, to: tr.firstLang, turn: tr.id });
    }
    lastTurnOf.set(tr.spk, tr);
  }

  // 4) pauses inside turns
  for (const tr of turns) {
    for (let k = 1; k < tr.idx.length; k++) {
      const a = tokens[tr.idx[k - 1]], b = tokens[tr.idx[k]];
      const gap = b.t0 - a.t1;
      if (gap >= C.pauseMin) {
        events.push({ type: 'pause', spk: tr.spk, t: a.t1, dur: +gap.toFixed(3), tokenIdx: b.i, prevIdx: a.i, turn: tr.id });
      }
    }
  }

  // 5) repetitions (same-language or cross-language), preferring "repeating the other speaker"
  const candidates = tokens.filter(
    (t) => !t.filler && !stop.has(t.key) && (t.lang === secondary ? [...t.text].length >= 2 : t.text.length >= 4)
  );
  const candSet = new Set(candidates.map((t) => t.i));
  for (const t of candidates) {
    let hit = null;
    for (let j = t.i - 1; j >= 0 && !hit; j--) {
      const o = tokens[j];
      const dt = t.t0 - o.t0;
      if (dt > C.repeatWindowOther) break;
      if (!candSet.has(j) || o.turn === t.turn) continue;
      const other = o.spk !== t.spk;
      if (!other && dt > C.repeatWindowSelf) continue;
      const same = o.key === t.key;
      const cross = !same && o.lang !== t.lang && isPair(o.key, t.key);
      if (same || cross) hit = { o, other, cross };
    }
    if (hit) {
      events.push({
        type: 'repeat', spk: t.spk, t: t.t0, tokenIdx: t.i, ofIdx: hit.o.i, ofSpk: hit.o.spk,
        self: !hit.other, crossLang: hit.cross,
      });
    }
  }

  // 6) follow: the other speaker used a language different from mine last time, and I adopt it
  let followOpp = 0, followHit = 0;
  for (let k = 1; k < turns.length; k++) {
    const tr = turns[k], lead = turns[k - 1];
    if (tr.spk === lead.spk || !lead.lastLang || !tr.firstLang) continue;
    let mine = null;
    for (let m = k - 2; m >= 0; m--) if (turns[m].spk === tr.spk) { mine = turns[m]; break; }
    if (!mine || !mine.lastLang) continue;
    if (lead.lastLang !== mine.lastLang) {
      followOpp++;
      if (tr.firstLang === lead.lastLang) {
        followHit++;
        events.push({ type: 'follow', spk: tr.spk, t: tr.t0, tokenIdx: tr.firstIdx, leaderIdx: lead.lastIdx, lang: lead.lastLang, turn: tr.id });
      }
    }
  }
  events.sort((a, b) => a.t - b.t);

  // 7) per-token "language position" (smoothed, -1 English .. +1 Chinese) and relative speaking rate
  const ema = {};
  for (const t of tokens) {
    const v = t.lang === secondary ? 1 : -1;
    if (ema[t.spk] === undefined) ema[t.spk] = v * 0.5;
    if (!t.filler) ema[t.spk] = ema[t.spk] + C.smoothing * (v - ema[t.spk]);
    t.lp = +ema[t.spk].toFixed(4);
  }
  const rateRaw = tokens.map((t) => {
    let n = 0;
    for (const o of tokens) if (o.spk === t.spk && Math.abs(o.t0 - t.t0) <= 2.5) n++;
    return n / 5;
  });
  const meanRate = rateRaw.reduce((a, b) => a + b, 0) / (rateRaw.length || 1) || 1;
  tokens.forEach((t, i) => { t.rate = +(rateRaw[i] / meanRate).toFixed(3); });

  // 8) time series: sliding Chinese share per speaker and the gap between them
  const duration = +(Math.max(...tokens.map((t) => t.t1)) + 0.6).toFixed(2);
  const series = [];
  const carry = {};
  for (let t = 0; t <= duration; t += C.seriesStep) {
    const row = { t };
    for (const s of speakers) {
      const w = tokens.filter((x) => x.spk === s && !x.filler && Math.abs(x.t0 - t) <= C.seriesHalfWindow);
      if (w.length) carry[s] = w.filter((x) => x.lang === secondary).length / w.length;
      row['zh' + s] = carry[s] ?? null;
    }
    row.gap = row.zhA != null && row.zhB != null ? +Math.abs(row.zhA - row.zhB).toFixed(3) : null;
    series.push(row);
  }

  // 9) headline stats
  const share = {};
  for (const s of speakers) {
    const w = tokens.filter((x) => x.spk === s && !x.filler);
    share[s] = w.length ? w.filter((x) => x.lang === secondary).length / w.length : 0;
  }
  const switches = events.filter((e) => e.type === 'switch');
  const repeats = events.filter((e) => e.type === 'repeat');
  const stats = {
    turns: turns.length,
    tokens: tokens.length,
    switchesIntra: switches.filter((e) => e.kind === 'intra').length,
    switchesInter: switches.filter((e) => e.kind === 'inter').length,
    pauses: events.filter((e) => e.type === 'pause').length,
    repeats: repeats.length,
    repeatsCross: repeats.filter((e) => e.crossLang).length,
    followRate: followOpp ? followHit / followOpp : null,
    followHit, followOpp,
    medianLatency: +median(turns.slice(1).map((t) => t.latency)).toFixed(2),
    overlaps: turns.filter((t) => t.overlap).length,
    zhShare: share,
  };

  return {
    meta: { ...transcript.meta, duration, speakers },
    tokens, turns, events, series, stats,
  };
}
