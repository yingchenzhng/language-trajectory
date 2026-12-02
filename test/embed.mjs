import assert from 'node:assert/strict';
import { tokensFromUtterances } from '../public/js/transcript.js';
import { analyze } from '../public/js/analyze.js';
import { computeFeatures, FEATURES } from '../public/js/embed-features.js';
// A: a Chinese sentence, then an English one (inter-sentential). B: an intra-sentential switch and a tag switch.
const utts = [
  [0, 0, 4, '我们今天一起去公园玩得很开心。'],
  [1, 4.5, 8, '好啊我也觉得天气非常好。'],
  [0, 9, 12, 'Let us go there again next week。'],
  [1, 12.5, 16, '我今天 really 很开心，我们明天再去吧 you know。'],
];
const an = analyze({ meta: { id: 't', speakers: ['A', 'B'] }, tokens: tokensFromUtterances(utts) }, { seriesHalfWindow: 45, seriesStep: 10 });
const f = computeFeatures(an, utts);
for (const k of FEATURES) assert.ok(Number.isFinite(f[k.key]), k.key + ' is finite');
assert.ok(f.tag > 0, 'tag switch found');
assert.ok(f.sentEN > 0 && f.sentCN > 0, 'monolingual sentences counted');
assert.ok(f.inter > 0, 'inter-sentential switch found (A: Chinese then English)');
assert.ok(f.intra > 0, 'intra-sentential switch found (B: 我今天 really 很开心)');
console.log('ok', JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, +v.toFixed(2)]))));
