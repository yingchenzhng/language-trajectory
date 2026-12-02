import { listConversations } from './store.js';
import { tokensFromUtterances } from './transcript.js';
import { analyze } from './analyze.js';
import { computeFeatures } from './embed-features.js';

const LOG = new Set([
  'turnLen', 'filler', 'silence',
  'repeat', 'repeatX', 'tpm', 'minLen'
]);

const SPEAKER_FEATURES = new Set([
  'zhMean', 'zhLow', 'zhHigh', 'swAsym',
  'follow', 'repeatX', 'accom', 'gap', 'overlap'
]);

const mean = a => a.reduce((s, v) => s + v, 0) / a.length;

const transform = (key, value) =>
  LOG.has(key) ? Math.log1p(Math.max(0, value)) : value;

export async function extendEmbedding(data) {
  const corpus = data.convs;
  const features = data.features;
  const saved = await listConversations();

  const scales = features.map(f => {
    const values = corpus.map(c => transform(f.key, c.raw[f.key]));
    const m = mean(values);
    const sd = Math.sqrt(mean(values.map(v => (v - m) ** 2)));
    return { mean: m, sd: sd || 1 };
  });

  const additions = [];

  for (const conv of saved) {
    if (conv.builtin || !conv.consent) continue;
    if (corpus.some(c => c.id === conv.id)) continue;

    try {
      const utts = (conv.turns || [])
        .filter(t =>
          t.text?.trim() &&
          Number.isFinite(t.t0) &&
          Number.isFinite(t.t1) &&
          t.t1 > t.t0
        )
        .map(t => [
          t.spk === 'B' ? 1 : 0,
          t.t0,
          t.t1,
          t.text
        ]);

      if (!utts.length) continue;

      const tokens = tokensFromUtterances(utts);
      if (tokens.length < 6) continue;

      const singleSpeaker =
        new Set(tokens.map(t => t.spk)).size < 2;

      const an = analyze({
        meta: {
          id: conv.id,
          speakers: ['A', 'B']
        },
        tokens
      }, {
        seriesHalfWindow: 45,
        seriesStep: 10
      });

      const raw = computeFeatures(an, utts);

      const valid = features.map(f =>
        Number.isFinite(raw[f.key]) &&
        !(singleSpeaker && SPEAKER_FEATURES.has(f.key))
      );

      const z = features.map((f, i) => {
        if (!valid[i]) return 0;

        const v = transform(f.key, raw[f.key]);
        return Math.max(-3, Math.min(3,
          (v - scales[i].mean) / scales[i].sd
        ));
      });

      const count = valid.filter(Boolean).length;
      if (!count) continue;

      const nn = corpus.map((c, i) => {
        const d = z.reduce((sum, v, k) =>
          sum + (valid[k] ? (v - c.z[k]) ** 2 : 0), 0);

        return [i, Math.sqrt(d * features.length / count)];
      })
      .sort((a, b) => a[1] - b[1])
      .slice(0, 5);

      const weights = nn.map(([, d]) => 1 / (d + 0.01) ** 2);
      const total = weights.reduce((a, b) => a + b, 0);

      const pos = [0, 1, 2].map(axis =>
        nn.reduce((sum, [i], k) =>
          sum + corpus[i].pos[axis] * weights[k], 0
        ) / total
      );

      additions.push({
        id: conv.id,
        title: conv.title || 'Live conversation',
        topic: 'Live recording',
        speakers: singleSpeaker ? [{}] : [{}, {}],
        duration: an.meta.duration,
        words: tokens.filter(t => !t.filler).length,
        raw,
        z,
        pos,
        cluster: -1,
        nn,
        live: true,
        singleSpeaker,
        valid,
        created: conv.created || 0
      });

    } catch (error) {
      console.warn('Could not embed conversation:', conv.id, error);
    }
  }

  return {
    ...data,
    convs: [...corpus.map(c => ({ ...c })), ...additions]
  };
}
