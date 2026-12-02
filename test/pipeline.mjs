import { parseTranscript, compileTurns, demoConversation, tokenize } from '../public/js/transcript.js';
import { runPipeline, DEFAULT_MAPPING, featuresJSON } from '../public/js/pipeline.js';
import assert from 'node:assert/strict';

const txt = `[0:00] A: 你好，今天 how are you?
[0:03] B: 还不错啊，just a bit tired，昨天 stay up 太晚了。
[0:08] A: Really？你 stay up 做什么 ~ 看球赛吗？
[0:13] B: 哈哈 not really，我在 finish 一个 project，deadline 快到了。
[0:19] A: 哦 I see，那你 should 早点 sleep 啦。`;
const p = parseTranscript(txt);
assert.equal(p.format, 'lines'); assert.equal(p.turns.length, 5); assert.equal(p.turns[1].spk, 'B'); assert.equal(p.turns[1].t0, 3);
const conv = { id: 't1', title: 'T', turns: p.turns };
const r = runPipeline(conv, DEFAULT_MAPPING);
assert.ok(r.analysis.stats.switchesIntra > 3); assert.ok(r.model.events.length > 0);
console.log('lines ok:', r.analysis.stats.switchesIntra, 'switches,', r.model.events.length, 'moments');

const srt = parseTranscript('1\n00:00:01,000 --> 00:00:03,500\nA: 你好 hello\n\n2\n00:00:04,000 --> 00:00:06,000\nB: 我很好 thanks\n');
assert.equal(srt.format, 'srt'); assert.equal(srt.turns[0].t1, 3.5); assert.equal(srt.turns[1].spk, 'B');
const csv = parseTranscript('speaker,start,end,text\nA,0,2,"你好, hi"\nB,2.5,4,我 good\n');
assert.equal(csv.format, 'csv'); assert.equal(csv.turns[0].text, '你好, hi');
const js = parseTranscript(JSON.stringify([{ speaker: 'x', start: 0, end: 1, text: '你好' }, { speaker: 'y', start: 1.5, text: 'ok 好' }]));
assert.equal(js.format, 'json'); assert.deepEqual(js.turns.map((t) => t.spk), ['A', 'B']);

// layers + opts honoured
const off = runPipeline(conv, { ...DEFAULT_MAPPING, layers: { ...DEFAULT_MAPPING.layers, weave: false, strand: false } });
assert.ok(!off.model.lines.some((l) => l.kind === 'weave' || l.kind === 'strand'));
assert.ok(r.model.lines.some((l) => l.kind === 'weave'));
// demo
const d = runPipeline(demoConversation(), DEFAULT_MAPPING);
assert.ok(d.model.events.length > 10);
assert.ok(JSON.stringify(featuresJSON(demoConversation(), d.analysis, DEFAULT_MAPPING)).length > 1000);
assert.throws(() => runPipeline({ id: 'e', title: 'e', turns: [{ spk: 'A', text: '' }] }, DEFAULT_MAPPING));
console.log('all ok; demo moments:', d.model.events.length);
