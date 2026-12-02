
import { makeTranscript } from './data/mock.js';

const PUNCT = /^[\s，。？！、；：,.?!;:'"“”‘’…—\-()（）]+$/;

const hasZh = s => /[\u3400-\u9fff]/.test(s);
const hasEn = s => /[A-Za-z]/.test(s);

export const fmtTime = t => {
  if (!Number.isFinite(t)) return '';

  const r = Math.round(t * 10) / 10;
  const m = Math.floor(r / 60);
  const s = r - m * 60;

  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};

export function parseTime(str) {
  const s = String(str ?? '')
    .trim()
    .replace(',', '.');

  if (!s) return NaN;

  const parts = s.split(':').map(parseFloat);

  if (parts.some(p => !Number.isFinite(p))) {
    return NaN;
  }

  return parts.reduce((a, p) => a * 60 + p, 0);
}

const segmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('zh', {
        granularity: 'word'
      })
    : null;

function* segments(text) {
  if (segmenter) {
    for (const s of segmenter.segment(text)) {
      yield s.segment;
    }

    return;
  }

  for (const m of text.matchAll(
    /[\u3400-\u9fff]+|[A-Za-z']+/g
  )) {
    yield m[0];
  }
}

const wordSeconds = (w, zh) =>
  zh
    ? 0.08 + 0.17 * [...w].length
    : 0.12 + 0.065 * w.length;

export function tokenize(text) {
  const items = [];

  String(text || '')
    .split(/(~~|~|\[\s*\d+(?:\.\d+)?\s*\])/g)
    .forEach(part => {
      if (!part) return;

      if (part === '~') {
        items.push({
          kind: 'pause',
          dur: 0.8
        });
      } else if (part === '~~') {
        items.push({
          kind: 'pause',
          dur: 1.8
        });
      } else if (
        /^\[\s*\d+(?:\.\d+)?\s*\]$/.test(part)
      ) {
        items.push({
          kind: 'pause',
          dur: parseFloat(part.slice(1))
        });
      } else {
        for (const seg of segments(part)) {
          const w = seg.trim();

          if (!w || PUNCT.test(w)) continue;

          const zh = hasZh(w);

          if (!zh && !hasEn(w)) continue;

          items.push({
            kind: 'word',
            text: w,
            lang: zh ? 'zh' : 'en'
          });
        }
      }
    });

  return items;
}

export function quickStats(text) {
  const words = tokenize(text).filter(
    i => i.kind === 'word'
  );

  let zh = 0;
  let en = 0;
  let sw = 0;
  let prev = null;

  for (const w of words) {
    if (w.lang === 'zh') {
      zh++;
    } else {
      en++;
    }

    if (prev && prev !== w.lang) {
      sw++;
    }

    prev = w.lang;
  }

  return {
    zh,
    en,
    switches: sw,
    words: words.length
  };
}

export function estimateDuration(text) {
  const items = tokenize(text);

  const words = items.filter(
    i => i.kind === 'word'
  );

  const pauses = items
    .filter(i => i.kind === 'pause')
    .reduce((a, i) => a + i.dur, 0);

  return Math.max(
    0.6,
    words.reduce(
      (a, w) =>
        a + wordSeconds(w.text, w.lang === 'zh'),
      0
    ) +
      pauses +
      0.04 * words.length
  );
}

export function fillTimes(turns) {
  let prevEnd = 0;

  return turns.map((tr, i) => {
    const t0 = Number.isFinite(tr.t0)
      ? tr.t0
      : i
        ? prevEnd + 0.5
        : 0.4;

    const t1 =
      Number.isFinite(tr.t1) && tr.t1 > t0
        ? tr.t1
        : t0 + estimateDuration(tr.text);

    prevEnd = t1;

    return {
      ...tr,
      t0,
      t1
    };
  });
}

export function compileTurns(turns) {
  const tokens = [];

  fillTimes(turns).forEach((tr, idx) => {
    const items = tokenize(tr.text);

    const words = items.filter(
      i => i.kind === 'word'
    );

    if (!words.length) return;

    const gap = 0.04;

    const pauses = items
      .filter(i => i.kind === 'pause')
      .reduce((a, i) => a + i.dur, 0);

    const natural = words.reduce(
      (a, w) =>
        a + wordSeconds(w.text, w.lang === 'zh'),
      0
    );

    const k =
      Math.max(
        0.2,
        tr.t1 - tr.t0 - pauses - gap * words.length
      ) / natural;

    let t = tr.t0;

    for (const it of items) {
      if (it.kind === 'pause') {
        t += it.dur;
        continue;
      }

      const d =
        wordSeconds(it.text, it.lang === 'zh') * k;

      tokens.push({
        spk: tr.spk,
        turn: idx,
        t0: +t.toFixed(3),
        t1: +(t + d).toFixed(3),
        text: it.text
      });

      t += d + gap;
    }
  });

  return tokens;
}

export function joinWords(texts) {
  let out = '';

  texts.forEach((w, i) => {
    if (
      i &&
      !(hasZh(texts[i - 1]) && hasZh(w))
    ) {
      out += ' ';
    }

    out += w;
  });

  return out;
}

export function turnsFromTokens(tokens) {
  const by = new Map();

  for (const t of tokens) {
    if (!by.has(t.turn)) {
      by.set(t.turn, []);
    }

    by.get(t.turn).push(t);
  }

  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, ts]) => ({
      spk: ts[0].spk,
      t0: Math.min(...ts.map(t => t.t0)),
      t1: Math.max(...ts.map(t => t.t1)),
      text: joinWords(ts.map(t => t.text))
    }));
}

export function tokensFromUtterances(utts) {
  const tokens = [];

  let turn = -1;
  let last = -1;

  utts.forEach(([k, t0, t1, text], u) => {
    const sents = String(text)
      .split(/[。？！?!；;]+|\.(?=\s|$)/)
      .map(x =>
        tokenize(x).filter(i => i.kind === 'word')
      );

    const words = sents.flatMap((w, sent) =>
      w.map(x => ({
        ...x,
        sent
      }))
    );

    if (!words.length) return;

    if (k !== last) {
      turn++;
      last = k;
    }

    const w = words.map(x =>
      wordSeconds(x.text, x.lang === 'zh')
    );

    const sum = w.reduce((a, b) => a + b, 0);
    const span = Math.max(0.3, t1 - t0);

    let t = t0;

    words.forEach((x, i) => {
      const d = (w[i] / sum) * span;

      tokens.push({
        spk: k ? 'B' : 'A',
        turn,
        utt: u,
        sent: x.sent,
        t0: +t.toFixed(3),
        t1: +(t + d * 0.92).toFixed(3),
        text: x.text
      });

      t += d;
    });
  });

  return tokens;
}

export function demoConversation() {
  const tr = makeTranscript();

  return {
    id: 'demo',
    builtin: true,
    title: tr.meta.id,
    note: 'Mock Mandarin–English conversation for testing the visuals.',
    created: 0,
    updated: 0,
    consent: true,
    speakers: ['A', 'B'],
    tokens: tr.tokens,
    turns: turnsFromTokens(tr.tokens)
  };
}

function hasRecognizedTiming(turn) {
  return (
    Array.isArray(turn.recognizedWords) &&
    turn.recognizedWords.length > 0 &&
    turn.text === turn.recognizedText &&
    turn.t0 === turn.recognizedStart &&
    turn.t1 === turn.recognizedEnd
  );
}

function compileRecognizedWords(turn, index) {
  const tokens = [];

  for (const word of turn.recognizedWords) {
    if (
      !word.text ||
      !Number.isFinite(word.t0) ||
      !Number.isFinite(word.t1)
    ) {
      continue;
    }

    if (['ja', 'ko', 'es', 'ar'].includes(word.lang)) {
      tokens.push({
        text: word.text,
        lang: word.lang,
        spk: turn.spk,
        turn: index,
        t0: word.t0,
        t1: Math.max(word.t0 + 0.01, word.t1),
        confidence: word.confidence
      });
      continue;
    }

    const parts = tokenize(word.text).filter(
      item => item.kind === 'word'
    );

    if (!parts.length) continue;

    const start = Math.max(0, word.t0);
    const end = Math.max(start + 0.01, word.t1);

    const weights = parts.map(part =>
      wordSeconds(part.text, part.lang === 'zh')
    );

    const total = weights.reduce(
      (a, b) => a + b,
      0
    );

    let cursor = start;

    parts.forEach((part, i) => {
      const duration =
        ((end - start) * weights[i]) / total;

      tokens.push({
        text: part.text,
        lang: part.lang,
        spk: turn.spk,
        turn: index,
        t0: +cursor.toFixed(3),
        t1: +(cursor + duration).toFixed(3),
        confidence: word.confidence
      });

      cursor += duration;
    });
  }

  return tokens;
}

export function compileConversation(conv) {
  let tokens;

  if (conv.tokens && conv.builtin) {
    tokens = conv.tokens;
  } else {
    const turns = conv.turns || [];

    if (!turns.some(hasRecognizedTiming)) {
      tokens = compileTurns(turns);
    } else {
      const estimated = compileTurns(turns);

      const estimatedByTurn = new Map();

      for (const token of estimated) {
        if (!estimatedByTurn.has(token.turn)) {
          estimatedByTurn.set(token.turn, []);
        }

        estimatedByTurn.get(token.turn).push(token);
      }

      tokens = turns.flatMap((turn, index) => {
        if (hasRecognizedTiming(turn)) {
          return compileRecognizedWords(turn, index);
        }

        return estimatedByTurn.get(index) || [];
      });

      tokens.sort(
        (a, b) => a.t0 - b.t0 || a.t1 - b.t1
      );
    }
  }

  return {
    meta: {
      id: conv.title || 'Conversation',
      seed: conv.id,
      secondaryLanguage: conv.secondaryLanguage || 'zh',
      speakers: ['A', 'B']
    },
    tokens
  };
}

function speakerMapper() {
  const map = new Map();

  return name => {
    if (
      name == null ||
      String(name).trim() === ''
    ) {
      return null;
    }

    const k = String(name).trim();
    const up = k.toUpperCase();

    if (up === 'A' || up === 'B') {
      map.set(k, up);
      return up;
    }

    if (map.has(k)) {
      return map.get(k);
    }

    const used = new Set(map.values());

    const v =
      ['A', 'B'].find(x => !used.has(x)) || 'B';

    map.set(k, v);

    return v;
  };
}

const num = v =>
  v === '' || v == null
    ? NaN
    : typeof v === 'number'
      ? v
      : parseTime(v);

const SPK_PREFIX =
  /^\s*(A|B|S\d+|P\d+|Speaker[ _]?\d+|Spk[ _]?\d+|[12])\s*[:：]\s*/i;

function csvLine(line) {
  const out = [];

  let cur = '';
  let q = false;

  for (let i = 0; i < line.length; i++) {
    const c = line[i];

    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        q = false;
      } else {
        cur += c;
      }
    } else if (c === '"') {
      q = true;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }

  out.push(cur);

  return out;
}

export function parseTranscript(raw) {
  const text = String(raw || '')
    .replace(/^\uFEFF/, '')
    .trim();

  const notes = [];

  if (!text) {
    return {
      turns: [],
      notes,
      format: 'empty'
    };
  }

  const mapSpk = speakerMapper();

  let turns = null;
  let format = 'lines';

  if (/^[\[{]/.test(text)) {
    try {
      const data = JSON.parse(text);

      let arr = Array.isArray(data)
        ? data
        : data.transcript?.turns ||
          data.turns ||
          data.segments ||
          null;

      if (!arr && Array.isArray(data.tokens)) {
        arr = turnsFromTokens(
          data.tokens.map(t => ({
            ...t,
            turn: t.turn ?? 0
          }))
        );
      }

      if (arr) {
        turns = arr.map(it => ({
          spk: mapSpk(it.spk ?? it.speaker),
          t0: num(it.t0 ?? it.start),
          t1: num(it.t1 ?? it.end),
          text: String(it.text ?? '')
        }));

        format = 'json';
      }
    } catch (e) {
    }
  }

  if (!turns && /-->/.test(text)) {
    format = 'srt';

    turns = text
      .replace(/^WEBVTT.*\n/, '')
      .split(/\n\s*\n/)
      .map(block => {
        const lines = block
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean);

        const ti = lines.findIndex(
          l => l.includes('-->')
        );

        if (ti < 0) return null;

        const [a, b] = lines[ti]
          .split('-->')
          .map(s => s.trim().split(/\s+/)[0]);

        let body = lines.slice(ti + 1).join(' ');

        const m = body.match(SPK_PREFIX);

        if (m) {
          body = body.slice(m[0].length);
        }

        return {
          spk: m ? mapSpk(m[1]) : null,
          t0: parseTime(a),
          t1: parseTime(b),
          text: body
        };
      })
      .filter(Boolean);
  }

  if (
    !turns &&
    /^[^\n]*(,|\t)[^\n]*\n/.test(text) &&
    /(^|\n)\s*"?(speaker|spk|start|t0|text)/i.test(
      text.split('\n')[0]
    )
  ) {
    format = 'csv';

    const rows = text
      .split('\n')
      .filter(l => l.trim());

    const head = csvLine(rows[0]).map(
      h => h.trim().toLowerCase()
    );

    const idx = names =>
      head.findIndex(h => names.includes(h));

    const ci = {
      spk: idx(['speaker', 'spk', 'speaker_id']),
      t0: idx(['start', 't0', 'begin']),
      t1: idx(['end', 't1', 'stop']),
      text: idx(['text', 'transcript', 'utterance'])
    };

    turns = rows.slice(1).map(r => {
      const c = csvLine(r);

      return {
        spk: mapSpk(c[ci.spk]),
        t0: num(c[ci.t0]),
        t1: num(c[ci.t1]),
        text: String(c[ci.text] ?? '')
      };
    });
  }

  if (!turns) {
    format = 'lines';

    turns = text
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .map(line => {
        let rest = line;
        let t0 = NaN;

        const tm = rest.match(
          /^(?:[[(]\s*(\d+(?::\d+){0,2}(?:[.,]\d+)?)\s*[\])]|(\d{1,2}:\d{2}(?:[.,]\d+)?)(?=\s))\s*/
        );

        if (tm) {
          t0 = parseTime(tm[1] || tm[2]);
          rest = rest.slice(tm[0].length);
        }

        const sm = rest.match(SPK_PREFIX);

        if (sm) {
          rest = rest.slice(sm[0].length);
        }

        return {
          spk: sm ? mapSpk(sm[1]) : null,
          t0,
          t1: NaN,
          text: rest
        };
      });
  }

  turns = turns.filter(
    t => t.text.trim() || Number.isFinite(t.t0)
  );

  if (turns.some(t => !t.spk)) {
    notes.push(
      'Some lines had no speaker label, so A and B were assigned in turn. Check them in the transcript editor.'
    );

    turns.forEach((t, i) => {
      if (!t.spk) {
        t.spk =
          i && turns[i - 1].spk === 'A'
            ? 'B'
            : 'A';
      }
    });
  }

  const names = new Set(
    turns.map(t => t.spk)
  );

  if (names.size < 2 && turns.length) {
    notes.push(
      'Only one speaker was found. Add the second speaker in the transcript editor.'
    );
  }

  if (turns.some(t => !Number.isFinite(t.t0))) {
    notes.push(
      'Some turns had no start time. Times were estimated from text length; set real ones in Review.'
    );
  }

  return {
    turns: fillTimes(turns),
    notes,
    format
  };
}
