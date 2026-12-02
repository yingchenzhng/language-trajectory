// Sanity check for the data layer. Run:  npm run check
import { makeTranscript } from '../public/js/data/mock.js';
import { analyze } from '../public/js/analyze.js';
import { build } from '../public/js/build.js';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { failed++; console.error('FAIL:', msg); } else console.log('ok  ', msg); };

const tr = makeTranscript();
const a = analyze(tr);
const m = build(a);

console.log('\n--- stats ---');
console.log(JSON.stringify(a.stats, null, 2));
console.log('duration', a.meta.duration, 's | tokens', a.tokens.length, '| micro dots', m.micro.length, '| polylines', m.lines.length);
const byKind = {};
m.lines.forEach((l) => (byKind[l.kind] = (byKind[l.kind] || 0) + 1));
console.log('lines by kind', byKind, '\n');

ok(a.tokens.length > 350, 'enough tokens (' + a.tokens.length + ')');
ok(a.meta.duration > 230 && a.meta.duration < 360, 'duration is about 4-5 minutes (' + a.meta.duration + ')');
ok(a.tokens.every((t) => t.lang === 'zh' || t.lang === 'en'), 'every token tagged zh/en');
ok(a.tokens.every((t) => t.t1 > t.t0), 'every token has positive duration');
ok(a.tokens.every((t, i) => i === 0 || t.t0 >= a.tokens[i - 1].t0), 'tokens sorted by time');
ok(a.turns.length === 44, 'turn count (' + a.turns.length + ')');
ok(a.stats.switchesIntra > 10, 'intra-turn switches found (' + a.stats.switchesIntra + ')');
ok(a.stats.repeats > 3, 'repeats found (' + a.stats.repeats + ')');
ok(a.stats.repeatsCross >= 1, 'cross-language repeats found (' + a.stats.repeatsCross + ')');
ok(a.stats.followOpp > 5, 'follow opportunities (' + a.stats.followOpp + ')');
ok(a.stats.overlaps >= 1, 'overlap detected (' + a.stats.overlaps + ')');
ok(a.series.length > 50 && a.series.every((r) => r.gap === null || (r.gap >= 0 && r.gap <= 1)), 'series valid');

const finite = (p) => p.every((v) => Number.isFinite(v));
ok(m.tokens.every((t) => finite(t.pos)), 'token positions finite');
ok(m.micro.every((t) => finite(t.pos) && Number.isFinite(t.t)), 'micro dots finite');
ok(m.lines.every((l) => l.pts.length >= 2 && l.pts.every(finite)), 'line points finite, >= 2 per line');
ok(m.lines.every((l) => Array.isArray(l.t) ? l.t.length === l.pts.length && l.t.every(Number.isFinite) : Number.isFinite(l.t)), 'line times valid');
ok(m.lines.every((l) => !Array.isArray(l.t) || l.t.every((v, i) => i === 0 || v >= l.t[i - 1] - 1e-9)), 'per-vertex times non-decreasing');

// Print the first few turns so you can eyeball the language tagging
console.log('\n--- first turns ---');
a.turns.slice(0, 6).forEach((t) => {
  console.log(t.spk, t.t0.toFixed(1) + 's', 'zh=' + t.zhRatio.toFixed(2), a.tokens.filter((x) => x.turn === t.id).map((x) => (x.lang === 'en' ? x.text : x.text)).join(' | '));
});

if (failed) { console.error('\n' + failed + ' check(s) failed'); process.exit(1); }
console.log('\nAll checks passed.');
