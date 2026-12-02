
import { analyze } from './analyze.js';
import { build } from './build.js';
import { compileConversation, fmtTime } from './transcript.js';
import { settings } from './store.js';

export const DEFAULT_MAPPING = {
  smoothing: 0.16,
  windowSec: 6,
  pauseMin: 0.35,
  depth: 1.5,
  weaveEvery: 1.1,
  strands: 3,
  layers: {
    weave: true,
    strand: true,
    loop: true,
    plate: true,
    pause: true,
    switch: true,
    repeat: true,
    follow: true
  }
};

let memMapping = null;

export function loadMapping() {
  const saved =
    memMapping || settings.get('mapping', {}) || {};

  return {
    ...DEFAULT_MAPPING,
    ...saved,
    layers: {
      ...DEFAULT_MAPPING.layers,
      ...(saved.layers || {})
    }
  };
}

export const saveMapping = (m) => {
  memMapping = m;
  settings.set('mapping', m);
};

export function runPipeline(
  conv,
  mapping = loadMapping()
) {
  const transcript = compileConversation(conv);

  const speakers = new Set(
    transcript.tokens.map(t => t.spk)
  );

  if (conv.live) {
    if (transcript.tokens.length === 0) {
      throw new Error('Waiting for speech...');
    }
  } else {
    if (
      transcript.tokens.length < 6 ||
      !speakers.has('A') ||
      !speakers.has('B')
    ) {
      throw new Error(
        'Not enough words yet. Add at least a few words for both speakers in the transcript editor (Collect).'
      );
    }
  }

  const analysis = analyze(transcript, {
    smoothing: mapping.smoothing,
    pauseMin: mapping.pauseMin,
    seriesHalfWindow: mapping.windowSec
  });

  const model = build(analysis, {
    depth: mapping.depth,
    weaveEvery: mapping.weaveEvery,
    strands: mapping.strands,
    layers: mapping.layers
  });

  return { analysis, model };
}

export function featuresJSON(conv, analysis, mapping) {
  return {
    format: 'language-trajectory/features',
    version: 1,

    conversation: {
      id: conv.id,
      title: conv.title,
      note: conv.note || '',
      consent: !!conv.consent,
      created: conv.created || null
    },

    transcript: {
      turns: (conv.turns || []).map(t => ({
        spk: t.spk,
        t0: t.t0,
        t1: t.t1,
        text: t.text
      }))
    },

    mapping,

    stats: analysis.stats,

    turns: analysis.turns.map(t => ({
      id: t.id,
      spk: t.spk,
      t0: t.t0,
      t1: t.t1,
      zhRatio: +t.zhRatio.toFixed(3),
      intraSwitches: t.intraSwitches,
      latency: t.latency,
      overlap: t.overlap
    })),

    tokens: analysis.tokens.map(t => ({
      spk: t.spk,
      turn: t.turn,
      t0: t.t0,
      t1: t.t1,
      text: t.text,
      lang: t.lang,
      filler: t.filler,
      lp: t.lp,
      rate: t.rate
    })),

    events: analysis.events,

    series: analysis.series
  };
}

export const summary = (analysis) => {
  const s = analysis.stats;

  return `${fmtTime(analysis.meta.duration).replace(/\.\d$/, '')} · ${s.turns} turns · ${s.switchesIntra + s.switchesInter} switches`;
};
